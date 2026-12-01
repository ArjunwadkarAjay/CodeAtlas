/*
 * Code health of an index (after the design analysis): per-function metrics from the parser (metrics.ts) plus
 *   coverage → CRAP       a coverage report, when the project has one (coverage.ts)
 *   duplication           winnowing fingerprints matched across files (Type-1 / Type-2 clones)
 *   classes               Chidamber & Kemerer: WMC, DIT, NOC, CBO, RFC
 *   change risk           git churn × complexity hotspots, change coupling, truck factor (history.ts)
 * It adds health findings (thresholds from design.yml) and a 0–100 score whose parts each say what they measure.
 */
import * as fs from 'fs';
import * as path from 'path';
import { readCoverage, lineCoverage, crap } from './coverage.js';
import { repoHistory, type RepoHistory } from './history.js';
import { CLONE_K } from './indexer/metrics.js';
import { DEFAULT_THRESHOLDS, DEPENDENCY_RELATIONS, type Thresholds } from '../shared/design.js';
import type { CodeAtlasIndex, CloneRef, CodeMetrics, Finding, HealthPart, HealthRef, HealthReport, IndexNode } from '../shared/types.js';

/** Rule ids of the health findings (built-in checks, like the design analysis). */
export const HEALTH_RULES = new Set(['health-complexity', 'health-cognitive', 'health-crap', 'health-maintainability', 'health-big-o', 'health-duplicate', 'health-hotspot', 'health-change-coupling', 'health-dead-code']);

const CLASSY = new Set(['class', 'struct', 'record', 'object', 'trait', 'interface', 'enum', 'impl', 'protocol']);

/** Percentile of numbers (0–100). */
function pct(xs: number[], p: number): number {
  if (!xs.length) return 0;
  const s = xs.slice().sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))];
}
/** Round to one decimal. */
const r1 = (x: number) => Math.round(x * 10) / 10;

/**
 * Clones from per-file fingerprints: a fingerprint seen in two places marks K tokens copied there; runs of
 * matches between the same two files are merged into clone ranges. Fingerprints seen in more than 20 places
 * (generated boilerplate) are ignored; a clone needs two matching fingerprints in a row.
 */
export function findClones(fps: Map<string, number[] | undefined>): { clones: CloneRef[]; dupLines: Map<string, number> } {
  const where = new Map<number, [string, number][]>();
  for (const [file, fp] of fps) {
    if (!fp) continue;
    for (let i = 0; i < fp.length; i += 2) { let l = where.get(fp[i]); if (!l) { l = []; where.set(fp[i], l); } if (l.length <= 20) l.push([file, fp[i + 1]]); }
  }
  const pairs = new Map<string, [number, number][]>();
  for (const occ of where.values()) {
    if (occ.length < 2 || occ.length > 20) continue;
    for (let i = 0; i < occ.length; i++) for (let j = i + 1; j < occ.length; j++) {
      let [a, b] = [occ[i], occ[j]];
      if (a[0] === b[0] && Math.abs(a[1] - b[1]) < 3) continue; // the same place
      if (a[0] > b[0] || (a[0] === b[0] && a[1] > b[1])) [a, b] = [b, a];
      const k = `${a[0]}\u0000${b[0]}`;
      let l = pairs.get(k); if (!l) { l = []; pairs.set(k, l); }
      l.push([a[1], b[1]]);
    }
  }
  const clones: CloneRef[] = [];
  const ranges = new Map<string, [number, number][]>();
  /** Mark lines of a file as copied. */
  const addRange = (f: string, from: number, to: number) => { let l = ranges.get(f); if (!l) { l = []; ranges.set(f, l); } l.push([from, to]); };
  for (const [k, ms] of pairs) {
    const [fa, fb] = k.split('\u0000');
    ms.sort((x, y) => x[0] - y[0] || x[1] - y[1]);
    let run: [number, number][] = [];
    /** Record the current run of matching fingerprints as a clone. */
    const flush = () => {
      if (run.length >= 2) {
        // A fingerprint starts K tokens of copy: extend the end by the lines those tokens take (about 4).
        const a = { file: fa, from: run[0][0], to: run[run.length - 1][0] + 3 }, b = { file: fb, from: run[0][1], to: run[run.length - 1][1] + 3 };
        clones.push({ a, b, lines: a.to - a.from + 1 });
        addRange(fa, a.from, a.to); addRange(fb, b.from, b.to);
      }
      run = [];
    };
    for (const m of ms) {
      const last = run[run.length - 1];
      if (last && (m[0] - last[0] > 6 || m[1] - last[1] > 6 || m[1] < last[1])) flush();
      run.push(m);
    }
    flush();
  }
  const dupLines = new Map<string, number>();
  for (const [f, rs] of ranges) {
    rs.sort((x, y) => x[0] - y[0]);
    let total = 0, cur: [number, number] | null = null;
    for (const r of rs) { if (cur && r[0] <= cur[1] + 1) cur[1] = Math.max(cur[1], r[1]); else { if (cur) total += cur[1] - cur[0] + 1; cur = [r[0], r[1]]; } }
    if (cur) total += cur[1] - cur[0] + 1;
    dupLines.set(f, total);
  }
  clones.sort((x, y) => y.lines - x.lines);
  return { clones, dupLines };
}

