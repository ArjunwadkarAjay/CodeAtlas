/*
 * Test coverage from the report a project's test runner writes, for CRAP and per-function coverage.
 * Formats: lcov (lcov.info), Istanbul JSON (coverage-final.json), Cobertura XML (coverage.xml), coverage.py JSON
 * (coverage.json), JaCoCo XML and Go cover profiles (coverage.out). The newest report found in the usual places
 * is used (or the one named in Settings). Report paths are matched to the repository's files by suffix, so
 * reports written from another folder (CI, a sub-package) still line up. Files the report does not mention are
 * "not measured" — never counted as 0%.
 */
import * as fs from 'fs';
import * as path from 'path';

/** Line hits per repository-relative file. */
export type LineHits = Map<string, Map<number, number>>;
/** A coverage report as read: where it came from, its format and age, and the hits. */
export interface CoverageReport { file: string; format: string; mtimeMs: number; hits: LineHits }

/** Where test runners usually write their reports (relative to the repository). */
export const COVERAGE_CANDIDATES = [
  'coverage/lcov.info', 'lcov.info', 'coverage/lcov/lcov.info', 'coverage/coverage-final.json', '.nyc_output/coverage-final.json',
  'coverage.json', 'coverage.xml', 'coverage/cobertura-coverage.xml', 'cobertura.xml', 'build/reports/cobertura/coverage.xml',
  'target/site/jacoco/jacoco.xml', 'build/reports/jacoco/test/jacocoTestReport.xml', 'coverage.out', 'cover.out', 'coverage.txt',
];

/** The newest coverage report of a repository (or `explicit`), or null. */
export function findCoverage(root: string, explicit?: string): string | null {
  const list = explicit ? [explicit] : COVERAGE_CANDIDATES;
  let best: { f: string; t: number } | null = null;
  for (const rel of list) {
    const f = path.resolve(root, rel);
    try { const st = fs.statSync(f); if (st.isFile() && (!best || st.mtimeMs > best.t)) best = { f, t: st.mtimeMs }; } catch { /* absent */ }
  }
  return best ? best.f : null;
}

/** Add hits for a line (several records may cover one line: keep the highest). */
function hit(map: LineHits, file: string, line: number, n: number): void {
  let m = map.get(file);
  if (!m) { m = new Map(); map.set(file, m); }
  m.set(line, Math.max(m.get(line) || 0, n));
}

