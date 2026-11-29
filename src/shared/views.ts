/*
 * Code Atlas — layout math for the views of the file graph (Graph, Canvas, Wheel, Districts).
 *
 * Pure functions, so they can be unit-tested: the file-level dependency graph,
 * dependency-depth columns (Canvas), a ring grouped by folder (Wheel) and a
 * squarified treemap (Districts). The views follow the ideas of Flare
 * (https://github.com/AlgoNoRhythm/Flare, MIT licence), re-implemented here.
 */
import type { Model } from './model.js';
import type { IndexNode } from './types.js';

/** A point. */
export interface Pt { x: number; y: number }

/** The id of the point nearest to `p` (null when there are none). */
export function nearestTo(points: (Pt & { id: string })[], p: Pt): string | null {
  let best: string | null = null, d = Infinity;
  for (const q of points) { const e = (q.x - p.x) ** 2 + (q.y - p.y) ** 2; if (e < d) { d = e; best = q.id; } }
  return best;
}

/** How far to move everything so a box that moved from `before` to `after` is back at `before`. */
export function anchorShift(before: Pt, after: Pt): Pt { return { x: before.x - after.x, y: before.y - after.y }; }

// ------------------------------------------------------------ the file graph

/** The relations that make one file depend on another. */
export const FILE_DEP_RELATIONS = new Set(['imports', 'calls', 'extends', 'implements', 'instantiates', 'uses_type', 'renders', 'injects', 'overrides', 'decorated_by', 'exports', 'depends_on']);

/** One file of a view. `dir` is its folder path ('' at the root). */
export interface ViewFile { id: string; name: string; path: string; dir: string; loc: number; language?: string }
/** A dependency between two files with the number of underlying edges. */
export interface ViewLink { from: string; to: string; count: number }
/** The files and dependencies a view draws. */
export interface FileGraph { files: ViewFile[]; links: ViewLink[] }

/** The file that holds a node (the node itself for a file). */
function fileOf(model: Model, id: string): string | null {
  for (let cur: string | null | undefined = id; cur; cur = model.get(cur)?.parent) { const n = model.get(cur); if (n && n.kind === 'file') return n.id; }
  return null;
}

/**
 * The file-level dependency graph under a container ('' = the whole repository): files (tests hidden unless asked)
 * and one link per pair of files with a typed or unique dependency between them. Name-only (ambiguous) edges are left out.
 */
export function fileGraph(model: Model, container: string, opts: { showTests?: boolean; hiddenKinds?: Set<string>; loc?: (file: string) => number } = {}): FileGraph {
  const files: ViewFile[] = [];
  const set = new Set<string>();
  const under = container ? [container, ...model.descendants(container)] : [...model.nodes.keys()];
  for (const id of under) {
    const n = model.get(id);
    if (!n || n.kind !== 'file' || (!opts.showTests && n.test) || (opts.hiddenKinds && opts.hiddenKinds.has('file'))) continue;
    const p = n.path || n.id;
    files.push({ id: n.id, name: n.name || p.split('/').pop()!, path: p, dir: p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '', loc: Math.max(1, (opts.loc && opts.loc(n.id)) || locOf(n)), language: n.language });
    set.add(n.id);
  }
  files.sort((a, b) => a.path.localeCompare(b.path));
  const memo = new Map<string, string | null>();
  /** The file of a node (memoized). */
  const fo = (id: string) => { let r = memo.get(id); if (r === undefined) { r = fileOf(model, id); memo.set(id, r); } return r; };
  const pairs = new Map<string, ViewLink>();
  for (const e of model.edges) {
    if (!FILE_DEP_RELATIONS.has(e.relation) || e.confidence === 'ambiguous') continue;
    const a = fo(e.from), b = a && fo(e.to);
    if (!a || !b || a === b || !set.has(a) || !set.has(b)) continue;
    const k = a + '\u0000' + b;
    const l = pairs.get(k);
    if (l) l.count += e.count || 1; else pairs.set(k, { from: a, to: b, count: e.count || 1 });
  }
  return { files, links: [...pairs.values()] };
}

/** Kinds that are not drawn as their own unit inside a file (they belong to the symbol around them). */
const NOT_UNITS = new Set(['import', 'export', 'field', 'parameter', 'variable', 'property', 'accessor', 'member']);
/** The group a symbol is shown in (Wheel arcs, Districts blocks): what kind of thing it is. */
const kindGroup = (k: string) => (/^(class|struct|interface|trait|protocol|record|object|enum|union|type)$/.test(k) ? 'types' : /^(function|method|constructor|component|test)$/.test(k) ? 'functions' : 'values');

