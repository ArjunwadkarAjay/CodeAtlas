/*
 * Code Atlas — impact analysis (blast radius).
 *
 * Reverse breadth-first search over incoming dependency edges: everything
 * that calls / uses / extends / instantiates / imports a changed symbol,
 * transitively, up to `depth` hops. Collects impacted files and the tests
 * that cover any impacted symbol.
 */
import type { Confidence } from './types.js';
import type { Model } from './model.js';

export const DEFAULT_RELATIONS = ['http_calls', 'messages', 'calls', 'renders', 'instantiates', 'injects', 'extends', 'implements', 'overrides',
  'uses_type', 'reads', 'writes', 'throws', 'decorated_by', 'uses', 'imports', 'exports', 'depends_on'];

/** Options for an impact analysis: depth and which relations to follow. */
export interface ImpactOptions {
  depth?: number;
  includeAmbiguous?: boolean;
  relations?: string[];
  includeMembers?: boolean;
}

/** A node reached by an impact analysis with its depth and path. */
export interface Reached {
  id: string;
  depth: number;
  via: string | null;
  relation: string | null;
  confidence: Confidence;
}

/** A file affected by a change. */
export interface ImpactFile { path: string; depth: number; symbols: number; test: boolean }
/** A test file affected by a change, with the tests it holds. */
export interface ImpactTestFile { path: string; tests: string[]; depth: number }

/** Result of an impact analysis: reached nodes, files and tests to run. */
export interface ImpactResult {
  seeds: string[];
  seedRoots?: string[];
  /** what started it: 'proposal:<id>' or 'node:<id>' (cleared when that goes away) */
  source?: string;
  depth: number;
  impacted: Reached[];
  levels: { depth: number; nodes: Reached[] }[];
  files: ImpactFile[];
  tests: ImpactTestFile[];
  testSymbols: { id: string; depth: number; covers: string[] }[];
  ambiguousHops: number;
  risk: { score: number; level: 'low' | 'medium' | 'high' };
  heat: Map<string, number>;
}

/** Follow dependents of the seed nodes to the given depth and collect affected files and tests. */
export function compute(model: Model, seedIds: string[], opts?: ImpactOptions): ImpactResult {
  const o = opts || {};
  const maxDepth = o.depth == null ? 3 : o.depth;
  const rels = new Set(o.relations || DEFAULT_RELATIONS);
  const includeAmbiguous = o.includeAmbiguous !== false;
  const includeMembers = o.includeMembers !== false;

  // Seeds: the node plus (for containers) everything inside it.
  const seeds = new Set<string>();
  for (const id of seedIds) {
    if (!model.get(id)) continue;
    seeds.add(id);
    if (includeMembers) for (const d of model.descendants(id)) seeds.add(d);
  }

  const reached = new Map<string, Reached>();
  let frontier = [...seeds];
  for (const s of seeds) reached.set(s, { id: s, depth: 0, via: null, relation: null, confidence: 'typed' });
  let ambiguousHops = 0;

  for (let d = 1; d <= maxDepth && frontier.length; d++) {
    const next: string[] = [];
    for (const id of frontier) {
      for (const e of model.in.get(id) || []) {
        if (!rels.has(e.relation) || e.status === 'removed') continue;
        if (e.confidence === 'ambiguous' && !includeAmbiguous) continue;
        if (reached.has(e.from)) continue;
        if (e.confidence === 'ambiguous') ambiguousHops++;
        reached.set(e.from, { id: e.from, depth: d, via: id, relation: e.relation, confidence: e.confidence });
        next.push(e.from);
      }
    }
    frontier = next;
  }

  // Tests: tested_by edges from any reached node, and test nodes reached directly.
  const testSyms = new Map<string, { id: string; covers: Set<string>; depth: number }>();
  const consider = (testId: string, coveredId: string, depth: number) => {
    if (!model.get(testId)) return;
    let ts = testSyms.get(testId);
    if (!ts) testSyms.set(testId, (ts = { id: testId, covers: new Set(), depth }));
    ts.covers.add(coveredId);
    ts.depth = Math.min(ts.depth, depth);
  };
  for (const r of reached.values()) {
    const n = model.get(r.id);
    if (n && n.test) consider(r.id, r.via || r.id, r.depth);
    for (const e of model.out.get(r.id) || []) if (e.relation === 'tested_by') consider(e.to, r.id, r.depth);
    // file-level coverage of the file containing the reached symbol
    if (n && n.kind !== 'file' && n.kind !== 'dir' && n.path && model.get(n.path)) {
      for (const e of model.out.get(n.path) || []) if (e.relation === 'tested_by') consider(e.to, n.path, r.depth + 0.5);
    }
  }

  const testFiles = new Map<string, ImpactTestFile>();
  for (const t of testSyms.values()) {
    const n = model.get(t.id)!;
    const file = n.kind === 'file' ? n.id : n.path;
    if (!file) continue;
    let tf = testFiles.get(file);
    if (!tf) testFiles.set(file, (tf = { path: file, tests: [], depth: t.depth }));
    if (n.kind !== 'file') tf.tests.push(n.name);
    tf.depth = Math.min(tf.depth, t.depth);
  }

  const impacted = [...reached.values()].filter((r) => r.depth > 0);
  const byDepth: Reached[][] = [];
  for (const r of impacted) (byDepth[r.depth] = byDepth[r.depth] || []).push(r);

  const files = new Map<string, ImpactFile>();
  for (const r of reached.values()) {
    const n = model.get(r.id);
    if (!n || n.kind === 'dir') continue;
    const p = n.kind === 'file' ? n.id : n.path;
    if (!p) continue;
    let f = files.get(p);
    if (!f) files.set(p, (f = { path: p, depth: r.depth, symbols: 0, test: !!(model.get(p) || ({} as { test?: boolean })).test }));
    f.depth = Math.min(f.depth, r.depth);
    f.symbols++;
  }

  // Risk: fan-in weighted by proximity, plus breadth across files.
  const prodImpacted = impacted.filter((r) => !(model.get(r.id) || ({} as { test?: boolean })).test);
  const prodFiles = [...files.values()].filter((f) => !f.test && f.depth > 0);
  let score = 0;
  for (const r of prodImpacted) score += 1 / r.depth;
  score += prodFiles.length * 0.5;
  const level = score >= 12 ? 'high' : score >= 4 ? 'medium' : 'low';

  return {
    seeds: [...seeds],
    depth: maxDepth,
    impacted,
    levels: byDepth.map((list, d) => ({ depth: d, nodes: list || [] })).filter((l) => l.depth > 0),
    files: [...files.values()].sort((a, b) => a.depth - b.depth || a.path.localeCompare(b.path)),
    tests: [...testFiles.values()].sort((a, b) => a.depth - b.depth || a.path.localeCompare(b.path)),
    testSymbols: [...testSyms.values()].map((t) => ({ id: t.id, depth: t.depth, covers: [...t.covers] })),
    ambiguousHops,
    risk: { score: Math.round(score * 10) / 10, level },
    heat: new Map([...reached.values()].map((r) => [r.id, r.depth])),
  };
}