/** Parse a coverage report of any supported format (by content). */
export function parseCoverage(text: string, name = ''): { format: string; hits: LineHits } {
  const hits: LineHits = new Map();
  const t = text.trimStart();
  if (/^(TN:|SF:)/m.test(t) && /end_of_record/.test(t)) {
    let cur = '';
    for (const line of text.split('\n')) {
      if (line.startsWith('SF:')) cur = line.slice(3).trim();
      else if (line.startsWith('DA:') && cur) { const [l, h] = line.slice(3).split(','); hit(hits, cur, Number(l), Number(h)); }
    }
    return { format: 'lcov', hits };
  }
  if (/^mode:\s*(set|count|atomic)/.test(t)) {
    for (const line of text.split('\n').slice(1)) {
      const m = /^(.+):(\d+)\.\d+,(\d+)\.\d+\s+\d+\s+(\d+)$/.exec(line.trim());
      if (!m) continue;
      for (let l = Number(m[2]); l <= Number(m[3]); l++) hit(hits, m[1], l, Number(m[4]));
    }
    return { format: 'go', hits };
  }
  if (t.startsWith('{')) {
    const j = JSON.parse(text) as Record<string, unknown>;
    if (j.files && typeof j.files === 'object' && j.meta) {
      // coverage.py JSON
      for (const [f, v] of Object.entries(j.files as Record<string, { executed_lines?: number[]; missing_lines?: number[] }>)) {
        for (const l of v.executed_lines || []) hit(hits, f, l, 1);
        for (const l of v.missing_lines || []) hit(hits, f, l, 0);
      }
      return { format: 'coverage.py', hits };
    }
    // Istanbul: { path: { statementMap, s } }
    for (const [k, v] of Object.entries(j as Record<string, { path?: string; statementMap?: Record<string, { start: { line: number }; end: { line: number } }>; s?: Record<string, number> }>)) {
      if (!v || !v.statementMap || !v.s) continue;
      const f = v.path || k;
      for (const [id, loc] of Object.entries(v.statementMap)) hit(hits, f, loc.start.line, v.s[id] || 0);
    }
    return { format: 'istanbul', hits };
  }
  if (/<report[\s>]/.test(t) && /<sourcefile/.test(t)) {
    // JaCoCo: <package name="a/b"><sourcefile name="X.java"><line nr=".." mi=".." ci=".."/>
    for (const pkg of t.matchAll(/<package\s+name="([^"]*)"[\s\S]*?<\/package>/g)) {
      for (const sf of pkg[0].matchAll(/<sourcefile\s+name="([^"]+)"[^>]*>([\s\S]*?)<\/sourcefile>/g)) {
        const f = `${pkg[1]}/${sf[1]}`;
        for (const l of sf[2].matchAll(/<line\s+nr="(\d+)"\s+mi="(\d+)"\s+ci="(\d+)"/g)) hit(hits, f, Number(l[1]), Number(l[3]) > 0 ? 1 : 0);
      }
    }
    return { format: 'jacoco', hits };
  }
  if (/<coverage[\s>]/.test(t)) {
    // Cobertura: <source>prefix</source> … <class filename="x"><lines><line number=".." hits=".."/>
    const sources = [...t.matchAll(/<source>([^<]*)<\/source>/g)].map((m) => m[1].trim());
    for (const cls of t.matchAll(/<class\s[^>]*filename="([^"]+)"[^>]*>([\s\S]*?)<\/class>/g)) {
      const f = sources.length && !path.isAbsolute(cls[1]) ? path.join(sources[0], cls[1]) : cls[1];
      for (const l of cls[2].matchAll(/<line\s+number="(\d+)"\s+hits="(\d+)"/g)) hit(hits, f, Number(l[1]), Number(l[2]));
    }
    return { format: 'cobertura', hits };
  }
  throw new Error(`unknown coverage format${name ? ` (${path.basename(name)})` : ''}`);
}

/** Read a repository's coverage report, with report paths mapped to the repository's files (by suffix). */
export function readCoverage(root: string, files: string[], explicit?: string): CoverageReport | null {
  const f = findCoverage(root, explicit);
  if (!f) return null;
  let parsed: { format: string; hits: LineHits };
  try { parsed = parseCoverage(fs.readFileSync(f, 'utf8'), f); } catch { return null; }
  // Map each report path to a repository file: exact, relative to the root, else the longest matching suffix.
  const bySuffix = new Map<string, string[]>();
  for (const rel of files) {
    const parts = rel.split('/');
    for (let i = 0; i < parts.length; i++) { const k = parts.slice(i).join('/'); const l = bySuffix.get(k); if (l) l.push(rel); else bySuffix.set(k, [rel]); }
  }
  const mapped: LineHits = new Map();
  for (const [p, lines] of parsed.hits) {
    const norm = p.replace(/\\/g, '/');
    const rel = path.isAbsolute(p) ? path.relative(root, p).split(path.sep).join('/') : norm.replace(/^\.\//, '');
    let target: string | undefined = files.includes(rel) ? rel : undefined;
    if (!target) {
      const parts = norm.split('/');
      for (let i = 0; i < parts.length && !target; i++) { const c = bySuffix.get(parts.slice(i).join('/')); if (c && c.length === 1) target = c[0]; }
    }
    if (target) mapped.set(target, lines);
  }
  return { file: f, format: parsed.format, mtimeMs: fs.statSync(f).mtimeMs, hits: mapped };
}

/** Covered share (0–100) of the reported lines between two lines of a file; null when the report has none there. */
export function lineCoverage(hits: Map<number, number> | undefined, from: number, to: number): number | null {
  if (!hits) return null;
  let total = 0, covered = 0;
  for (let l = from; l <= to; l++) { const h = hits.get(l); if (h === undefined) continue; total++; if (h > 0) covered++; }
  return total ? Math.round((covered / total) * 1000) / 10 : null;
}

/** CRAP of a function (Savoia & Evans 2007): cc² · (1 − cov/100)³ + cc. */
export const crap = (cc: number, cov: number): number => Math.round((cc * cc * Math.pow(1 - cov / 100, 3) + cc) * 10) / 10;
