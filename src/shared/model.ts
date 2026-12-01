/*
 * Code Atlas — in-memory graph model over a normalized index (codeatlas.index/v1).
 */
import type { CodeAtlasIndex, Confidence, IndexEdge, IndexMeta, IndexNode } from './types.js';

export const INDEX_FORMAT = 'codeatlas.index/v1' as const;

/** How a relation kind is shown: group, label and whether it is drawn. */
export interface RelationInfo { group: 'flow' | 'service' | 'type' | 'data' | 'meta' | 'structure' | 'test'; impact: boolean; desc: string }

/**
 * Relation catalogue. `group` drives the colour family in the UI; `impact`
 * marks relations followed (backwards) by impact analysis. Order = "strength"
 * for "strongest only" tie-breaks.
 */
export const RELATION_INFO: Record<string, RelationInfo> = Object.assign(Object.create(null) as Record<string, RelationInfo>, {
  http_calls:   { group: 'service',   impact: true,  desc: 'HTTP request to a route served by another service / package' },
  messages:     { group: 'service',   impact: true,  desc: 'Publishes to a queue / topic consumed by another service' },
  calls:        { group: 'flow',      impact: true,  desc: 'Function / method call' },
  renders:      { group: 'flow',      impact: true,  desc: 'UI component renders another component (JSX)' },
  instantiates: { group: 'flow',      impact: true,  desc: 'Creates an instance (new X / X(...) / X{...})' },
  injects:      { group: 'flow',      impact: true,  desc: 'Dependency injection (@Inject, Depends, inject(), useContext)' },
  throws:       { group: 'flow',      impact: true,  desc: 'Throws / raises an error type' },
  extends:      { group: 'type',      impact: true,  desc: 'Inherits from a class / interface' },
  implements:   { group: 'type',      impact: true,  desc: 'Implements an interface / trait / protocol' },
  overrides:    { group: 'type',      impact: true,  desc: 'Method overrides a method of a base type' },
  uses_type:    { group: 'type',      impact: true,  desc: 'Refers to a type (annotation, parameter, return, generic)' },
  reads:        { group: 'data',      impact: true,  desc: 'Reads a constant / variable / field' },
  writes:       { group: 'data',      impact: true,  desc: 'Assigns a variable / field' },
  uses:         { group: 'data',      impact: true,  desc: 'Other resolved reference' },
  decorated_by: { group: 'meta',      impact: true,  desc: 'Decorated / annotated by' },
  imports:      { group: 'structure', impact: true,  desc: 'File imports another file' },
  exports:      { group: 'structure', impact: true,  desc: 'File re-exports another file' },
  depends_on:   { group: 'structure', impact: true,  desc: 'Module / package depends on another module' },
  member:       { group: 'structure', impact: false, desc: 'Contains (class → method / field)' },
  tested_by:    { group: 'test',      impact: false, desc: 'Covered by a test (test references it)' },
} satisfies Record<string, RelationInfo>);
export const RELATIONS = Object.keys(RELATION_INFO);
export const IMPACT_RELATIONS = RELATIONS.filter((r) => RELATION_INFO[r].impact);
export const CONFIDENCES: Confidence[] = ['typed', 'unique', 'ambiguous'];

/** The level a node kind belongs to in the drill-down. */
export type KindLevel = 'folder' | 'module' | 'file' | 'type' | 'callable' | 'value';
/** Level, container flag and description of a node kind. */
export interface KindInfo { level: KindLevel; container: boolean; desc: string }