/**
 * Inside a file (or a class): the same graph one level down — its symbols as units and the calls, type uses and
 * other dependencies between them (rolled up to these units). So the views go level by level below files too.
 */
export function symbolGraph(model: Model, container: string): FileGraph {
  const units: ViewFile[] = [];
  const set = new Set<string>();
  for (const id of model.childrenOf(container)) {
    const n = model.get(id);
    if (!n || NOT_UNITS.has(n.kind)) continue;
    const loc = n.metrics ? n.metrics.loc : n.line && n.endLine ? n.endLine - n.line + 1 : 1;
    units.push({ id: n.id, name: n.name || id, path: `${n.path || ''}${n.line ? ':' + n.line : ''}`, dir: kindGroup(n.kind), loc: Math.max(1, loc), language: n.language });
    set.add(n.id);
  }
  /** The unit a node belongs to (itself, or the unit around it), or null. */
  const unitOf = (id: string): string | null => { for (let x: string | null | undefined = id; x && x !== container; x = model.get(x)?.parent) if (set.has(x)) return x; return null; };
  const pairs = new Map<string, ViewLink>();
  for (const e of model.edges) {
    if (e.relation === 'member' || e.relation === 'tested_by' || e.confidence === 'ambiguous') continue;
    const a = unitOf(e.from), b = a && unitOf(e.to);
    if (!a || !b || a === b) continue;
    const k = a + '\u0000' + b;
    const l = pairs.get(k);
    if (l) l.count += e.count || 1; else pairs.set(k, { from: a, to: b, count: e.count || 1 });
  }
  units.sort((a, b) => a.dir.localeCompare(b.dir) || a.name.localeCompare(b.name));
  return { files: units, links: [...pairs.values()] };
}

/** Lines of a file node (its line span, or 1). */
function locOf(n: IndexNode): number { return n.endLine && n.line ? n.endLine - n.line + 1 : n.endLine || 1; }

// ------------------------------------------------------------ Canvas: dependency-depth columns

/**
 * Columns by dependency depth: a file's column is the length of the longest chain of dependencies below it, so files
 * that depend on nothing (in the view) are in column 0 and each file sits right of everything it depends on. Files in
 * a cycle share a column (strongly connected components are collapsed first).
 */
export function depthColumns(g: FileGraph): Map<string, number> {
  const ids = g.files.map((f) => f.id);
  const out = new Map<string, string[]>(ids.map((id) => [id, []]));
  for (const l of g.links) out.get(l.from)?.push(l.to);
  const comp = scc(ids, out);
  // the component graph is acyclic: depth = 1 + the deepest dependency's depth
  const cdeps = new Map<number, Set<number>>();
  for (const [a, tos] of out) for (const b of tos) { const ca = comp.get(a)!, cb = comp.get(b)!; if (ca !== cb) { let s = cdeps.get(ca); if (!s) cdeps.set(ca, (s = new Set())); s.add(cb); } }
  const depth = new Map<number, number>();
  /** The depth of a component: 1 + the deepest component it depends on. */
  const visit = (c: number): number => {
    const d = depth.get(c);
    if (d !== undefined) return d;
    depth.set(c, 0); // guard (acyclic, but be safe)
    let m = 0;
    for (const x of cdeps.get(c) || []) m = Math.max(m, visit(x) + 1);
    depth.set(c, m);
    return m;
  };
  const res = new Map<string, number>();
  for (const id of ids) res.set(id, visit(comp.get(id)!));
  return res;
}

/** Strongly connected components (Tarjan, iterative): node → component number. */
export function scc(ids: string[], out: Map<string, string[]>): Map<string, number> {
  const index = new Map<string, number>(), low = new Map<string, number>(), on = new Set<string>(), stack: string[] = [];
  const comp = new Map<string, number>();
  let i = 0, c = 0;
  for (const root of ids) {
    if (index.has(root)) continue;
    const work: { v: string; k: number }[] = [{ v: root, k: 0 }];
    index.set(root, i); low.set(root, i); i++; stack.push(root); on.add(root);
    while (work.length) {
      const top = work[work.length - 1];
      const tos = out.get(top.v) || [];
      if (top.k < tos.length) {
        const w = tos[top.k++];
        if (!index.has(w)) { index.set(w, i); low.set(w, i); i++; stack.push(w); on.add(w); work.push({ v: w, k: 0 }); }
        else if (on.has(w)) low.set(top.v, Math.min(low.get(top.v)!, index.get(w)!));
      } else {
        work.pop();
        if (work.length) { const p = work[work.length - 1].v; low.set(p, Math.min(low.get(p)!, low.get(top.v)!)); }
        if (low.get(top.v) === index.get(top.v)) {
          let w: string;
          do { w = stack.pop()!; on.delete(w); comp.set(w, c); } while (w !== top.v);
          c++;
        }
      }
    }
  }
  return comp;
}

