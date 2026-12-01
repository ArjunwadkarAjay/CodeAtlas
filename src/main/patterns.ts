/*
 * Structural search & rewrite with ast-grep (in-process, @ast-grep/napi).
 * Used by the Patterns panel, the CLI (`codeatlas grep` / `rewrite`), the MCP
 * server and the AI agent tools.
 */
import * as fs from 'fs';
import * as path from 'path';
import { parse, type NapiConfig, type SgNode } from '@ast-grep/napi';
import YAML from 'yaml';
import { ensureLanguages, langForPath, LANGUAGES } from './indexer/langs.js';
import { listFiles } from './indexer/project.js';
import { unifiedDiff } from '../shared/diff.js';

/** A structural search: a pattern or YAML rule, language, optional rewrite and path scope. */
export interface PatternQuery {
  /** ast-grep pattern, e.g. `fetch($URL, $$$)` */
  pattern?: string;
  /** full ast-grep rule as YAML (id/language/rule/constraints/fix) */
  rule?: string;
  /** language name (TypeScript, python, go…); required for patterns in mixed repos, optional for rules */
  lang?: string;
  /** rewrite template; `$VAR` / `$$$VAR` are substituted (overrides a rule's `fix`) */
  rewrite?: string;
  /** limit to these repo-relative paths / directory prefixes */
  paths?: string[];
  limit?: number;
}

/** One match of a structural search with its captured variables. */
export interface PatternMatch {
  file: string;
  line: number;
  endLine: number;
  column: number;
  text: string;
  vars: Record<string, string>;
  replacement?: string;
}

/** A rewritten file with its diff. */
export interface FileRewrite { file: string; before: string; after: string; diff: string; edits: number }

/** Result of a structural search: matches, rewrites, counts and per-file errors. */
export interface PatternResult { matches: PatternMatch[]; files: number; scanned: number; truncated: boolean; errors: string[]; rewrites?: FileRewrite[] }

const LANG_ALIASES: Record<string, string> = {
  ts: 'TypeScript', typescript: 'TypeScript', tsx: 'Tsx', js: 'JavaScript', javascript: 'JavaScript', jsx: 'JavaScript', html: 'Html', css: 'Css',
  py: 'python', python: 'python', go: 'go', golang: 'go', java: 'java', kt: 'kotlin', kotlin: 'kotlin', cs: 'csharp', csharp: 'csharp', 'c#': 'csharp',
  rs: 'rust', rust: 'rust', rb: 'ruby', ruby: 'ruby', php: 'php', swift: 'swift', c: 'c', cpp: 'cpp', 'c++': 'cpp', scala: 'scala', lua: 'lua',
  ex: 'elixir', elixir: 'elixir', sh: 'bash', bash: 'bash', dart: 'dart', hs: 'haskell', haskell: 'haskell', sql: 'sql',
};

/** Normalize a user-supplied language name to the napi language id. */
export function normalizeLang(l: string | undefined): string | undefined {
  if (!l) return undefined;
  if (LANGUAGES[l]) return l;
  return LANG_ALIASES[l.toLowerCase()] || l;
}

/** Languages that share one pattern dialect (a TS pattern also searches TSX / JS). */
function langFamily(lang: string): string[] {
  if (lang === 'TypeScript' || lang === 'Tsx' || lang === 'JavaScript') return ['TypeScript', 'Tsx', 'JavaScript'];
  return [lang];
}

/** A parsed rule: napi config, language and fix template. */
interface ParsedRule { config: NapiConfig; lang?: string; fix?: string }

/** Parse a YAML rule into a config; throws when it has no `rule:` section. */
export function parseRuleYaml(text: string): ParsedRule {
  const doc = YAML.parse(text) as { language?: string; rule?: unknown; constraints?: unknown; utils?: unknown; transform?: unknown; fix?: unknown } | null;
  if (!doc || typeof doc !== 'object' || !doc.rule) throw new Error('A rule needs a `rule:` section');
  return {
    config: { rule: doc.rule, constraints: doc.constraints, utils: doc.utils, transform: doc.transform } as NapiConfig,
    lang: normalizeLang(doc.language),
    fix: typeof doc.fix === 'string' ? doc.fix : doc.fix && typeof doc.fix === 'object' ? String((doc.fix as { template?: string }).template || '') : undefined,
  };
}

/** Substitute $VAR / $$$VAR in a template with a match's captures. */
export function applyTemplate(tpl: string, node: SgNode): string {
  return tpl.replace(/\$\$\$([A-Z_][A-Z0-9_]*)|\$([A-Z_][A-Z0-9_]*)/g, (_m, multi: string | undefined, single: string | undefined) => {
    if (multi) return node.getMultipleMatches(multi).map((n) => n.text()).filter((t) => t !== ',').join(', ');
    const n = node.getMatch(single!);
    return n ? n.text() : '';
  });
}

/** Collect the metavariable captures of a match that the template refers to. */
function captures(node: SgNode, template: string): Record<string, string> {
  const vars: Record<string, string> = {};
  for (const m of template.matchAll(/\$\$\$([A-Z_][A-Z0-9_]*)|\$([A-Z_][A-Z0-9_]*)/g)) {
    if (m[1]) vars[m[1]] = node.getMultipleMatches(m[1]).map((n) => n.text()).filter((t) => t !== ',').join(', ');
    else { const n = node.getMatch(m[2]); if (n) vars[m[2]] = n.text(); }
  }
  return vars;
}