/** The class a node belongs to (itself for a class), or null. */
function ownerClass(n: IndexNode | undefined, byId: Map<string, IndexNode>): string | null {
  for (let cur = n, i = 0; cur && i < 12; cur = cur.parent ? byId.get(cur.parent) : undefined, i++) if (CLASSY.has(cur.kind)) return cur.id;
  return null;
}

/** Options of the health analysis. */
export interface HealthOptions { fps: Map<string, number[] | undefined>; coverageFile?: string; cacheDir: string; history?: Promise<RepoHistory | null> | null; thresholds?: Thresholds; /** keep the coverage already on the nodes (a workspace: each project read its own report) */ reuseCoverage?: boolean }

/** Names that are entry points or called by a framework, never "unused". */
const ENTRY = /^(main|init|setup|teardown|constructor|__\w+__|test\w*|Test\w*|Benchmark\w*|Example\w*|handler|handle|run|default)$/;

/**
 * Private or unexported functions and methods that no edge of the index points to (no call, reference, type use).
 * Private by language: TypeScript / JavaScript without `export` (functions) or `private` / `#` (methods); Python `_name`;
 * Go lower-case; Java / Kotlin / C# / Swift `private`; Rust without `pub`. Tests and entry points are left out.
 */
export function deadCode(index: CodeAtlasIndex, root?: string): IndexNode[] {
  const used = new Set<string>();
  for (const e of index.edges) if (e.relation !== 'member' && e.from !== e.to) used.add(e.to);
  const langOf = new Map(index.nodes.filter((n) => n.kind === 'file').map((n) => [n.id, n.language || '']));
  const out: IndexNode[] = [];
  for (const n of index.nodes) {
    if ((n.kind !== 'function' && n.kind !== 'method') || n.test || n.proposed || used.has(n.id) || !n.name || ENTRY.test(n.name)) continue;
    // functions nested in functions are closures: calls to them are not tracked
    if ((n.id.split('::')[1] || '').includes('.') && n.kind === 'function') continue;
    const lang = langOf.get(n.path || '') || '';
    const sig = n.signature || '';
    const priv = /TypeScript|JavaScript|Tsx/.test(lang) ? (n.kind === 'function' ? !/\bexport\b/.test(sig) && !/^\s*(module\.)?exports\b/.test(sig) : /\bprivate\b/.test(sig) || n.name.startsWith('#'))
      : lang === 'Python' ? /^_[^_]/.test(n.name)
        : lang === 'Go' ? /^[a-z]/.test(n.name)
          : /Java|Kotlin|C#|CSharp|Swift|Scala/.test(lang) ? /\bprivate\b/.test(sig)
            : lang === 'Rust' ? !/\bpub\b/.test(sig) : false;
    if (priv) out.push(n);
  }
  if (!root) return out;
  // A name written anywhere else in its file (or, for Go, its package) is used: module-level calls and functions
  // passed by name are not edges.
  const text = new Map<string, string>();
  /** A file's text (read once). */
  const read = (f: string) => { if (!text.has(f)) { try { text.set(f, fs.readFileSync(path.join(root, f), 'utf8')); } catch { text.set(f, ''); } } return text.get(f)!; };
  const filesIn = new Map<string, string[]>();
  for (const n of index.nodes) if (n.kind === 'file' && n.path) { const d = path.posix.dirname(n.path); (filesIn.get(d) || filesIn.set(d, []).get(d)!).push(n.path); }
  return out.filter((n) => {
    const name = n.name.replace(/^#/, '').replace(/^.*[.:]/, '');
    const re = new RegExp(`(^|[^\\w$#])#?${name.replace(/[$]/g, '\\$')}(?![\\w$])`, 'g');
    const lang = langOf.get(n.path || '') || '';
    const scope = lang === 'Go' ? filesIn.get(path.posix.dirname(n.path || '')) || [n.path || ''] : [n.path || ''];
    let count = 0;
    for (const f of scope) count += (read(f).match(re) || []).length;
    if (count > 1) return false;
    // TypeScript / JavaScript signatures do not keep `export`: an exported function may be used from outside
    if (/TypeScript|JavaScript|Tsx/.test(lang) && n.kind === 'function') {
      const t = read(n.path || '');
      const e = name.replace(/[$]/g, '\\$');
      if (new RegExp(`\\bexport\\s+(default\\s+)?(async\\s+)?(function\\*?|const|let|var)\\s+${e}\\b`).test(t) || new RegExp(`\\bexport\\s*\\{[^}]*\\b${e}\\b`).test(t) || new RegExp(`\\bmodule\\.exports\\b|\\bexports\\.${e}\\b`).test(t)) return false;
    }
    return true;
  });
}

/** Analyse the code health of an index and attach it (index.health) with its findings. Reports dead code (private functions nothing uses). */
export async function attachHealth(index: CodeAtlasIndex, root: string, o: HealthOptions): Promise<void> {
  const th = { ...DEFAULT_THRESHOLDS, ...((index.design && index.design.config && index.design.config.thresholds) || {}), ...(o.thresholds || {}) };
  const byId = new Map(index.nodes.map((n) => [n.id, n]));
  const fns = index.nodes.filter((n) => n.metrics && !n.test) as (IndexNode & { metrics: CodeMetrics })[];
  const files = index.nodes.filter((n) => n.kind === 'file');
  const filePaths = files.map((f) => f.id);
  const findings: Finding[] = [];
  /** Add a health finding. */
  const add = (rule: string, severity: Finding['severity'], n: IndexNode, message: string, note: string) =>
    findings.push({ rule, category: 'health', severity, message, note, file: n.path || n.id, line: n.line || 1, endLine: n.endLine || n.line || 1, node: n.id });

  // Coverage → per-function coverage and CRAP (cleared first: the report may be gone or newer).
  if (!o.reuseCoverage) for (const n of fns) { delete n.metrics.cov; delete n.metrics.crap; }
  for (const f of files) if (f.fileMetrics) { if (!o.reuseCoverage) delete f.fileMetrics.cov; delete f.fileMetrics.dupLines; }
  const cov = o.reuseCoverage ? null : readCoverage(root, filePaths, o.coverageFile);
  let measured = 0, crapOver = 0, covLines = 0, covHit = 0;
  if (o.reuseCoverage) for (const n of fns) if (n.metrics.crap != null) { measured++; if (n.metrics.crap > th.crap) crapOver++; }
  if (cov) {
    for (const f of files) {
      const hits = cov.hits.get(f.id);
      if (!hits) continue;
      let t = 0, c = 0;
      for (const h of hits.values()) { t++; if (h > 0) c++; }
      covLines += t; covHit += c;
      if (f.fileMetrics) f.fileMetrics.cov = t ? r1((c / t) * 100) : undefined;
    }
    for (const n of fns) {
      const c = lineCoverage(cov.hits.get(n.path || ''), n.line || 1, n.endLine || n.line || 1);
      if (c == null) continue;
      n.metrics.cov = c;
      n.metrics.crap = crap(n.metrics.cc, c);
      measured++;
      if (n.metrics.crap > th.crap) {
        crapOver++;
        add('health-crap', 'warning', n, `CRAP ${n.metrics.crap}: complexity ${n.metrics.cc} with ${c}% coverage`, `Risky to change: complex and not tested enough. Add tests for its branches or split it (CRAP = cc² · (1 − coverage)³ + cc; over ${th.crap} is risky).`);
      }
    }
  }
  // A report older than the files it covers is stale (the numbers may not match the code any more).
  let stale = false;
  if (cov) for (const f of [...cov.hits.keys()].slice(0, 300)) { try { if (fs.statSync(path.join(root, f)).mtimeMs > cov.mtimeMs + 1000) { stale = true; break; } } catch { /* gone */ } }

  // Per-function findings: complexity, cognitive complexity, maintainability, growth (and CRAP from a reused coverage).
  for (const n of fns) {
    const m = n.metrics;
    if (o.reuseCoverage && m.crap != null && m.crap > th.crap) add('health-crap', 'warning', n, `CRAP ${m.crap}: complexity ${m.cc} with ${m.cov}% coverage`, `Risky to change: complex and not tested enough. Add tests for its branches or split it (CRAP = cc² · (1 − coverage)³ + cc; over ${th.crap} is risky).`);
    if (m.cog > th.cognitive) add('health-cognitive', m.cog > th.cognitive * 2 ? 'warning' : 'info', n, `Hard to understand: cognitive complexity ${m.cog} (limit ${th.cognitive})`, 'Nested branches and loops make code hard to follow. Extract the inner blocks into named functions, return early, and flatten conditions.');
    else if (m.cc > th.cyclomatic) add('health-complexity', 'info', n, `Many paths: cyclomatic complexity ${m.cc} (limit ${th.cyclomatic})`, `${m.cc} independent paths need ${m.cc} tests to cover. Split the decisions into smaller functions.`);
    if (m.loc >= 5 && m.mi < th.maintainability) add('health-maintainability', 'info', n, `Low maintainability: index ${m.mi}/100`, 'From size, complexity and Halstead volume (Visual Studio scale: below 10 is low). Shorten it and reduce branching.');
    if (/2ⁿ|n³|n\^|n² log/.test(m.bigO)) add('health-big-o', 'hint', n, `Grows fast with input: estimated ${m.bigO} (${m.bigOWhy})`, 'Estimated from loop nesting, sorting inside loops and recursion — check the real input sizes. Index lookups (maps, sets) or memoization often remove a level.');
  }

  // Duplication.
  const dup = findClones(o.fps);
  let dupLinesTotal = 0;
  for (const f of files) { const d = dup.dupLines.get(f.id); if (d && f.fileMetrics) { f.fileMetrics.dupLines = d; dupLinesTotal += d; } }
  for (const c of dup.clones.slice(0, 200)) {
    const n = byId.get(c.a.file);
    if (n && c.lines >= 6) findings.push({ rule: 'health-duplicate', category: 'health', severity: 'info', message: `${c.lines} lines also in ${c.b.file}:${c.b.from}`, note: 'Copied code (same tokens, names may differ): a fix in one copy is easily missed in the other. Extract it into a shared function.', file: c.a.file, line: c.a.from, endLine: c.a.to, node: c.a.file });
  }

  // Classes (Chidamber & Kemerer).
  const ownerOf = new Map<string, string | null>();
  /** The main author of a file, from git history. */
  const owner = (id: string) => { let v = ownerOf.get(id); if (v === undefined) { v = ownerClass(byId.get(id), byId); ownerOf.set(id, v); } return v; };
  const coupled = new Map<string, Set<string>>(), called = new Map<string, Set<string>>(), children = new Map<string, number>(), parentOf = new Map<string, string>();
  for (const e of index.edges) {
    if (e.relation === 'extends') { parentOf.set(e.from, e.to); children.set(e.to, (children.get(e.to) || 0) + 1); continue; }
    if (!DEPENDENCY_RELATIONS.has(e.relation)) continue;
    const a = owner(e.from), b = owner(e.to);
    if (!a || !b || a === b) continue;
    (coupled.get(a) || coupled.set(a, new Set()).get(a)!).add(b);
    (coupled.get(b) || coupled.set(b, new Set()).get(b)!).add(a);
    if (e.relation === 'calls') (called.get(a) || called.set(a, new Set()).get(a)!).add(e.to);
  }
  const methodsOf = new Map<string, (IndexNode & { metrics: CodeMetrics })[]>();
  for (const f of fns) if (f.parent) { const l = methodsOf.get(f.parent); if (l) l.push(f); else methodsOf.set(f.parent, [f]); }
  const classes = index.nodes.filter((n) => CLASSY.has(n.kind) && !n.test).map((c) => {
    const methods = methodsOf.get(c.id) || [];
    let dit = 0; for (let cur = c.id, seen = new Set<string>(); parentOf.has(cur) && !seen.has(cur) && dit < 20; seen.add(cur), cur = parentOf.get(cur)!) dit++;
    return { id: c.id, wmc: methods.reduce((s, m) => s + m.metrics.cc, 0), dit, noc: children.get(c.id) || 0, cbo: (coupled.get(c.id) || new Set()).size, rfc: methods.length + (called.get(c.id) || new Set()).size, methods: methods.length };
  }).filter((c) => c.methods).sort((a, b) => b.wmc - a.wmc).slice(0, 50);

  // Git history: churn × complexity hotspots, change coupling, knowledge.
  const hist = o.history ? await o.history.catch(() => null) : await repoHistory(root, filePaths, o.cacheDir).catch(() => null);
  let history: HealthReport['history'];
  let hotLost = 0, hotCount = 0;
  if (hist) {
    const ccOf = new Map(files.map((f) => [f.id, f.fileMetrics ? f.fileMetrics.cc : 0]));
    const entries = Object.entries(hist.files).filter(([f]) => (ccOf.get(f) || 0) > 0);
    const maxC = Math.max(1, ...entries.map(([, h]) => h.commits)), maxCc = Math.max(1, ...entries.map(([f]) => ccOf.get(f) || 0));
    const p90 = pct(entries.map(([, h]) => h.commits), 90);
    const hotspots = entries.map(([f, h]) => ({ file: f, commits: h.commits, cc: ccOf.get(f) || 0, churn: h.added + h.deleted, score: Math.round((h.commits / maxC) * ((ccOf.get(f) || 0) / maxCc) * 100) / 100 }))
      .filter((h) => h.commits >= 3).sort((a, b) => b.score - a.score).slice(0, 20);
    const hot = hotspots.filter((h) => h.commits >= Math.max(3, p90) && h.cc >= th.cyclomatic * 2);
    for (const h of hot.slice(0, 8)) { const n = byId.get(h.file); if (n) add('health-hotspot', 'warning', n, `Hotspot: changed in ${h.commits} commits (${hist.months} months) and complex (total complexity ${h.cc})`, 'Code that changes often and is complex is where defects and effort concentrate (Tornhill). Refactor it first: split it and add tests.'); }
    hotCount = hot.length;
    hotLost = Math.min(20, hot.length * 3);
    // Change coupling without a static dependency is hidden coupling.
    const fileOf = (id: string) => (byId.get(id) && byId.get(id)!.path) || id.split('::')[0];
    const deps = new Set<string>();
    for (const e of index.edges) if (DEPENDENCY_RELATIONS.has(e.relation)) { const a = fileOf(e.from), b = fileOf(e.to); if (a !== b) { deps.add(`${a}\u0000${b}`); deps.add(`${b}\u0000${a}`); } }
    const coupling = hist.coupling.map((c) => ({ ...c, dependent: deps.has(`${c.a}\u0000${c.b}`) }));
    for (const c of coupling.filter((x) => !x.dependent && x.degree >= 0.5 && x.shared >= 5).slice(0, 10)) {
      const n = byId.get(c.a);
      if (n) add('health-change-coupling', 'info', n, `Changes together with ${c.b} in ${Math.round(c.degree * 100)}% of commits, with no dependency between them`, 'Hidden coupling: the two files share knowledge (a format, a protocol, copied logic) that the code does not show. Make it explicit or move it to one place.');
    }
    const solo = Object.values(hist.files).filter((h) => h.authors === 1 && h.commits >= 3).length;
    history = { months: hist.months, commits: hist.commits, authors: hist.authors, truckFactor: hist.truckFactor, truckAuthors: hist.truckAuthors, hotspots, coupling: coupling.slice(0, 30), soloFiles: solo };
  }

  // Summary numbers.
  const fnLoc = fns.reduce((s, n) => s + n.metrics.loc, 0) || 1;
  const loc = files.reduce((s, f) => s + (f.fileMetrics ? f.fileMetrics.loc : 0), 0) || 1;
  const ccs = fns.map((n) => n.metrics.cc), cogs = fns.map((n) => n.metrics.cog);
  /** The share of items that pass, as a 0..1 fraction. */
  const share = (pred: (m: CodeMetrics) => boolean) => fns.filter((n) => pred(n.metrics)).reduce((s, n) => s + n.metrics.loc, 0) / fnLoc;
  const riskyShare = share((m) => m.cog > th.cognitive);
  const lowMiShare = share((m) => m.mi < 20);
  const dupShare = dupLinesTotal / loc;
  const bigO: Record<string, number> = {};
  for (const n of fns) bigO[n.metrics.bigO] = (bigO[n.metrics.bigO] || 0) + 1;
  /** The worst functions by a measure. */
  const top = (key: (m: CodeMetrics) => number | undefined, n = 25): HealthRef[] =>
    fns.filter((f) => key(f.metrics) != null).sort((a, b) => key(b.metrics)! - key(a.metrics)!).slice(0, n).map((f) => ({ id: f.id, value: key(f.metrics)! }));
  /** Sort by a measure, highest first. */
  const order = (s: string) => (/2ⁿ/.test(s) ? 100 : (/\^(\d+)/.exec(s) ? Number(/\^(\d+)/.exec(s)![1]) * 10 : /³/.test(s) ? 30 : /²/.test(s) ? 20 : /n/.test(s) ? 10 : 0) + (/log/.test(s) ? 5 : 0));

  // Dead code (ISO/IEC 5055 maintainability, CWE-561): private / unexported functions nothing in the repository refers to.
  for (const n of deadCode(index, root)) add('health-dead-code', 'info', n, `${n.name} is never used: nothing in the repository calls or refers to it`, 'Code that cannot be reached still has to be read and kept compiling. Remove it, or export it if it is used from outside. Only private / unexported functions are checked. ISO/IEC 5055 maintainability weakness (CWE-561, dead code).');

  // Score: each part loses points up to its maximum; the parts add up to 100.
  const crapShare = measured ? crapOver / measured : 0;
  const parts: HealthPart[] = [
    { id: 'complexity', label: 'Complexity', max: 25, lost: 25 * Math.min(1, riskyShare / 0.25), value: `${Math.round(riskyShare * 100)}% of function code is over cognitive complexity ${th.cognitive}`, note: 'Cognitive complexity (SonarSource) per function; the share of code in functions over the limit. Full loss at 25%.' },
    { id: 'coverage', label: 'CRAP', max: 20, lost: cov || measured ? 20 * Math.min(1, crapShare / 0.1) : 0, value: !cov && measured ? `${crapOver} of ${measured} measured functions over CRAP ${th.crap} (each project's own report)` : cov ? `${crapOver} of ${measured} measured functions over CRAP ${th.crap} · ${covLines ? Math.round((covHit / covLines) * 100) : 0}% line coverage` : 'No coverage report found — run your tests with coverage (lcov, Istanbul, Cobertura, coverage.py, JaCoCo, Go)', note: 'CRAP = complexity² · (1 − coverage)³ + complexity (Savoia & Evans). Full loss when 10% of measured functions are over the limit.' },
    { id: 'duplication', label: 'Duplication', max: 20, lost: 20 * Math.min(1, dupShare / 0.2), value: `${r1(dupShare * 100)}% of code lines are in clones (${dup.clones.length} copies)`, note: `Copies of ${CLONE_K}+ tokens with names normalized (winnowing). Full loss at 20%.` },
    { id: 'maintainability', label: 'Maintainability', max: 15, lost: 15 * Math.min(1, lowMiShare / 0.25), value: `${Math.round(lowMiShare * 100)}% of function code has a Maintainability Index under 20`, note: 'Maintainability Index from Halstead volume, complexity and size (Visual Studio 0–100). Full loss at 25%.' },
    { id: 'hotspots', label: 'Change risk', max: 20, lost: hotLost, value: history ? `${hotCount} complex file${hotCount === 1 ? '' : 's'} that change often · truck factor ${history.truckFactor}` : 'No git history', note: 'Churn × complexity hotspots from the last 12 months of git history (Tornhill; Nagappan & Ball). 3 points per hotspot.' },
  ].map((p) => ({ ...p, lost: Math.round(p.lost * 10) / 10 }));
  const score = Math.max(0, Math.round(100 - parts.reduce((s, p) => s + p.lost, 0)));
  const grade = score >= 90 ? 'A' : score >= 80 ? 'B' : score >= 70 ? 'C' : score >= 60 ? 'D' : 'E';

  index.health = {
    score, grade, parts, functions: fns.length, fnLoc, loc,
    complexity: { avgCc: r1(ccs.reduce((s, x) => s + x, 0) / (ccs.length || 1)), p90Cc: pct(ccs, 90), overCc: ccs.filter((x) => x > th.cyclomatic).length, avgCog: r1(cogs.reduce((s, x) => s + x, 0) / (cogs.length || 1)), overCog: cogs.filter((x) => x > th.cognitive).length },
    maintainability: { avg: Math.round(fns.reduce((s, n) => s + n.metrics.mi, 0) / (fns.length || 1)), low: fns.filter((n) => n.metrics.mi < 10).length, moderate: fns.filter((n) => n.metrics.mi >= 10 && n.metrics.mi < 20).length, good: fns.filter((n) => n.metrics.mi >= 20).length },
    bigO,
    coverage: cov ? { file: path.relative(root, cov.file) || cov.file, format: cov.format, ageDays: Math.floor((Date.now() - cov.mtimeMs) / 86400000), stale, files: cov.hits.size, lineCov: covLines ? r1((covHit / covLines) * 100) : 0, measured, crapOver } : undefined,
    duplication: { dupLines: dupLinesTotal, share: r1(dupShare * 100), clones: dup.clones.slice(0, 50) },
    history, classes,
    top: { cognitive: top((m) => m.cog), cyclomatic: top((m) => m.cc), crap: top((m) => m.crap), bigO: top((m) => order(m.bigO)).map((r) => ({ ...r, label: byId.get(r.id)!.metrics!.bigO })), mi: top((m) => 100 - m.mi).map((r) => ({ ...r, value: 100 - r.value })) },
  };
  index.findings = [...(index.findings || []).filter((f) => !HEALTH_RULES.has(f.rule)), ...findings];
  const counts = new Map<string, number>();
  for (const f of findings) counts.set(f.rule, (counts.get(f.rule) || 0) + 1);
  index.rules = (index.rules || []).filter((r) => !HEALTH_RULES.has(r.id));
  for (const [id, n] of counts) { const f = findings.find((x) => x.rule === id)!; index.rules.push({ id, kind: 'finding', category: 'health', severity: f.severity, message: f.note || id, languages: [], source: '(code health)', matches: n }); }
}