/**
 * Canvas placement: a card per file, in columns by dependency depth, sorted by folder and name within a column.
 * A column taller than `maxRows` cards wraps into several side by side (so a wide level stays readable).
 */
export function canvasLayout(g: FileGraph, card = { w: 180, h: 34, gapX: 90, gapY: 10 }, maxRows = Math.max(12, Math.ceil(Math.sqrt(g.files.length) * 1.3))): Map<string, Pt & { col: number }> {
  const cols = depthColumns(g);
  const by = new Map<number, ViewFile[]>();
  for (const f of g.files) { const c = cols.get(f.id) || 0; let l = by.get(c); if (!l) by.set(c, (l = [])); l.push(f); }
  const res = new Map<string, Pt & { col: number }>();
  let x = 0;
  for (const c of [...by.keys()].sort((a, b) => a - b)) {
    const list = by.get(c)!.sort((a, b) => a.dir.localeCompare(b.dir) || a.name.localeCompare(b.name));
    const rows = Math.min(maxRows, list.length);
    list.forEach((f, i) => res.set(f.id, { x: x + Math.floor(i / rows) * (card.w + 14), y: (i % rows) * (card.h + card.gapY), col: c }));
    x += Math.ceil(list.length / rows) * (card.w + 14) - 14 + card.gapX;
  }
  return res;
}

/** The shortest dependency path between two files (either direction), as file ids, or null. */
export function shortestPath(g: FileGraph, from: string, to: string): string[] | null {
  const adj = new Map<string, string[]>();
  for (const l of g.links) { (adj.get(l.from) || adj.set(l.from, []).get(l.from)!).push(l.to); }
  /** BFS over the links in their direction. */
  const bfs = (a: string, b: string): string[] | null => {
    const prev = new Map<string, string>([[a, '']]);
    const q = [a];
    while (q.length) {
      const v = q.shift()!;
      if (v === b) { const p = [b]; for (let x = prev.get(b)!; x; x = prev.get(x)!) p.unshift(x); return p; }
      for (const w of adj.get(v) || []) if (!prev.has(w)) { prev.set(w, v); q.push(w); }
    }
    return null;
  };
  if (from === to) return [from];
  return bfs(from, to) || bfs(to, from);
}

// ------------------------------------------------------------ Wheel: a ring grouped by folder

/** A file's place on the wheel: its angle (radians, 0 = top, clockwise). Folders are arcs with a gap between them. */
export interface WheelLayout { angle: Map<string, number>; groups: { dir: string; start: number; end: number }[] }

/** Files on one ring, grouped by folder (folders in path order, a gap between folders). */
export function wheelLayout(g: FileGraph, gapShare = 0.15): WheelLayout {
  const byDir = new Map<string, ViewFile[]>();
  for (const f of g.files) { let l = byDir.get(f.dir); if (!l) byDir.set(f.dir, (l = [])); l.push(f); }
  const dirs = [...byDir.keys()].sort();
  const n = g.files.length;
  const angle = new Map<string, number>();
  const groups: WheelLayout['groups'] = [];
  if (!n) return { angle, groups };
  const gaps = dirs.length > 1 ? dirs.length : 0;
  const gap = gaps ? (2 * Math.PI * gapShare) / gaps : 0;
  const step = (2 * Math.PI - gap * gaps) / n;
  let a = gap / 2;
  for (const d of dirs) {
    const list = byDir.get(d)!.sort((x, y) => x.name.localeCompare(y.name));
    const start = a;
    for (const f of list) { angle.set(f.id, a + step / 2); a += step; }
    groups.push({ dir: d, start, end: a });
    a += gap;
  }
  return { angle, groups };
}

/** A point on a circle of radius r around (cx, cy) at an angle (0 = top, clockwise). */
export function polar(cx: number, cy: number, r: number, a: number): Pt { return { x: cx + r * Math.sin(a), y: cy - r * Math.cos(a) }; }

// ------------------------------------------------------------ Districts: a squarified treemap