/** Kind catalogue, from the outermost scope to the innermost. */
export const KIND_INFO: Record<string, KindInfo> = Object.assign(Object.create(null) as Record<string, KindInfo>, {
  repository:  { level: 'folder',   container: true,  desc: 'Repository / service (indexed separately)' },
  package:     { level: 'folder',   container: true,  desc: 'Package / project (has its own manifest)' },
  dir:         { level: 'folder',   container: true,  desc: 'Folder' },
  module:      { level: 'module',   container: true,  desc: 'Module' },
  namespace:   { level: 'module',   container: true,  desc: 'Namespace' },
  file:        { level: 'file',     container: true,  desc: 'Source file' },
  class:       { level: 'type',     container: true,  desc: 'Class' },
  struct:      { level: 'type',     container: true,  desc: 'Struct' },
  interface:   { level: 'type',     container: true,  desc: 'Interface' },
  trait:       { level: 'type',     container: true,  desc: 'Trait' },
  protocol:    { level: 'type',     container: true,  desc: 'Protocol' },
  enum:        { level: 'type',     container: true,  desc: 'Enum' },
  record:      { level: 'type',     container: true,  desc: 'Record / data class' },
  object:      { level: 'type',     container: true,  desc: 'Object / singleton' },
  impl:        { level: 'type',     container: true,  desc: 'impl / extension block' },
  extension:   { level: 'type',     container: true,  desc: 'Extension' },
  type:        { level: 'type',     container: false, desc: 'Type alias' },
  union:       { level: 'type',     container: false, desc: 'Union' },
  table:       { level: 'type',     container: true,  desc: 'Database table' },
  function:    { level: 'callable', container: false, desc: 'Function' },
  method:      { level: 'callable', container: false, desc: 'Method' },
  ['constructor']: { level: 'callable' as KindLevel, container: false, desc: 'Constructor / initializer' },
  accessor:    { level: 'callable', container: false, desc: 'Getter / setter' },
  component:   { level: 'callable', container: false, desc: 'UI component' },
  hook:        { level: 'callable', container: false, desc: 'React-style hook (useX)' },
  test:        { level: 'callable', container: false, desc: 'Test case' },
  macro:       { level: 'callable', container: false, desc: 'Macro' },
  field:       { level: 'value',    container: false, desc: 'Field / property' },
  enum_member: { level: 'value',    container: false, desc: 'Enum member' },
  constant:    { level: 'value',    container: false, desc: 'Constant' },
  variable:    { level: 'value',    container: false, desc: 'Variable' },
  column:      { level: 'value',    container: false, desc: 'Table column' },
} satisfies Record<string, KindInfo>);
export const KINDS = Object.keys(KIND_INFO);
export const CONTAINER_KINDS = new Set(KINDS.filter((k) => KIND_INFO[k].container));

/** Raw symbol_edges.confidence (int) → its name. */
export const RESOLUTION_NAMES = ['local', 'scoped', 'import', 'unique', 'ambiguous'];

export const CONF_RANK: Record<Confidence, number> = { typed: 3, unique: 2, ambiguous: 1 };

/** Raw resolution tier → Code Atlas confidence bucket. */
export function confidenceOf(resolution: string): Confidence {
  if (resolution === 'unique') return 'unique';
  if (resolution === 'ambiguous') return 'ambiguous';
  return 'typed';
}

/** Heuristic: is this path a test file / test directory? */
export function isTestPath(p: string | undefined | null): boolean {
  if (!p) return false;
  return /(^|\/)(__tests__|__mocks__|tests?|specs?|testing|testdata|e2e)(\/|$)/i.test(p) ||
    /\.(test|spec|e2e)\.[^./]+$/i.test(p) ||
    /_(test|spec)\.[^./]+$/i.test(p) ||
    /(^|\/)test_[^/]+\.py$/i.test(p) ||
    /(^|\/)conftest\.py$/i.test(p) ||
    /[A-Za-z0-9](Test|Tests|Spec|IT)\.(java|kt|kts|scala|groovy|cs|swift|dart|php)$/.test(p) ||
    /\.t$/.test(p);
}

/** The file part of a node id. */
export function fileOfId(id: string): string {
  const i = id.indexOf('::');
  return i < 0 ? id : id.slice(0, i);
}

/** Counts of a model. */
export interface ModelStats {
  kinds: Record<string, number>;
  relations: Record<string, number>;
  confidences: Record<string, number>;
}

/** The in-memory graph model: nodes, edges and lookups. */
export interface Model {
  index: CodeAtlasIndex;
  meta: IndexMeta;
  nodes: Map<string, IndexNode>;
  edges: IndexEdge[];
  out: Map<string, IndexEdge[]>;
  in: Map<string, IndexEdge[]>;
  children: Map<string, string[]>;
  get(id: string): IndexNode | undefined;
  depth(id: string): number;
  ancestors(id: string): string[];
  ancestorUnder(id: string, container: string | null): string | null;
  childrenOf(id: string | null | undefined): string[];
  descendants(id: string): string[];
  hasChildren(id: string): boolean;
  stats(): ModelStats;
  search(query: string, limit?: number): IndexNode[];
}

