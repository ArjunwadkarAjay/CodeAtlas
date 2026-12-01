/*
 * Design analysis over the index: what a senior reviewer looks at first.
 *
 *   metrics    per folder: afferent / efferent coupling (Ca, Ce), instability
 *              I = Ce / (Ca + Ce), abstractness A (abstract types / types) and
 *              distance from the main sequence D = |A + I - 1| (Robert C. Martin)
 *   cycles     dependency cycles between files and between folders (Tarjan SCC)
 *   layers     violations of the layer order in codeatlas/design.yml
 *   hotspots   long functions, long parameter lists, large classes and files,
 *              high fan-out / fan-in
 *   patterns   design patterns recognised from structure (names, kinds,
 *              signatures, implements / instantiates / uses_type / calls edges)
 *
 * Pure: no I/O. The main process loads the config and attaches the report and
 * its findings (category "design") to the index.
 */
import type { CodeAtlasIndex, Finding, IndexEdge, IndexNode } from './types.js';

/** Limits above which code counts as a hotspot. Includes cyclomatic, cognitive, CRAP and maintainability limits. */
export interface Thresholds {
  /** lines in one function or method */
  functionLines: number;
  /** parameters of one function (self / this not counted) */
  params: number;
  /** members (methods and fields) of one class */
  classMembers: number;
  /** functions and types in one file */
  fileSymbols: number;
  /** distinct symbols one function calls */
  fanOut: number;
  /** cyclomatic complexity of one function (McCabe suggests 10) */
  cyclomatic: number;
  /** cognitive complexity of one function (SonarSource default 15) */
  cognitive: number;
  /** CRAP score of one function, with a coverage report (crap4j: 30) */
  crap: number;
  /** lowest Maintainability Index of a function, 0–100 (Visual Studio: below 10 is low) */
  maintainability: number;
}
export const DEFAULT_THRESHOLDS: Thresholds = { functionLines: 60, params: 5, classMembers: 25, fileSymbols: 40, fanOut: 15, cyclomatic: 10, cognitive: 15, crap: 30, maintainability: 10 };

/** A named group of paths (one architectural layer) with an optional description of what belongs there and what it may use. */
export interface LayerDef { name: string; paths: string[]; /** what belongs in the layer and what it may use */ description?: string }
/** The project's design rules (codeatlas/design.yml): description, layers, allowed dependencies, limits with reasons, ignored paths. `targets` are where looser limits should end up. `forbid` lists dependencies the project rules out. */
export interface DesignConfig {
  /** ordered top (depends on others) → bottom (depended on) */
  layers: LayerDef[];
  /** explicit allowed dependencies; without it a layer may use the layers below it */
  allow?: { from: string; to: string[] }[];
  thresholds: Thresholds;
  /** path globs left out of the analysis */
  ignore: string[];
  /** one paragraph on the intended architecture */
  description?: string;
  /** why each threshold has its value (from design.yml `reasons:`) */
  reasons?: Partial<Record<keyof Thresholds, string>>;
  /** thresholds set by the project (others are defaults) */
  projectThresholds?: (keyof Thresholds)[];
  /** dependencies the project forbids (design.yml `forbid:`), e.g. from a rule its docs state */
  forbid?: Forbid[];
  /** where a limit should end up when it is set looser for now (design.yml `targets:`, from Discover) */
  targets?: Partial<Record<keyof Thresholds, number>>;
  /** where the config came from, e.g. codeatlas/design.yml */
  source?: string;
  errors?: string[];
}
export const DEFAULT_CONFIG: DesignConfig = { layers: [], thresholds: DEFAULT_THRESHOLDS, ignore: [] };

/** Coupling metrics of one folder. */
export interface UnitMetrics {
  id: string; files: number; types: number; abstract: number;
  /** afferent coupling: files outside that depend on this folder */
  ca: number;
  /** efferent coupling: files outside this folder it depends on */
  ce: number;
  instability: number; abstractness: number; distance: number;
  layer?: string;
}
/** A dependency cycle between files or folders, with the edges that close it. */
export interface Cycle { level: 'file' | 'folder'; nodes: string[]; edges: [string, string][] }
/** A dependency the project forbids: files matching `from` must not depend on files matching `to` (globs). */
export interface Forbid { from: string[]; to: string[]; reason?: string }
/** A file dependency a `forbid:` entry rules out. */
export interface ForbiddenDep { from: string; to: string; reason: string; line?: number }
/** A file dependency that goes against the layer order. */
export interface LayerViolation { fromLayer: string; toLayer: string; from: string; to: string; count: number; line?: number }
/** Code over a threshold. */
export interface Hotspot { id: string; kind: string; metric: 'lines' | 'params' | 'members' | 'symbols' | 'fanOut' | 'fanIn'; value: number; limit: number }
/** A participant of a pattern and its role. */
export interface PatternRole { id: string; role: string }
/** A design pattern recognised from the structure, with its participants and evidence. */
export interface PatternHit { pattern: string; id: string; participants: PatternRole[]; evidence: string; confidence: 'high' | 'medium' }