/** A rectangle. */
export interface Rect { x: number; y: number; w: number; h: number }
/** A tile of the treemap: a file or a folder (folders hold their tiles). */
export interface Tile extends Rect { id: string; label: string; value: number; dir: boolean; depth: number; children?: Tile[] }

/** A tree of folders and files with values (LOC). */
export interface TreeItem { id: string; label: string; value: number; children?: TreeItem[] }

/** The folder tree of a file graph: one item per folder, files as leaves, value = LOC. `base` is the folder the view is in. */
export function folderTree(g: FileGraph, base = ''): TreeItem {
  const root: TreeItem = { id: 'dir:' + base, label: base.split('/').pop() || '/', value: 0, children: [] };
  const dirs = new Map<string, TreeItem>([[base, root]]);
  /** The item of a folder (created with its parents). */
  const dirItem = (d: string): TreeItem => {
    const have = dirs.get(d);
    if (have) return have;
    const parent = d.includes('/') && d.lastIndexOf('/') >= base.length ? d.slice(0, d.lastIndexOf('/')) : base;
    const it: TreeItem = { id: 'dir:' + d, label: d.slice(parent ? parent.length + 1 : 0) || d, value: 0, children: [] };
    dirs.set(d, it);
    dirItem(parent === d ? base : parent).children!.push(it);
    return it;
  };
  for (const f of g.files) {
    const d = base && !(f.dir + '/').startsWith(base + '/') ? base : f.dir;
    dirItem(d).children!.push({ id: f.id, label: f.name, value: f.loc });
  }
  /** Sum the values up the tree. */
  const sum = (t: TreeItem): number => { if (t.children) t.value = t.children.reduce((s, c) => s + sum(c), 0); return t.value; };
  sum(root);
  return root;
}

/** The worst aspect ratio of a row of areas laid along a side of length `side`. */
function worst(row: number[], side: number): number {
  const s = row.reduce((a, b) => a + b, 0);
  if (!s || !side) return Infinity;
  const mx = Math.max(...row), mn = Math.min(...row);
  return Math.max((side * side * mx) / (s * s), (s * s) / (side * side * mn));
}

/** Squarified treemap (Bruls, Huizing & van Wijk 2000) of values in a rectangle: one rectangle per value, in order of size. */
export function squarify(values: number[], r: Rect): Rect[] {
  const order = values.map((v, i) => ({ v: Math.max(0, v), i })).sort((a, b) => b.v - a.v);
  const total = order.reduce((s, o) => s + o.v, 0);
  const out: Rect[] = values.map(() => ({ x: r.x, y: r.y, w: 0, h: 0 }));
  if (!total || r.w <= 0 || r.h <= 0) return out;
  const scale = (r.w * r.h) / total;
  const areas = order.map((o) => o.v * scale);
  let { x, y, w, h } = r;
  let i = 0;
  while (i < areas.length) {
    const side = Math.min(w, h);
    const row: number[] = [areas[i]];
    let j = i + 1;
    while (j < areas.length && worst([...row, areas[j]], side) <= worst(row, side)) row.push(areas[j++]);
    const s = row.reduce((a, b) => a + b, 0);
    if (w >= h) { // a column on the left
      const cw = h ? s / h : 0;
      let yy = y;
      row.forEach((a, k) => { const hh = cw ? a / cw : 0; out[order[i + k].i] = { x, y: yy, w: cw, h: hh }; yy += hh; });
      x += cw; w -= cw;
    } else { // a row on top
      const rh = w ? s / w : 0;
      let xx = x;
      row.forEach((a, k) => { const ww = rh ? a / rh : 0; out[order[i + k].i] = { x: xx, y, w: ww, h: rh }; xx += ww; });
      y += rh; h -= rh;
    }
    i = j;
  }
  return out;
}

/** Lay a folder tree out as nested tiles: folders get a header of `header` px and a padding of `pad` px. */
export function treemap(t: TreeItem, r: Rect, opts = { header: 16, pad: 3 }, depth = 0): Tile {
  const tile: Tile = { ...r, id: t.id, label: t.label, value: t.value, dir: !!t.children, depth };
  if (!t.children || !t.children.length) return tile;
  const inner: Rect = depth === 0 ? { ...r } : { x: r.x + opts.pad, y: r.y + opts.header, w: r.w - 2 * opts.pad, h: r.h - opts.header - opts.pad };
  if (inner.w < 4 || inner.h < 4) return tile;
  const kids = t.children.filter((c) => c.value > 0);
  const rects = squarify(kids.map((c) => c.value), inner);
  tile.children = kids.map((c, i) => treemap(c, rects[i], opts, depth + 1));
  return tile;
}
