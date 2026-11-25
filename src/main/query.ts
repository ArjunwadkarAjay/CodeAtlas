/*
 * Queries written in plain English: the assistant turns a description into a
 * pattern or a rule, and a submission is only accepted when it parses and runs
 * on the repository. Also builds and saves a project rule from a query.
 */
import * as fs from 'fs';
import * as path from 'path';
import { parse } from '@ast-grep/napi';
import YAML from 'yaml';
import { searchProject, parseRuleYaml, normalizeLang, type PatternQuery } from './patterns.js';
import { ensureLanguages } from './indexer/langs.js';

/** A query written from an English description: a pattern or a rule, optional rewrite and a plain-English explanation. */
export interface QuerySubmission { kind: 'pattern' | 'rule'; lang?: string; pattern?: string; rule?: string; rewrite?: string; explanation: string }
/** Result of validating a query: match counts, or why it was rejected. */
export type QueryCheck = { ok: true; matches: number; files: number } | { ok: false; error: string };

/** Does the submitted query parse and run? A rule for several languages (`languages: [...]`) is checked once per language. Returns the match count, or why it failed. */
export async function validateQuery(root: string, q: QuerySubmission): Promise<QueryCheck> {
  const text = q.kind === 'rule' ? q.rule : q.pattern;
  if (!text || !text.trim()) return { ok: false, error: `${q.kind} is empty` };
  if (!q.explanation || !q.explanation.trim()) return { ok: false, error: 'explanation is required (one or two plain-English sentences)' };
  if (q.kind === 'rule') {
    try { parseRuleYaml(text); } catch (e) { return { ok: false, error: `rule YAML is invalid: ${(e as Error).message}` }; }
  } else {
    if (!q.lang) return { ok: false, error: 'a pattern needs lang (e.g. TypeScript, python)' };
    ensureLanguages();
    try {
      const bad = parse(normalizeLang(q.lang) || q.lang, text).root().find({ rule: { kind: 'ERROR' } });
      if (bad) return { ok: false, error: `the pattern does not parse as ${q.lang} code (near "${bad.text().slice(0, 40)}"); a pattern must be valid code with $VARS` };
    } catch (e) { return { ok: false, error: `cannot parse the pattern as ${q.lang}: ${(e as Error).message.split('\n')[0]}` }; }
  }
  // A rule for several languages (`languages: [...]`) is checked once per language.
  if (q.kind === 'rule') {
    const doc = YAML.parse(text) as Record<string, unknown>;
    if (Array.isArray(doc.languages) && doc.languages.length) {
      let matches = 0, files = 0;
      for (const lang of doc.languages.map(String)) {
        const { languages: _l, examples: _e, ...rest } = doc;
        const r = await validateQuery(root, { ...q, rule: YAML.stringify({ ...rest, language: lang }), lang });
        if (!r.ok) return { ok: false, error: `${lang}: ${r.error}` };
        matches = Math.max(matches, r.matches); files = Math.max(files, r.files); // a file can parse as several dialects
      }
      return { ok: true, matches, files };
    }
  }
  const query: PatternQuery = { pattern: q.kind === 'pattern' ? q.pattern : undefined, rule: q.kind === 'rule' ? q.rule : undefined, lang: q.lang, rewrite: q.rewrite, limit: 200 };
  try {
    const r = await searchProject(root, query);
    if (r.errors.length) return { ok: false, error: r.errors.slice(0, 3).join('; ') };
    return { ok: true, matches: r.matches.length, files: r.files };
  } catch (e) { return { ok: false, error: (e as Error).message }; }
}

const ID = /^[a-z0-9][a-z0-9-]{0,63}$/;

/** A saveable rule file for a query: a rule as is, or a pattern wrapped with severity and message. */
export function ruleFile(q: { kind: 'pattern' | 'rule'; lang?: string; pattern?: string; rule?: string; rewrite?: string; explanation?: string }, id: string): { id: string; yaml: string } {
  if (q.kind === 'rule' && q.rule) {
    const m = /^id:\s*([^\s#]+)/m.exec(q.rule);
    const rid = (m ? m[1] : id).replace(/^["']|["']$/g, '');
    return { id: rid, yaml: q.rule.endsWith('\n') ? q.rule : q.rule + '\n' };
  }
  const msg = (q.explanation || `Matches ${q.pattern}`).replace(/\s+/g, ' ').replace(/"/g, '\\"').slice(0, 200);
  const pat = (q.pattern || '').split('\n').map((l) => '    ' + l).join('\n');
  const yaml = `id: ${id}\nlanguage: ${q.lang || 'TypeScript'}\nseverity: warning\nmessage: "${msg}"\nrule:\n  pattern: |\n${pat}\n${q.rewrite ? `fix: |\n${q.rewrite.split('\n').map((l) => '  ' + l).join('\n')}\n` : ''}`;
  return { id, yaml };
}

/** Write `codeatlas/rules/<id>.yml` in the repository (an explicit user action; never overwrites). */
export function saveRule(root: string, id: string, yaml: string): string {
  if (!ID.test(id)) throw new Error('A rule id uses lowercase letters, digits and dashes (e.g. fetch-without-catch).');
  const rel = `codeatlas/rules/${id}.yml`;
  const abs = path.join(root, rel);
  if (fs.existsSync(abs)) throw new Error(`${rel} already exists.`);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, yaml);
  return rel;
}