/** The design analysis of an index: score, metrics, cycles, layer violations, hotspots and patterns, and the config it used (layers with descriptions, which limits the project set). The config carries targets. `forbidden` lists dependencies a forbid entry rules out. `layerSkips` lists dependencies that skip a layer. */
export interface DesignReport {
  score: number;
  grade: 'A' | 'B' | 'C' | 'D' | 'E';
  breakdown: { cycles: number; layers: number; hotspots: number; smells: number };
  config: { source?: string; layers: string[]; errors: string[]; thresholds: Thresholds; description?: string; layerDefs?: LayerDef[]; allow?: { from: string; to: string[] }[]; reasons?: Partial<Record<keyof Thresholds, string>>; projectThresholds?: (keyof Thresholds)[]; targets?: Partial<Record<keyof Thresholds, number>>; forbid?: Forbid[]; ignore?: string[] };
  units: UnitMetrics[];
  cycles: Cycle[];
  violations: LayerViolation[];
  /** dependencies design.yml `forbid:` rules out */
  forbidden: ForbiddenDep[];
  /** dependencies the layer order allows but that skip a layer in between (ISO/IEC 5055 layer-skipping calls) */
  layerSkips: LayerViolation[];
  hotspots: Hotspot[];
  patterns: PatternHit[];
  /** node id → layer name (files and folders) */
  layerOf: Record<string, string>;
  /** per-file coupling: files depending on it (ca) and files it depends on (ce) */
  fileCoupling: Record<string, { ca: number; ce: number }>;
}

/** Relations that make one piece of code depend on another. */
export const DEPENDENCY_RELATIONS = new Set(['imports', 'exports', 'calls', 'uses_type', 'extends', 'implements', 'overrides', 'instantiates', 'injects', 'reads', 'writes', 'uses', 'throws', 'renders', 'decorated_by', 'depends_on']);
export const TYPE_KINDS = new Set(['class', 'struct', 'interface', 'trait', 'protocol', 'record', 'object', 'enum', 'type', 'union']);
const ABSTRACT_KINDS = new Set(['interface', 'trait', 'protocol']);
export const CALLABLE = new Set(['function', 'method', 'constructor', 'hook', 'component', 'accessor']);
const FOLDER = new Set(['dir', 'package', 'repository']);
/** Languages where files of one folder see each other without imports. */
const PACKAGE_SCOPED = /\.(go|java|kt|kts|cs|swift|scala|rs|php|rb|ex|exs|c|h|cc|cpp|hpp|m|mm)$/i;