/**
 * Search (and optionally rewrite) a project. With `apply`, rewritten files are
 * written to disk (only inside `root`).
 */
export async function searchProject(root: string, q: PatternQuery, opts?: { apply?: boolean; files?: string[] }): Promise<PatternResult> {
  ensureLanguages();
  const errors: string[] = [];
  let parsed: ParsedRule;
  if (q.rule && q.rule.trim()) parsed = parseRuleYaml(q.rule);
  else if (q.pattern && q.pattern.trim()) parsed = { config: { rule: { pattern: q.pattern } } as NapiConfig };
  else throw new Error('Give a pattern or a YAML rule');
  const lang = normalizeLang(q.lang) || parsed.lang;
  const template = q.rewrite !== undefined ? q.rewrite : parsed.fix;
  const fam = lang ? new Set(langFamily(lang)) : null;
  const limit = q.limit || 500;
  const files = (opts && opts.files) || await listFiles(root);
  const scope = (q.paths || []).map((p) => p.replace(/^\.\/|\/$/g, ''));
  const matches: PatternMatch[] = [];
  const rewrites: FileRewrite[] = [];
  let scanned = 0, matchedFiles = 0, truncated = false;
  const varTpl = [q.pattern || '', q.rule || '', template || ''].join(' ');
  for (const rel of files) {
    if (scope.length && !scope.some((s) => rel === s || rel.startsWith(s + '/'))) continue;
    const fl = langForPath(rel);
    if (!fl || (fam && !fam.has(fl))) continue;
    if (!fam && !q.rule) {
      // a bare pattern without a language: only files whose language parses the pattern
    }
    const abs = path.join(root, rel);
    let text: string;
    try { if (fs.statSync(abs).size > 2 * 1024 * 1024) continue; text = fs.readFileSync(abs, 'utf8'); } catch { continue; }
    scanned++;
    let nodes: SgNode[];
    const sg = (() => { try { return parse(fl, text).root(); } catch (e) { errors.push(`${rel}: ${(e as Error).message}`); return null; } })();
    if (!sg) continue;
    try { nodes = sg.findAll(parsed.config); } catch (e) {
      const msg = (e as Error).message.split('\n')[0];
      if (!errors.some((x) => x.endsWith(msg))) errors.push(`${fl}: ${msg}`);
      continue;
    }
    if (!nodes.length) continue;
    matchedFiles++;
    const edits = [];
    for (const n of nodes) {
      if (matches.length >= limit) { truncated = true; break; }
      const r = n.range();
      const replacement = template !== undefined ? applyTemplate(template, n) : undefined;
      matches.push({ file: rel, line: r.start.line + 1, endLine: r.end.line + 1, column: r.start.column, text: n.text().slice(0, 500), vars: captures(n, varTpl), replacement });
      if (replacement !== undefined) edits.push(n.replace(replacement));
    }
    if (edits.length) {
      const after = sg.commitEdits(edits);
      if (after !== text) {
        rewrites.push({ file: rel, before: text, after, diff: unifiedDiff(text, after, rel), edits: edits.length });
        if (opts && opts.apply) {
          const target = path.resolve(root, rel);
          if (!target.startsWith(path.resolve(root) + path.sep)) throw new Error('refusing to write outside the repository');
          fs.writeFileSync(target, after);
        }
      }
    }
    if (truncated) break;
  }
  return { matches, files: matchedFiles, scanned, truncated, errors: errors.slice(0, 20), rewrites: template !== undefined ? rewrites : undefined };
}

/** Test a pattern / rule against a snippet (for the rule editor). */
export function testRule(langIn: string, snippet: string, q: { pattern?: string; rule?: string; rewrite?: string }): { matches: PatternMatch[]; output?: string } {
  ensureLanguages();
  const parsed = q.rule && q.rule.trim() ? parseRuleYaml(q.rule) : { config: { rule: { pattern: q.pattern || '' } } as NapiConfig };
  const lang = normalizeLang(langIn) || parsed.lang;
  if (!lang) throw new Error('language required');
  const root = parse(lang, snippet).root();
  const nodes = root.findAll(parsed.config);
  const template = q.rewrite !== undefined ? q.rewrite : (parsed as ParsedRule).fix;
  const varTpl = [q.pattern || '', q.rule || '', template || ''].join(' ');
  const matches = nodes.map((n) => ({ file: '<snippet>', line: n.range().start.line + 1, endLine: n.range().end.line + 1, column: n.range().start.column, text: n.text(), vars: captures(n, varTpl), replacement: template !== undefined ? applyTemplate(template, n) : undefined }));
  const output = template !== undefined && nodes.length ? root.commitEdits(nodes.map((n) => n.replace(applyTemplate(template, n)))) : undefined;
  return { matches, output };
}

/** Indented syntax tree of a snippet (kinds, with leaf text), for writing rules. */
export function syntaxTree(langIn: string, snippet: string, maxDepth = 12): string {
  ensureLanguages();
  const lang = normalizeLang(langIn);
  if (!lang) throw new Error('language required');
  const out: string[] = [];
  const walk = (n: SgNode, d: number) => {
    if (d > maxDepth || out.length > 2000) return;
    if (!n.isNamed()) return;
    const r = n.range();
    out.push(`${'  '.repeat(d)}${n.kind()}${n.isLeaf() ? ` ${JSON.stringify(n.text())}` : ''}  [${r.start.line + 1}:${r.start.column}]`);
    for (const c of n.children()) walk(c, d + 1);
  };
  walk(parse(lang, snippet).root(), 0);
  return out.join('\n');
}