/** Build lookup structures over an index. */
export function createModel(index: CodeAtlasIndex): Model {
  const nodes = new Map<string, IndexNode>();
  const children = new Map<string, string[]>(); // '' = root
  const out = new Map<string, IndexEdge[]>();
  const inc = new Map<string, IndexEdge[]>();
  for (const n of index.nodes || []) nodes.set(n.id, n);
  for (const n of nodes.values()) {
    const key = n.parent && nodes.has(n.parent) ? n.parent : '';
    let list = children.get(key);
    if (!list) children.set(key, (list = []));
    list.push(n.id);
  }
  const rank = (n: IndexNode) => (['repository', 'package', 'dir'].includes(n.kind) ? 0 : n.kind === 'file' ? 1 : 2);
  const order = (a: string, b: string) => {
    const A = nodes.get(a)!, B = nodes.get(b)!;
    const ka = rank(A), kb = rank(B);
    if (ka !== kb) return ka - kb;
    if (ka === 2 && (A.line || 0) !== (B.line || 0)) return (A.line || 0) - (B.line || 0);
    return A.name.localeCompare(B.name);
  };
  for (const list of children.values()) list.sort(order);

  const edges = (index.edges || []).filter((e) => nodes.has(e.from) && nodes.has(e.to));
  for (const e of edges) {
    if (!out.has(e.from)) out.set(e.from, []);
    if (!inc.has(e.to)) inc.set(e.to, []);
    out.get(e.from)!.push(e);
    inc.get(e.to)!.push(e);
  }

  const depthCache = new Map<string, number>();
  /** Depth of a node in the tree. */
  function depth(id: string): number {
    const cached = depthCache.get(id);
    if (cached !== undefined) return cached;
    const n = nodes.get(id);
    const d = !n || !n.parent || !nodes.has(n.parent) ? 0 : depth(n.parent) + 1;
    depthCache.set(id, d);
    return d;
  }

  /** Ancestors of a node, nearest first. */
  function ancestors(id: string): string[] {
    const res: string[] = [];
    let n = nodes.get(id);
    while (n && n.parent && nodes.has(n.parent)) {
      res.unshift(n.parent);
      n = nodes.get(n.parent);
    }
    return res;
  }

  /** The ancestor of a node directly under a container. */
  function ancestorUnder(id: string, container: string | null): string | null {
    const key = container || '';
    let cur = id;
    let n = nodes.get(cur);
    while (n) {
      const p = n.parent && nodes.has(n.parent) ? n.parent : '';
      if (p === key) return cur;
      if (!p) return null;
      cur = p;
      n = nodes.get(cur);
    }
    return null;
  }

  const childrenOf = (id: string | null | undefined) => children.get(id || '') || [];

  /** All descendants of a node. */
  function descendants(id: string): string[] {
    const res: string[] = [];
    const stack = [...childrenOf(id)];
    while (stack.length) {
      const c = stack.pop()!;
      res.push(c);
      for (const g of childrenOf(c)) stack.push(g);
    }
    return res;
  }

  /** Counts nodes, edges and kinds of the model. */
  function stats(): ModelStats {
    const kinds: Record<string, number> = Object.create(null);
    const relations: Record<string, number> = Object.create(null);
    const confidences: Record<string, number> = Object.create(null);
    for (const n of nodes.values()) kinds[n.kind] = (kinds[n.kind] || 0) + 1;
    for (const e of edges) {
      relations[e.relation] = (relations[e.relation] || 0) + 1;
      confidences[e.confidence] = (confidences[e.confidence] || 0) + 1;
    }
    return { kinds, relations, confidences };
  }

  /** Ranked search over names, ids, signatures, routes and docstrings. */
  function search(query: string, limit?: number): IndexNode[] {
    const q = (query || '').trim().toLowerCase();
    if (!q) return [];
    const words = q.split(/\s+/).filter(Boolean);
    const res: { id: string; score: number }[] = [];
    for (const n of nodes.values()) {
      const name = (n.name || '').toLowerCase();
      const id = n.id.toLowerCase();
      const doc = n.doc && n.doc.text ? n.doc.text.toLowerCase() : '';
      const sig = (n.signature || '').toLowerCase();
      const routes = n.routes ? n.routes.map((r) => `${r.method || ''} ${r.path}`).join(' ').toLowerCase() : '';
      let score = 0;
      if (name === q) score = 100;
      else if (name.startsWith(q)) score = 80;
      else if (name.includes(q)) score = 60;
      else if (id.includes(q)) score = 40;
      else if (routes.includes(q)) score = 45;
      else if (words.length && words.every((w) => name.includes(w) || id.includes(w) || doc.includes(w) || sig.includes(w) || routes.includes(w))) score = 25;
      else if (doc.includes(q) || sig.includes(q)) score = 20;
      if (!score) continue;
      if (n.kind === 'dir' || n.kind === 'file') score -= 5;
      if (n.test) score -= 10;
      res.push({ id: n.id, score });
    }
    res.sort((a, b) => b.score - a.score || a.id.length - b.id.length);
    return res.slice(0, limit || 20).map((r) => nodes.get(r.id)!);
  }

  return {
    index, meta: index.meta || {}, nodes, edges, out, in: inc, children,
    get: (id) => nodes.get(id),
    depth, ancestors, ancestorUnder, childrenOf, descendants,
    hasChildren: (id) => childrenOf(id).length > 0,
    stats, search,
  };
}