/** Convert a path glob (`**`, `*`, `?`) to a regular expression anchored at the start. */
export function globToRegExp(glob: string): RegExp {
  let re = '';
  const g = glob.replace(/\/$/, '/**');
  for (let i = 0; i < g.length; i++) {
    const c = g[i];
    if (c === '*' && g[i + 1] === '*') { re += '.*'; i++; if (g[i + 1] === '/') i++; }
    else if (c === '*') re += '[^/]*';
    else if (c === '?') re += '[^/]';
    else re += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${re}$`);
}

/** Number of parameters in a signature (self / this / cls and receivers not counted). */
export function paramCount(signature: string | undefined): number {
  if (!signature) return 0;
  const sig = signature.replace(/^\s*func\s*\([^)]*\)\s*/, 'func '); // Go receiver
  const open = sig.indexOf('(');
  if (open < 0) return 0;
  let depth = 0, cur = '', end = -1;
  const parts: string[] = [];
  for (let i = open + 1; i < sig.length; i++) {
    const c = sig[i];
    if ('([{<'.includes(c)) depth++;
    if (')]}>'.includes(c)) { if (depth === 0 && c === ')') { end = i; break; } depth--; }
    if (c === ',' && depth === 0) { parts.push(cur); cur = ''; } else cur += c;
  }
  if (end < 0) return 0;
  parts.push(cur);
  return parts.map((p) => p.trim()).filter((p) => p && !/^(self|this|cls|&?self|&mut self|mut self)\b/.test(p) && p !== '*' && p !== '/').length;
}

/** Tarjan's strongly connected components; returns components with more than one node. */
export function stronglyConnected(nodes: Iterable<string>, out: Map<string, Set<string>>): string[][] {
  let index = 0;
  const idx = new Map<string, number>(), low = new Map<string, number>(), on = new Set<string>();
  const stack: string[] = [];
  const result: string[][] = [];
  const strong = (v: string) => {
    // iterative to survive deep graphs
    const work: [string, Iterator<string>][] = [[v, (out.get(v) || new Set<string>()).values()]];
    idx.set(v, index); low.set(v, index); index++; stack.push(v); on.add(v);
    while (work.length) {
      const [u, it] = work[work.length - 1];
      const n = it.next();
      if (!n.done) {
        const w = n.value;
        if (!idx.has(w)) { idx.set(w, index); low.set(w, index); index++; stack.push(w); on.add(w); work.push([w, (out.get(w) || new Set<string>()).values()]); }
        else if (on.has(w)) low.set(u, Math.min(low.get(u)!, idx.get(w)!));
        continue;
      }
      work.pop();
      if (work.length) { const p = work[work.length - 1][0]; low.set(p, Math.min(low.get(p)!, low.get(u)!)); }
      if (low.get(u) === idx.get(u)) {
        const comp: string[] = [];
        let w: string;
        do { w = stack.pop()!; on.delete(w); comp.push(w); } while (w !== u);
        if (comp.length > 1) result.push(comp.sort());
      }
    }
  };
  for (const v of nodes) if (!idx.has(v)) strong(v);
  return result;
}

/** Analyse the design of an index against a config (the defaults when none): coupling, cycles, layers, hotspots, patterns, score and grade. Passes the targets through. Checks the forbid entries. Finds layer-skipping dependencies. */
export function analyzeDesign(index: CodeAtlasIndex, cfg: DesignConfig = DEFAULT_CONFIG): DesignReport {
  const t = { ...DEFAULT_THRESHOLDS, ...(cfg.thresholds || {}) };
  const ignore = (cfg.ignore || []).map(globToRegExp);
  const byId = new Map<string, IndexNode>();
  for (const n of index.nodes) if (!n.proposed) byId.set(n.id, n);
  const kids = new Map<string, IndexNode[]>();
  for (const n of byId.values()) if (n.parent) { if (!kids.has(n.parent)) kids.set(n.parent, []); kids.get(n.parent)!.push(n); }
  const fileMemo = new Map<string, string | null>();
  const fileOf = (id: string): string | null => {
    if (fileMemo.has(id)) return fileMemo.get(id)!;
    let n = byId.get(id), r: string | null = null;
    while (n) { if (n.kind === 'file') { r = n.id; break; } n = n.parent ? byId.get(n.parent) : undefined; }
    fileMemo.set(id, r);
    return r;
  };
  const skipFile = (f: string) => { const n = byId.get(f); return !n || !!n.test || ignore.some((re) => re.test(f)); };
  const dirOf = (f: string) => byId.get(f)?.parent || '';
  // Interfaces that only describe data (TypeScript shapes) are not abstractions to extend.
  const isAbstract = (k: IndexNode) => /\babstract\b/.test(k.signature || '') || (ABSTRACT_KINDS.has(k.kind) && (k.kind !== 'interface' || (kids.get(k.id) || []).some((m) => CALLABLE.has(m.kind))));

  // ---- file dependency graph (production code only)
  const fileOut = new Map<string, Set<string>>();
  const edgeLine = new Map<string, number>();
  // A cross-file reference counts when it is certain: typed, backed by an import between the
  // two files, or inside one folder (Go / Java packages need no import). Name-only matches
  // across unrelated files are too noisy for architecture metrics.
  const imported = new Set<string>();
  for (const e of index.edges) if (e.relation === 'imports' || e.relation === 'exports' || e.relation === 'depends_on') { const a = fileOf(e.from), b = fileOf(e.to); if (a && b) imported.add(a + '\u0000' + b); }
  const depEdges: IndexEdge[] = index.edges.filter((e) => DEPENDENCY_RELATIONS.has(e.relation) && e.confidence !== 'ambiguous');
  for (const e of depEdges) {
    const a = fileOf(e.from), b = fileOf(e.to);
    if (!a || !b || a === b || skipFile(a) || skipFile(b)) continue;
    if (e.confidence !== 'typed' && !imported.has(a + '\u0000' + b) && !(dirOf(a) === dirOf(b) && PACKAGE_SCOPED.test(a))) continue;
    if (!fileOut.has(a)) fileOut.set(a, new Set());
    fileOut.get(a)!.add(b);
    const k = a + '\u0000' + b;
    if (!edgeLine.has(k)) edgeLine.set(k, e.line || byId.get(e.from)?.line || 1);
  }
  const files = [...byId.values()].filter((n) => n.kind === 'file' && !skipFile(n.id)).map((n) => n.id);

  // ---- layers
  const layerRes = (cfg.layers || []).map((l) => ({ name: l.name, res: (l.paths || []).map(globToRegExp) }));
  const layerOfPath = (p: string): string | undefined => layerRes.find((l) => l.res.some((re) => re.test(p) || re.test(p + '/')))?.name;
  const layerOf: Record<string, string> = {};
  for (const n of byId.values()) {
    if (n.kind !== 'file' && !FOLDER.has(n.kind)) continue;
    const l = layerOfPath(n.id);
    if (l) layerOf[n.id] = l;
  }
  const order = new Map(layerRes.map((l, i) => [l.name, i]));
  const allowed = (from: string, to: string): boolean => {
    if (from === to) return true;
    const rule = (cfg.allow || []).find((r) => r.from === from);
    if (rule) return rule.to.includes(to);
    return (order.get(to) ?? -1) > (order.get(from) ?? -1);
  };
  const violations: LayerViolation[] = [];
  for (const [a, outs] of fileOut) for (const b of outs) {
    const la = layerOf[a], lb = layerOf[b];
    if (!la || !lb || allowed(la, lb)) continue;
    violations.push({ fromLayer: la, toLayer: lb, from: a, to: b, count: 1, line: edgeLine.get(a + '\u0000' + b) });
  }
  // ---- layer-skipping dependencies: allowed by the order alone, but jumping over a layer in between
  const layerSkips: LayerViolation[] = [];
  if (layerRes.length >= 3) for (const [a, outs] of fileOut) for (const b of outs) {
    const la = layerOf[a], lb = layerOf[b];
    if (!la || !lb || la === lb || (cfg.allow || []).some((x) => x.from === la)) continue;
    const ia = order.get(la) ?? -1, ib = order.get(lb) ?? -1;
    if (ia >= 0 && ib > ia + 1) layerSkips.push({ fromLayer: la, toLayer: lb, from: a, to: b, count: 1, line: edgeLine.get(a + '\u0000' + b) });
  }
  // ---- forbidden dependencies (design.yml forbid:)
  const forbidRes = (cfg.forbid || []).map((f) => ({ from: f.from.map(globToRegExp), to: f.to.map(globToRegExp), reason: f.reason || 'forbidden in codeatlas/design.yml' }));
  const forbidden: ForbiddenDep[] = [];
  if (forbidRes.length) for (const [a, outs] of fileOut) for (const b of outs) {
    const f = forbidRes.find((x) => x.from.some((re) => re.test(a)) && x.to.some((re) => re.test(b)));
    if (f) forbidden.push({ from: a, to: b, reason: f.reason, line: edgeLine.get(a + '\u0000' + b) });
  }

  // ---- folder metrics
  const ancestors = (f: string): string[] => { const out: string[] = []; let d = dirOf(f); while (d) { out.push(d); d = byId.get(d)?.parent || ''; } return out; };
  const ca = new Map<string, Set<string>>(), ce = new Map<string, Set<string>>();
  const add = (m: Map<string, Set<string>>, k: string, v: string) => { if (!m.has(k)) m.set(k, new Set()); m.get(k)!.add(v); };
  for (const [a, outs] of fileOut) {
    const aa = ancestors(a);
    for (const b of outs) {
      const bb = new Set(ancestors(b));
      for (const d of aa) if (!bb.has(d)) add(ce, d, b);
      for (const d of bb) if (!aa.includes(d)) add(ca, d, a);
    }
  }
  const unitFiles = new Map<string, number>(), unitTypes = new Map<string, number>(), unitAbstract = new Map<string, number>();
  for (const f of files) {
    if (!(kids.get(f) || []).length) continue; // not source code (docs, config)
    const types = (function count(id: string): [number, number] {
      let ty = 0, ab = 0;
      for (const k of kids.get(id) || []) {
        if (TYPE_KINDS.has(k.kind)) { ty++; if (isAbstract(k)) ab++; }
        const [a, b] = count(k.id); ty += a; ab += b;
      }
      return [ty, ab];
    })(f);
    for (const d of ancestors(f)) {
      unitFiles.set(d, (unitFiles.get(d) || 0) + 1);
      unitTypes.set(d, (unitTypes.get(d) || 0) + types[0]);
      unitAbstract.set(d, (unitAbstract.get(d) || 0) + types[1]);
    }
  }
  const round = (x: number) => Math.round(x * 100) / 100;
  const units: UnitMetrics[] = [...unitFiles.keys()].filter((d) => !ignore.some((re) => re.test(d))).map((d) => {
    const i = (ca.get(d)?.size || 0), e = (ce.get(d)?.size || 0);
    const types = unitTypes.get(d) || 0, abs = unitAbstract.get(d) || 0;
    const I = i + e ? e / (i + e) : 0, A = types ? abs / types : 0;
    return { id: d, files: unitFiles.get(d) || 0, types, abstract: abs, ca: i, ce: e, instability: round(I), abstractness: round(A), distance: round(Math.abs(A + I - 1)), layer: layerOf[d] };
  }).sort((a, b) => a.id.localeCompare(b.id));

  const fileCoupling: Record<string, { ca: number; ce: number }> = {};
  for (const [a, outs] of fileOut) for (const b of outs) {
    (fileCoupling[a] ||= { ca: 0, ce: 0 }).ce++;
    (fileCoupling[b] ||= { ca: 0, ce: 0 }).ca++;
  }

  // ---- cycles: files, then folders (each file → its folder)
  const cycles: Cycle[] = [];
  for (const comp of stronglyConnected(files, fileOut)) {
    const set = new Set(comp);
    const edges: [string, string][] = [];
    for (const a of comp) for (const b of fileOut.get(a) || []) if (set.has(b)) edges.push([a, b]);
    cycles.push({ level: 'file', nodes: comp, edges });
  }
  const folderOut = new Map<string, Set<string>>();
  for (const [a, outs] of fileOut) for (const b of outs) { const da = dirOf(a), db = dirOf(b); if (da && db && da !== db) add(folderOut, da, db); }
  for (const comp of stronglyConnected([...folderOut.keys()], folderOut)) {
    const set = new Set(comp);
    // only folders that are not inside one another (parent → child links are normal)
    const edges: [string, string][] = [];
    for (const a of comp) for (const b of folderOut.get(a) || []) if (set.has(b) && !b.startsWith(a + '/') && !a.startsWith(b + '/')) edges.push([a, b]);
    if (edges.length) cycles.push({ level: 'folder', nodes: comp, edges });
  }

  // ---- hotspots
  const hotspots: Hotspot[] = [];
  const fanIn = new Map<string, Set<string>>(), fanOut = new Map<string, Set<string>>();
  for (const e of index.edges) if (e.relation === 'calls' && e.from !== e.to && e.confidence !== 'ambiguous') { add(fanOut, e.from, e.to); add(fanIn, e.to, e.from); }
  for (const n of byId.values()) {
    const f = fileOf(n.id);
    if (!f || skipFile(f) || n.test) continue;
    if (CALLABLE.has(n.kind)) {
      const lines = n.line && n.endLine ? n.endLine - n.line + 1 : 0;
      if (lines > t.functionLines) hotspots.push({ id: n.id, kind: n.kind, metric: 'lines', value: lines, limit: t.functionLines });
      const p = paramCount(n.signature);
      if (p > t.params) hotspots.push({ id: n.id, kind: n.kind, metric: 'params', value: p, limit: t.params });
      const fo = fanOut.get(n.id)?.size || 0;
      if (fo > t.fanOut) hotspots.push({ id: n.id, kind: n.kind, metric: 'fanOut', value: fo, limit: t.fanOut });
    }
    if (TYPE_KINDS.has(n.kind) && n.kind !== 'type' && n.kind !== 'union') {
      const m = (kids.get(n.id) || []).length;
      if (m > t.classMembers) hotspots.push({ id: n.id, kind: n.kind, metric: 'members', value: m, limit: t.classMembers });
    }
    if (n.kind === 'file') {
      let s = 0;
      const walk = (id: string) => { for (const k of kids.get(id) || []) { if (CALLABLE.has(k.kind) || TYPE_KINDS.has(k.kind)) s++; walk(k.id); } };
      walk(n.id);
      if (s > t.fileSymbols) hotspots.push({ id: n.id, kind: n.kind, metric: 'symbols', value: s, limit: t.fileSymbols });
    }
  }
  // the most depended-on symbols (informational: changes there ripple)
  const topIn = [...fanIn.entries()].filter(([id]) => { const f = fileOf(id); return f && !skipFile(f); }).sort((a, b) => b[1].size - a[1].size).slice(0, 10);
  for (const [id, s] of topIn) if (s.size >= 8) hotspots.push({ id, kind: byId.get(id)?.kind || '', metric: 'fanIn', value: s.size, limit: 8 });

  // ---- patterns
  const patterns = detectPatterns(byId, kids, index.edges, fileOf, skipFile);

  // ---- score
  // Penalties are weighted by how much each problem costs a maintainer and scaled by size.
  const SEV: Record<string, number> = { error: 1, warning: 0.5, info: 0.1, hint: 0.05 };
  const smells = (index.findings || []).filter((f) => f.category === 'design').reduce((s, f) => s + (SEV[f.severity] ?? 0.1), 0);
  const HOT: Record<string, number> = { members: 1, symbols: 1, lines: 0.6, params: 0.4, fanOut: 0.3, fanIn: 0 };
  const hot = hotspots.reduce((s, x) => s + (HOT[x.metric] ?? 0), 0);
  const sourceFiles = files.filter((f) => (kids.get(f) || []).length).length;
  const sized = Math.max(10, sourceFiles);
  const breakdown = {
    cycles: Math.min(35, cycles.reduce((s, c) => s + (c.level === 'folder' ? 6 : 3) + c.nodes.length * 0.5, 0)),
    layers: Math.min(30, (violations.length + forbidden.length) * 2),
    hotspots: Math.min(20, (hot / sized) * 25),
    smells: Math.min(15, (smells / sized) * 30),
  };
  const score = Math.max(0, Math.round(100 - breakdown.cycles - breakdown.layers - breakdown.hotspots - breakdown.smells));
  const grade = score >= 90 ? 'A' : score >= 80 ? 'B' : score >= 70 ? 'C' : score >= 60 ? 'D' : 'E';
  return {
    score, grade,
    breakdown: { cycles: Math.round(breakdown.cycles), layers: Math.round(breakdown.layers), hotspots: Math.round(breakdown.hotspots), smells: Math.round(breakdown.smells) },
    config: { source: cfg.source, layers: (cfg.layers || []).map((l) => l.name), errors: cfg.errors || [], thresholds: t, description: cfg.description, layerDefs: cfg.layers, allow: cfg.allow, reasons: cfg.reasons, projectThresholds: cfg.projectThresholds, targets: cfg.targets, forbid: cfg.forbid, ignore: cfg.ignore },
    units, cycles, violations, forbidden, layerSkips, hotspots, patterns, layerOf, fileCoupling,
  };
}

// ------------------------------------------------------------------ patterns

const HAS = (names: string[], re: RegExp) => names.some((n) => re.test(n));

/** Recognise design patterns from the structure of the graph. */
export function detectPatterns(
  byId: Map<string, IndexNode>, kids: Map<string, IndexNode[]>, edges: IndexEdge[],
  fileOf: (id: string) => string | null, skipFile: (f: string) => boolean,
): PatternHit[] {
  const hits: PatternHit[] = [];
  const seen = new Set<string>();
  const hit = (h: PatternHit) => { const k = h.pattern + '\u0000' + h.id; if (!seen.has(k)) { seen.add(k); hits.push(h); } };
  const live = (n: IndexNode) => { const f = fileOf(n.id); return !!f && !skipFile(f) && !n.test; };
  const types = [...byId.values()].filter((n) => ['class', 'struct', 'interface', 'trait', 'protocol', 'object', 'record'].includes(n.kind) && live(n));
  const membersOf = (id: string) => kids.get(id) || [];
  const methodNames = (id: string) => membersOf(id).filter((k) => CALLABLE.has(k.kind)).map((k) => k.name);
  const ownerType = (id: string): string | null => { let n = byId.get(id); while (n && !['class', 'struct', 'interface', 'trait', 'protocol', 'object', 'record'].includes(n.kind)) n = n.parent ? byId.get(n.parent) : undefined; return n ? n.id : null; };

  // inheritance: interface → implementers; type → types it holds / refers to
  const impl = new Map<string, Set<string>>(), refs = new Map<string, Set<string>>(), inst = new Map<string, Set<string>>(), callsInto = new Map<string, Set<string>>();
  const add = (m: Map<string, Set<string>>, k: string, v: string) => { if (!m.has(k)) m.set(k, new Set()); m.get(k)!.add(v); };
  for (const e of edges) {
    if (e.relation === 'implements' || e.relation === 'extends') add(impl, e.to, e.from);
    if (e.relation === 'uses_type') { const o = ownerType(e.from) || e.from; if (o !== e.to) add(refs, o, e.to); }
    if (e.relation === 'instantiates') add(inst, e.from, e.to);
    if (e.relation === 'calls') { const a = ownerType(e.from), b = ownerType(e.to); if (a && b && a !== b) add(callsInto, a, b); }
  }

  for (const n of types) {
    const names = methodNames(n.id);
    const members = membersOf(n.id);
    const memberNames = members.map((m) => m.name);
    const sig = n.signature || '';
    // Singleton: a static instance accessor / private constructor
    const staticInst = members.some((m) => /^(_?instance|INSTANCE|shared|default|_default)$/.test(m.name) && /\bstatic\b|^[A-Z_]+$/.test((m.signature || '') + ' ' + m.name))
      || names.some((x) => /^(getInstance|get_instance|shared|instance)$/.test(x))
      || members.some((m) => (m.kind === 'constructor' || m.name === 'constructor') && /^\s*private\s+constructor\b/.test(m.signature || ''));
    if (staticInst) hit({ pattern: 'Singleton', id: n.id, participants: [{ id: n.id, role: 'singleton' }], evidence: 'static instance accessor or private constructor', confidence: 'high' });
    // Builder
    const fluent = members.filter((m) => CALLABLE.has(m.kind) && new RegExp(`(:\\s*this\\b|->\\s*Self\\b|->\\s*['"]?${n.name}\\b|\\)\\s*\\*?${n.name}\\b|:\\s*${n.name}\\b)`).test(m.signature || '')).length;
    if (/Builder$/.test(n.name) || (fluent >= 3 && HAS(names, /^(build|Build|create)$/))) hit({ pattern: 'Builder', id: n.id, participants: [{ id: n.id, role: 'builder' }], evidence: /Builder$/.test(n.name) ? 'named *Builder' : `${fluent} fluent setters and build()`, confidence: fluent >= 2 || HAS(names, /^(build|Build)$/) ? 'high' : 'medium' });
    // Factory class
    if (/Factory$/.test(n.name)) hit({ pattern: 'Factory', id: n.id, participants: [{ id: n.id, role: 'factory' }, ...[...(inst.get(n.id) || [])].map((p) => ({ id: p, role: 'product' }))], evidence: 'named *Factory', confidence: 'medium' });
    // Observer
    if ((HAS(names, /^(subscribe|on|addListener|addEventListener|register|watch|attach)$/) && HAS(names, /^(emit|notify|notifyAll|dispatch|publish|fire|trigger|broadcast)$/)) || /(Emitter|EventBus|Observable|Subject|Publisher)$/.test(n.name)) {
      hit({ pattern: 'Observer', id: n.id, participants: [{ id: n.id, role: 'subject' }], evidence: 'subscribe + notify methods', confidence: 'high' });
    }
    // Repository
    if (/(Repository|Repo|Store|DAO|Dao)$/.test(n.name) && names.filter((x) => /^(find|get|list|save|insert|update|delete|remove|create|query|fetch|put)/i.test(x)).length >= 2) {
      hit({ pattern: 'Repository', id: n.id, participants: [{ id: n.id, role: 'repository' }], evidence: 'data-access methods on a *Repository/*Store type', confidence: 'high' });
    }
    // Adapter / Facade by name
    if (/Adapter$/.test(n.name)) hit({ pattern: 'Adapter', id: n.id, participants: [{ id: n.id, role: 'adapter' }, ...[...(callsInto.get(n.id) || [])].slice(0, 3).map((p) => ({ id: p, role: 'adaptee' }))], evidence: 'named *Adapter', confidence: 'medium' });
    if (/Facade$/.test(n.name) || ((callsInto.get(n.id)?.size || 0) >= 4 && names.length >= 3 && /(Service|Manager|Client|Api|API)$/.test(n.name))) {
      hit({ pattern: 'Facade', id: n.id, participants: [{ id: n.id, role: 'facade' }, ...[...(callsInto.get(n.id) || [])].slice(0, 5).map((p) => ({ id: p, role: 'subsystem' }))], evidence: `one entry point over ${callsInto.get(n.id)?.size || 0} collaborators`, confidence: /Facade$/.test(n.name) ? 'high' : 'medium' });
    }
    // Template method: abstract class with abstract hooks called by a concrete method
    if (/\babstract\b/.test(sig)) {
      const abs = members.filter((m) => /\babstract\b/.test(m.signature || ''));
      if (abs.length) hit({ pattern: 'Template Method', id: n.id, participants: [{ id: n.id, role: 'abstract class' }, ...abs.map((m) => ({ id: m.id, role: 'hook' })), ...[...(impl.get(n.id) || [])].map((p) => ({ id: p, role: 'concrete class' }))], evidence: `${abs.length} abstract step(s)`, confidence: 'medium' });
    }
    // Visitor
    if (names.filter((x) => /^visit[A-Z_]/.test(x)).length >= 2) hit({ pattern: 'Visitor', id: n.id, participants: [{ id: n.id, role: 'visitor' }], evidence: 'visitX methods', confidence: 'high' });
    // Dependency injection through the constructor
    const ctor = members.find((m) => m.kind === 'constructor' || m.name === 'constructor' || m.name === '__init__');
    const injected = ctor ? [...(refs.get(n.id) || [])].filter((r) => ['interface', 'trait', 'protocol'].includes(byId.get(r)?.kind || '')) : [];
    if (ctor && injected.length >= 2) hit({ pattern: 'Dependency Injection', id: n.id, participants: [{ id: n.id, role: 'client' }, ...injected.map((r) => ({ id: r, role: 'abstraction' }))], evidence: `depends on ${injected.length} abstractions`, confidence: 'medium' });
    void memberNames;
  }

  // Interface-centred patterns
  for (const n of types) {
    if (!['interface', 'trait', 'protocol'].includes(n.kind) && !/\babstract\b/.test(n.signature || '')) continue;
    const impls = [...(impl.get(n.id) || [])].filter((id) => byId.has(id));
    const names = methodNames(n.id);
    const consumers = [...refs.entries()].filter(([k, v]) => v.has(n.id) && !impls.includes(k) && k !== n.id).map(([k]) => k);
    // Decorator / Composite: an implementer that holds the same abstraction
    for (const c of impls) {
      if (!(refs.get(c)?.has(n.id))) continue;
      const fieldSigs = membersOf(c).filter((m) => m.kind === 'field' || m.kind === 'property').map((m) => m.signature || '');
      const many = fieldSigs.some((s) => new RegExp(`(${n.name}\\[\\]|\\[\\]${n.name}|List<${n.name}>|Array<${n.name}>|Vec<[^>]*${n.name}>|list\\[${n.name}\\])`).test(s));
      hit({ pattern: many ? 'Composite' : 'Decorator', id: c, participants: [{ id: n.id, role: 'component' }, { id: c, role: many ? 'composite' : 'decorator' }], evidence: many ? `implements ${n.name} and holds many ${n.name}` : `implements ${n.name} and wraps another ${n.name}`, confidence: 'medium' });
    }
    if (impls.length < 2) continue;
    const command = names.length === 1 && /^(execute|run|handle|call|invoke|apply|perform)$/i.test(names[0]);
    hit({
      pattern: command ? 'Command' : 'Strategy', id: n.id,
      participants: [{ id: n.id, role: command ? 'command' : 'strategy' }, ...impls.map((id) => ({ id, role: command ? 'concrete command' : 'concrete strategy' })), ...consumers.slice(0, 4).map((id) => ({ id, role: command ? 'invoker' : 'context' }))],
      evidence: `${impls.length} implementations${consumers.length ? `, used through the abstraction by ${consumers.length}` : ''}`,
      confidence: consumers.length ? 'high' : 'medium',
    });
  }

  // Factory methods: one function creating several kinds of things
  for (const [fn, created] of inst) {
    const n = byId.get(fn);
    if (!n || !live(n) || !CALLABLE.has(n.kind)) continue;
    const named = /^(create|make|build|new|from|of|get)[A-Z_]|^New[A-Z]|[Ff]actory/.test(n.name);
    if (created.size >= 2 || (named && created.size >= 1 && /Factory|^create|^make/.test(n.name))) {
      hit({ pattern: 'Factory', id: fn, participants: [{ id: fn, role: 'factory method' }, ...[...created].map((id) => ({ id, role: 'product' }))], evidence: `creates ${created.size} type(s)`, confidence: created.size >= 2 && named ? 'high' : 'medium' });
    }
  }

  // Middleware / chain of responsibility: (req, res, next) handlers
  for (const n of byId.values()) {
    if (!CALLABLE.has(n.kind) || !live(n)) continue;
    if (/\(\s*(req|request|ctx|context)\b[^)]*\bnext\b/.test(n.signature || '')) hit({ pattern: 'Chain of Responsibility', id: n.id, participants: [{ id: n.id, role: 'handler' }], evidence: 'handler taking next()', confidence: 'medium' });
  }
  return hits.sort((a, b) => a.pattern.localeCompare(b.pattern) || a.id.localeCompare(b.id));
}

// ------------------------------------------------------------------ findings

const short = (id: string) => id.split('/').pop() || id;

/** Rule ids of the findings produced by the analysis (not by smell rules). */
export const ANALYSIS_RULES = new Set(['design-cycle', 'design-folder-cycle', 'design-layer', 'design-forbidden', 'design-layer-skip', 'design-long-function', 'design-many-params', 'design-large-class', 'design-large-file', 'design-high-fan-out', 'design-zone-of-pain']);

/** Design problems as findings (category "design") so they show on boxes and in Findings. Includes design-forbidden. Includes design-layer-skip. */
export function designFindings(r: DesignReport, index: CodeAtlasIndex): Finding[] {
  const byId = new Map(index.nodes.map((n) => [n.id, n]));
  const out: Finding[] = [];
  const at = (id: string) => { const n = byId.get(id); return { file: n?.path || id, line: n?.line || 1, endLine: n?.endLine || n?.line || 1 }; };
  for (const c of r.cycles) {
    if (c.level !== 'file') continue;
    const loop = c.nodes.slice(0, 5).map(short).join(' → ') + (c.nodes.length > 5 ? ' → …' : '') + ' → ' + short(c.nodes[0]);
    for (const f of c.nodes) out.push({ rule: 'design-cycle', category: 'design', severity: 'warning', message: `Dependency cycle of ${c.nodes.length} files: ${loop}`, note: 'Break it with an interface in the lower module, or move the shared part out.', file: f, line: 1, endLine: 1, node: f });
  }
  for (const c of r.cycles) {
    if (c.level !== 'folder') continue;
    for (const [a, b] of c.edges) out.push({ rule: 'design-folder-cycle', category: 'design', severity: 'warning', message: `Folders depend on each other: ${a} ↔ ${b}`, note: 'Folders in a cycle cannot be understood, tested or released separately.', file: a, line: 1, endLine: 1, node: a });
  }
  for (const v of r.layerSkips || []) out.push({ rule: 'design-layer-skip', category: 'design', severity: 'info', message: `Layer "${v.fromLayer}" reaches "${v.toLayer}" past the layer between them: ${short(v.from)} → ${short(v.to)}`, note: 'Skipping a layer couples the top to details the middle layer should hide. Go through the layer in between, or list the dependency in design.yml `allow` if it is intended. ISO/IEC 5055 maintainability weakness (layer-skipping call).', file: v.from, line: v.line || 1, endLine: v.line || 1, node: v.from });
  for (const v of r.forbidden || []) out.push({ rule: 'design-forbidden', category: 'design', severity: 'error', message: `${short(v.from)} must not depend on ${short(v.to)}`, note: v.reason, file: v.from, line: v.line || 1, endLine: v.line || 1, node: v.from });
  for (const v of r.violations) out.push({ rule: 'design-layer', category: 'design', severity: 'error', message: `Layer "${v.fromLayer}" must not depend on "${v.toLayer}": ${short(v.from)} → ${short(v.to)}`, note: 'See codeatlas/design.yml for the allowed direction.', file: v.from, line: v.line || 1, endLine: v.line || 1, node: v.from });
  const H: Record<string, [string, Finding['severity'], (h: Hotspot) => string, string]> = {
    lines: ['design-long-function', 'info', (h) => `Long ${h.kind}: ${h.value} lines (limit ${h.limit})`, 'Split it into steps with names; long functions hide several responsibilities.'],
    params: ['design-many-params', 'info', (h) => `Too many parameters: ${h.value} (limit ${h.limit})`, 'Group related parameters into an object or split the function.'],
    members: ['design-large-class', 'warning', (h) => `Large ${h.kind}: ${h.value} members (limit ${h.limit})`, 'A class this size usually has several responsibilities (Single Responsibility Principle).'],
    symbols: ['design-large-file', 'info', (h) => `Large file: ${h.value} functions and types (limit ${h.limit})`, 'Split by responsibility into a folder of smaller modules.'],
    fanOut: ['design-high-fan-out', 'info', (h) => `Calls ${h.value} different functions (limit ${h.limit})`, 'High fan-out couples this code to many others; consider a coordinator or smaller steps.'],
  };
  for (const h of r.hotspots) {
    const d = H[h.metric];
    if (!d) continue;
    out.push({ rule: d[0], category: 'design', severity: d[1], message: d[2](h), note: d[3], ...at(h.id), node: h.id });
  }
  for (const u of r.units) {
    if (u.types >= 3 && u.ca >= 3 && u.instability < 0.25 && u.abstractness < 0.25) {
      out.push({ rule: 'design-zone-of-pain', category: 'design', severity: 'info', message: `Stable and concrete: ${u.ca} files depend on it, ${Math.round(u.abstractness * 100)}% abstract (D=${u.distance})`, note: 'Hard to change: many dependents and no abstractions to extend. Add interfaces where it varies.', file: u.id, line: 1, endLine: 1, node: u.id });
    }
  }
  return out;
}

/** A starting design.yml: top-level source folders as layers, most dependent first. */
export function suggestConfig(r: DesignReport): string {
  const tops = r.units.filter((u) => !u.id.includes('/') || u.id.split('/').length === 2).filter((u) => u.files >= 2);
  const pick = (tops.length > 8 ? tops.filter((u) => u.id.split('/').length === 1) : tops).sort((a, b) => b.instability - a.instability || a.id.localeCompare(b.id)).slice(0, 8);
  const lines = [
    '# Code Atlas design rules. Layers are ordered from the top (depends on others)',
    '# to the bottom (depended on). A layer may use the layers listed after it.',
    '# Edit the order and paths to match your architecture; violations show as findings.',
    'layers:',
    ...pick.map((u) => `  - name: ${u.id.split('/').pop()}\n    paths: [${u.id}/**]   # I=${u.instability} A=${u.abstractness}`),
    '# allow:            # explicit rules instead of the order above',
    '#   - from: ui',
    '#     to: [domain, shared]',
    'thresholds:',
    ...Object.entries(r.config.thresholds).map(([k, v]) => `  ${k}: ${v}`),
    'ignore: []          # path globs left out, e.g. [scripts/**]',
    '',
  ];
  return lines.join('\n');
}

/** Plain-text design summary (CLI, agent tool, AI prompts); `scope` limits it to ids under a prefix. */
export function designMarkdown(r: DesignReport, scope?: string | null): string {
  const inScope = (id: string) => !scope || id === scope || id.startsWith(scope + '/') || id.startsWith(scope + '::');
  const L: string[] = [];
  L.push(`Architecture health: ${r.score}/100 (${r.grade}) — points lost: cycles ${r.breakdown.cycles}, layers ${r.breakdown.layers}, hotspots ${r.breakdown.hotspots}, smells ${r.breakdown.smells}.`);
  L.push(r.config.layers.length ? `Layers (top → bottom): ${r.config.layers.join(' → ')} (${r.config.source || 'design.yml'})` : 'No layers defined (codeatlas/design.yml).');
  for (const e of r.config.errors) L.push(`config problem: ${e}`);
  const cycles = r.cycles.filter((c) => c.nodes.some(inScope));
  L.push('', `Dependency cycles (${cycles.length})`);
  for (const c of cycles.slice(0, 20)) L.push(`  ${c.level}: ${c.nodes.join(' → ')}`);
  const vio = r.violations.filter((v) => inScope(v.from) || inScope(v.to));
  L.push('', `Layer violations (${vio.length})`);
  for (const v of vio.slice(0, 30)) L.push(`  ${v.fromLayer} → ${v.toLayer}: ${v.from}${v.line ? ':' + v.line : ''} → ${v.to}`);
  const units = r.units.filter((u) => inScope(u.id) && u.ca + u.ce > 0).sort((a, b) => b.distance - a.distance).slice(0, 20);
  L.push('', 'Coupling by folder (Ca in, Ce out, I instability, A abstractness, D distance)');
  for (const u of units) L.push(`  ${u.id}: Ca ${u.ca}, Ce ${u.ce}, I ${u.instability}, A ${u.abstractness}, D ${u.distance}${u.layer ? `, layer ${u.layer}` : ''}`);
  const hs = r.hotspots.filter((x) => inScope(x.id)).sort((a, b) => b.value / b.limit - a.value / a.limit).slice(0, 30);
  L.push('', `Hotspots (${hs.length} shown)`);
  for (const x of hs) L.push(`  ${x.metric} ${x.value}${x.metric !== 'fanIn' ? ` (limit ${x.limit})` : ''}: ${x.id}`);
  const pats = r.patterns.filter((p) => p.participants.some((x) => inScope(x.id)));
  L.push('', `Design patterns (${pats.length})`);
  for (const p of pats.slice(0, 30)) L.push(`  ${p.pattern} [${p.confidence}] ${p.id} — ${p.evidence}; ${p.participants.map((x) => `${x.role}: ${x.id}`).join(', ')}`);
  return L.join('\n') + '\n';
}
