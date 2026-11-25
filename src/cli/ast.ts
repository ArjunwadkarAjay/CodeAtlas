/*
 * ast-grep powered tools shared by the CLI and the MCP server:
 * structural search, rewrite, rule scans / findings, rule testing and
 * syntax trees. Rewrites are previews unless `apply` is set.
 */
import * as fs from 'fs';
import * as path from 'path';
import { searchProject, testRule, syntaxTree, type PatternQuery, type PatternResult } from '../main/patterns.js';
import { scanProject, type DocsMode } from '../main/rules.js';
import { fallbackDocFindings, folderDocFindings } from '../main/indexer/attach.js';
import { napiName } from '../main/rules.js';
import * as store from '../main/store.js';
import { loadRuleConfig } from '../main/ruleset.js';
import { ANALYSIS_RULES } from '../shared/design.js';
import type { Finding } from '../shared/types.js';

export { testRule, syntaxTree };

/** Format search matches (and rewrite diffs) as markdown for the CLI and the agent. */
export function matchesMarkdown(res: PatternResult, root: string, rewrite: boolean): string {
  const L: string[] = [];
  for (const m of res.matches) {
    L.push(`${m.file}:${m.line}  ${m.text.split('\n')[0].slice(0, 160)}${m.text.includes('\n') ? ' …' : ''}`);
    const vars = Object.entries(m.vars);
    if (vars.length) L.push(`    ${vars.map(([k, v]) => `${k}=${v.split('\n')[0].slice(0, 60)}`).join('  ')}`);
  }
  if (rewrite && res.rewrites) for (const r of res.rewrites) L.push('', r.diff.trimEnd());
  L.push(`(${res.matches.length} matches in ${res.files} files, ${res.scanned} scanned${res.truncated ? ', truncated' : ''} · ${root})`);
  if (res.errors.length) L.push(`errors: ${res.errors.slice(0, 5).join('; ')}`);
  return L.join('\n') + '\n';
}

/** Structural search (and optional rewrite) over a repository. */
export function grep(root: string, q: PatternQuery, apply = false): Promise<PatternResult> {
  if (!q.pattern && !q.rule) throw new Error('give a pattern (e.g. "fetch($URL, $$$)") or --rule <file.yml>');
  return searchProject(root, q, { apply });
}

/** Filters for listing findings. */
export interface FindingsQuery { rule?: string; category?: string; severity?: string; path?: string; node?: string; limit?: number; fresh?: boolean; docs?: DocsMode }

/**
 * Findings of the project, filtered. Purpose: one answer for the CLI and the agent that matches the app.
 * How: uses the stored index when it is current (same working tree, rules and code); otherwise runs the rules again,
 * adds the last analysis findings (cycles, layers, size) and applies `codeatlas/rules.yml`.
 * Output: the matches (up to `limit`), the total, where they came from (`index` or `scan…`) and rule errors.
 */
export async function findings(root: string, q: FindingsQuery): Promise<{ findings: Finding[]; total: number; source: string; errors: string[] }> {
  let all: Finding[] = [];
  let source = 'index';
  let errors: string[] = [];
  const index = store.loadIndex(root);
  // A stored index older than the working tree (e.g. right after the agent edited files) is not
  // trusted for rule findings: the rules run again, so a fix shows up at once.
  const current = !q.fresh && index && index.findings && await store.isCurrent(root);
  if (current) {
    all = index!.findings!;
    errors = index!.meta.ruleErrors || [];
  } else {
    source = index && !q.fresh ? 'scan (stored index out of date)' : 'scan';
    const scan = await scanProject(root, { docs: q.docs });
    all = scan.findings;
    errors = scan.errors;
    if (index) {
      if (q.docs !== 'off') {
        const covered = new Set<string>();
        for (const r of scan.rules) if (r.category === 'docs') for (const l of r.languages) { const n = napiName(l); if (n) covered.add(n); }
        all = all.concat(fallbackDocFindings(index, covered, q.docs), folderDocFindings(index, q.docs));
      }
      // Design-analysis checks (cycles, layers, size) come from the last full index.
      all = all.concat((index.findings || []).filter((f) => ANALYSIS_RULES.has(f.rule)));
    }
    const cfg = loadRuleConfig(root);
    const off = new Set(cfg.disabled);
    all = all.filter((f) => !off.has(f.rule)).map((f) => (cfg.severity[f.rule] ? { ...f, severity: cfg.severity[f.rule] } : f));
  }
  const sel = all.filter((f) => (!q.rule || f.rule === q.rule || f.rule.startsWith(q.rule + '@'))
    && (!q.category || (f.category || 'rules') === q.category)
    && (!q.severity || f.severity === q.severity)
    && (!q.path || f.file === q.path || f.file.startsWith(q.path.replace(/\/?$/, '/')))
    && (!q.node || f.node === q.node || (!!f.node && f.node.startsWith(q.node + '::'))));
  return { findings: sel.slice(0, q.limit || 200), total: sel.length, source, errors };
}

/** Format findings as text lines (file:line, severity, rule, message) for the CLI. */
export function findingsMarkdown(r: { findings: Finding[]; total: number; source: string; errors: string[] }): string {
  const L = r.findings.map((f) => `${f.file}:${f.line}  ${f.severity.padEnd(7)} ${f.rule}  ${f.message}${f.node ? `  [${f.node}]` : ''}${f.fix != null ? `\n    fix: ${f.fix.split('\n')[0]}` : ''}`);
  L.push(`(${r.total} findings${r.total > r.findings.length ? `, ${r.findings.length} shown` : ''} · from ${r.source})`);
  if (r.errors.length) L.push(`rule problems: ${r.errors.join('; ')}`);
  return L.join('\n') + '\n';
}

const EXAMPLE_RULES = `# Project rules for Code Atlas (ast-grep YAML). One file can hold several rules
# separated by ---. \`languages:\` (Code Atlas extension) expands one rule to
# several languages. metadata.codeatlas.kind: finding | relation | link.
# Docs: https://ast-grep.github.io/guide/rule-config.html
id: no-console-log
languages: [TypeScript, Tsx, JavaScript]
severity: warning
message: "console.log left in code"
rule: { pattern: "console.log($$$ARGS)" }
metadata:
  codeatlas: { kind: finding, category: hygiene }
---
# A custom relation drawn on the graph: enclosing symbol --emits--> event name.
id: emits-event
language: TypeScript
message: "emits $EVENT"
rule: { pattern: "emit($EVENT, $$$)" }
metadata:
  codeatlas: { kind: relation, relation: emits, target: "$EVENT" }
`;

/** Scaffold codeatlas/rules/ with an example rule file. */
export function initRules(root: string): { dir: string; created: string[] } {
  const dir = path.join(root, 'codeatlas', 'rules');
  fs.mkdirSync(dir, { recursive: true });
  const created: string[] = [];
  const f = path.join(dir, 'example.yml');
  if (!fs.existsSync(f)) { fs.writeFileSync(f, EXAMPLE_RULES); created.push(path.relative(root, f)); }
  return { dir, created };
}
