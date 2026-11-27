/*
 * Lazy loading per folder. A stored index is split into
 *   outline   folders, packages and files, with the relations between files (symbol relations rolled up to
 *             their files, counted), the metadata and the list of chunks — enough to draw every folder and
 *             file level at once;
 *   chunks    the symbols of one top-level folder (or a sub-folder of a large one) and the relations that start
 *             there;
 *   extra     findings and the design report (see store.ts).
 * The window draws the outline, loads the chunk of the folder being looked at first, then the rest; a merged
 * index uses the real relations of loaded chunks and the rolled-up file relations of the others, so folder and
 * file levels stay right while chunks load. Pure: used by the store (main) and the window.
 */
import type { CodeAtlasIndex, IndexEdge, IndexNode } from './types.js';

/** Node kinds that belong to the outline. */
export const STRUCTURAL = new Set(['repository', 'package', 'dir', 'file']);
/** Above this many symbols, a top-level folder is split by its sub-folders. */
export const CHUNK_MAX_SYMBOLS = 6000;

/** One chunk: its key (a folder path; '' for files at the root) and its symbols and the relations that start there. */
export interface IndexChunk { key: string; nodes: IndexNode[]; edges: IndexEdge[] }
/** A chunk as the outline lists it. */
export interface ChunkRef { key: string; symbols: number; edges: number }

/** The file a node belongs to (its own id for files and folders). */
export const fileOf = (n: { id: string; path?: string }): string => n.path || n.id.split('::')[0];

/** Path segments of a file's folder, at most `depth`. */
function folderKey(file: string, depth: number): string {
  const parts = file.split('/');
  if (parts.length <= 1) return '';
  return parts.slice(0, Math.min(depth, parts.length - 1)).join('/');
}

/** The chunk keys of an index: top-level folders, large ones split one level deeper. */
export function planChunks(nodes: IndexNode[]): string[] {
  const top = new Map<string, number>();
  for (const n of nodes) if (!STRUCTURAL.has(n.kind)) { const k = folderKey(fileOf(n), 1); top.set(k, (top.get(k) || 0) + 1); }
  const keys: string[] = [];
  for (const [k, count] of top) {
    if (count <= CHUNK_MAX_SYMBOLS || !k) { keys.push(k); continue; }
    const sub = new Set<string>();
    for (const n of nodes) if (!STRUCTURAL.has(n.kind)) { const f = fileOf(n); if (folderKey(f, 1) === k) sub.add(folderKey(f, 2)); }
    keys.push(...sub);
  }
  return keys.sort((a, b) => b.length - a.length || a.localeCompare(b)); // longest first: the most specific match wins
}

/** The chunk a file belongs to (keys from planChunks). */
export function chunkOf(file: string, keys: string[]): string {
  for (const k of keys) if (k && (file === k || file.startsWith(k + '/'))) return k;
  return '';
}

/** Relations rolled up to their files (or folders), one per pair and relation, counted. */
export function fileEdges(index: CodeAtlasIndex): IndexEdge[] {
  const fileOfId = new Map(index.nodes.map((n) => [n.id, STRUCTURAL.has(n.kind) ? n.id : fileOf(n)]));
  const RANK: Record<string, number> = { typed: 3, unique: 2, ambiguous: 1 };
  const out = new Map<string, IndexEdge>();
  for (const e of index.edges) {
    const a = fileOfId.get(e.from) || fileOf({ id: e.from }), b = fileOfId.get(e.to) || fileOf({ id: e.to });
    if (a === b) continue;
    const key = `${a}\u0000${b}\u0000${e.relation}`;
    const cur = out.get(key);
    if (!cur) out.set(key, { from: a, to: b, relation: e.relation, confidence: e.confidence, count: e.count || 1, resolution: 'rollup' });
    else { cur.count = (cur.count || 1) + (e.count || 1); if ((RANK[e.confidence] || 0) > (RANK[cur.confidence] || 0)) cur.confidence = e.confidence; }
  }
  return [...out.values()];
}

/** Split an index (graph part: no findings / design) into its outline and chunks. */
export function splitOutline(core: CodeAtlasIndex): { outline: CodeAtlasIndex; chunks: IndexChunk[] } {
  const keys = planChunks(core.nodes);
  const byKey = new Map<string, IndexChunk>(keys.map((k) => [k, { key: k, nodes: [], edges: [] }]));
  const structural: IndexNode[] = [];
  const chunkOfId = new Map<string, string>();
  for (const n of core.nodes) {
    const k = chunkOf(fileOf(n), keys);
    chunkOfId.set(n.id, k);
    if (STRUCTURAL.has(n.kind)) structural.push(n); else byKey.get(k)!.nodes.push(n);
  }
  for (const e of core.edges) {
    const k = chunkOfId.get(e.from) ?? chunkOf(fileOf({ id: e.from }), keys);
    (byKey.get(k) || byKey.get('') || byKey.values().next().value!).edges.push(e);
  }
  const chunks = [...byKey.values()].filter((c) => c.nodes.length || c.edges.length);
  const refs: ChunkRef[] = chunks.map((c) => ({ key: c.key, symbols: c.nodes.length, edges: c.edges.length }));
  const outline: CodeAtlasIndex = { ...core, nodes: structural, edges: fileEdges(core), meta: { ...core.meta, outline: true, chunks: refs } };
  return { outline, chunks };
}

/**
 * The index to show from the outline and the chunks loaded so far: their symbols and real relations, plus the
 * rolled-up file relations that start in chunks not loaded yet. With every chunk loaded it equals the full graph.
 */
export function mergeChunks(outline: CodeAtlasIndex, loaded: Map<string, IndexChunk>): CodeAtlasIndex {
  const refs = (outline.meta.chunks || []) as ChunkRef[];
  const keys = refs.map((r) => r.key).sort((a, b) => b.length - a.length || a.localeCompare(b));
  const all = refs.every((r) => loaded.has(r.key));
  const nodes = outline.nodes.slice();
  const edges: IndexEdge[] = [];
  for (const c of loaded.values()) { for (const n of c.nodes) nodes.push(n); for (const e of c.edges) edges.push(e); }
  if (!all) for (const e of outline.edges) if (!loaded.has(chunkOf(e.from, keys))) edges.push(e);
  const meta = { ...outline.meta };
  if (all) { delete meta.outline; delete meta.chunks; }
  return { ...outline, nodes, edges, meta };
}
