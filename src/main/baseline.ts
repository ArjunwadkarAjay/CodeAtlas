/*
 * The baseline: findings that already existed when a rule or limit was adopted
 * "for new code only" (SonarSource, Clean as You Code: gate new code, do not
 * drown in legacy issues). codeatlas/baseline.json lists them by fingerprint —
 * rule, file, enclosing symbol and the matched line's text, normalized — so a
 * finding keeps its fingerprint when lines above it move. Findings in the
 * baseline are marked `baselined` and hidden by default. The file is written
 * only on an explicit action (adopting for new code only, or "Baseline Current
 * Findings") and is meant to be committed.
 */
import * as fs from 'fs';
import * as path from 'path';
import * as crypto from 'crypto';
import type { CodeAtlasIndex, Finding } from '../shared/types.js';

export const BASELINE_FILE = 'codeatlas/baseline.json';

/** codeatlas/baseline.json */
export interface Baseline { version: 1; findings: { rule: string; file: string; fp: string }[] }

/** A finding's fingerprint from its rule, file, symbol and the normalized text of its line. */
export function fingerprint(f: Pick<Finding, 'rule' | 'file' | 'node'>, lineText: string): string {
  const text = lineText.replace(/\s+/g, ' ').trim();
  const node = (f.node || '').replace(/^.*::/, ''); // the symbol name: stays when the file's other symbols move
  return crypto.createHash('sha1').update(`${f.rule.replace(/@.*$/, '')}\u0000${f.file}\u0000${node}\u0000${text}`).digest('hex').slice(0, 16);
}

/** Read the baseline of a project (empty when there is none or it is unreadable). */
export function loadBaseline(root: string): Baseline {
  try {
    const b = JSON.parse(fs.readFileSync(path.join(root, BASELINE_FILE), 'utf8')) as Baseline;
    return b && Array.isArray(b.findings) ? { version: 1, findings: b.findings.filter((x) => x && typeof x.fp === 'string') } : { version: 1, findings: [] };
  } catch { return { version: 1, findings: [] }; }
}

/** Give every finding its fingerprint (`fp`), reading each file once. */
export function fingerprintAll(index: CodeAtlasIndex, root: string): void {
  const lines = new Map<string, string[]>();
  /** Text of one line of a file (each file read once). */
  const lineOf = (file: string, n: number): string => {
    let l = lines.get(file);
    if (!l) { try { l = fs.readFileSync(path.join(root, file), 'utf8').split('\n'); } catch { l = []; } lines.set(file, l); }
    return l[n - 1] || '';
  };
  for (const f of index.findings || []) f.fp = fingerprint(f, lineOf(f.file, f.line));
}

/** Fingerprint the findings and mark the ones in the project's baseline (`baselined: true`). Returns how many. */
export function applyBaseline(index: CodeAtlasIndex, root: string): number {
  fingerprintAll(index, root);
  const b = loadBaseline(root);
  // a multiset: two identical findings need two baseline entries
  const left = new Map<string, number>();
  for (const x of b.findings) left.set(x.fp, (left.get(x.fp) || 0) + 1);
  let n = 0;
  for (const f of index.findings || []) {
    delete f.baselined;
    const k = f.fp && left.get(f.fp);
    if (k) { f.baselined = true; left.set(f.fp!, k - 1); n++; }
  }
  return n;
}

/**
 * Add findings to the baseline (explicit user action): those of `rules` (ids; `@lang` suffixes ignored), or all when
 * `rules` is null. Keeps the entries of other rules. Returns the relative path and how many entries were added.
 */
export function writeBaseline(root: string, index: CodeAtlasIndex, rules: string[] | null): { file: string; added: number; total: number } {
  fingerprintAll(index, root);
  const want = rules ? new Set(rules.map((r) => r.replace(/@.*$/, ''))) : null;
  const b = loadBaseline(root);
  const pick = (index.findings || []).filter((f) => !want || want.has(f.rule.replace(/@.*$/, '')));
  const keep = want ? b.findings.filter((x) => !want.has(x.rule)) : [];
  const findings = [...keep, ...pick.map((f) => ({ rule: f.rule.replace(/@.*$/, ''), file: f.file, fp: f.fp! }))]
    .sort((a, c) => a.rule.localeCompare(c.rule) || a.file.localeCompare(c.file) || a.fp.localeCompare(c.fp));
  const abs = path.join(root, BASELINE_FILE);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, JSON.stringify({ version: 1, findings }, null, 1) + '\n');
  return { file: BASELINE_FILE, added: pick.length, total: findings.length };
}

/** A key that changes when the baseline changes (part of the index sync key). */
export function baselineStamp(root: string): string {
  try { return String(fs.statSync(path.join(root, BASELINE_FILE)).mtimeMs); } catch { return ''; }
}
