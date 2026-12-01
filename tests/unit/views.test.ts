import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createModel } from '../../src/shared/model.js';
import { anchorShift, canvasLayout, depthColumns, fileGraph, folderTree, nearestTo, shortestPath, squarify, treemap, wheelLayout, type FileGraph } from '../../src/shared/views.js';
import type { CodeAtlasIndex, IndexNode } from '../../src/shared/types.js';

/** A node of a test index. */
const N = (id: string, kind: string, parent: string | null, extra: Partial<IndexNode> = {}): IndexNode => ({ id, kind, name: id.split(/::|\//).pop()!, parent, path: id.split('::')[0], ...extra });
/** Files of a test file graph from their paths. */
const files = (ids: string[]) => ids.map((id) => ({ id, name: id.split('/').pop()!, path: id, dir: id.includes('/') ? id.slice(0, id.lastIndexOf('/')) : '', loc: 10 }));

test('anchor: the toggled box goes back where it was; nearest point to the middle', () => {
  assert.deepEqual(anchorShift({ x: 10, y: 20 }, { x: 4, y: 30 }), { x: 6, y: -10 });
  assert.equal(nearestTo([{ id: 'a', x: 0, y: 0 }, { id: 'b', x: 9, y: 9 }], { x: 8, y: 7 }), 'b');
  assert.equal(nearestTo([], { x: 0, y: 0 }), null);
});

test('fileGraph: files under a container and typed dependencies between them (name-only edges left out)', () => {
  const index: CodeAtlasIndex = {
    format: 'codeatlas.index/v1', meta: {},
    nodes: [N('a', 'dir', null), N('a/x.ts', 'file', 'a', { fileMetrics: { loc: 40, comments: 0, functions: 1, cc: 1, maxCc: 1 } }), N('a/x.ts::f', 'function', 'a/x.ts'),
      N('a/y.ts', 'file', 'a'), N('a/y.ts::g', 'function', 'a/y.ts'), N('b', 'dir', null), N('b/z.ts', 'file', 'b'), N('b/z.test.ts', 'file', 'b', { test: true })],
    edges: [
      { from: 'a/x.ts::f', to: 'a/y.ts::g', relation: 'calls', confidence: 'typed', count: 2 },
      { from: 'a/x.ts', to: 'a/y.ts', relation: 'imports', confidence: 'typed', count: 1 },
      { from: 'a/y.ts::g', to: 'b/z.ts', relation: 'calls', confidence: 'ambiguous', count: 1 },
      { from: 'a/y.ts', to: 'b/z.ts', relation: 'reads', confidence: 'typed', count: 1 },
    ],
  };
  const m = createModel(index);
  const all = fileGraph(m, '', { loc: (id) => m.get(id)?.fileMetrics?.loc || 0 });
  assert.deepEqual(all.files.map((f) => f.id), ['a/x.ts', 'a/y.ts', 'b/z.ts'], 'tests hidden');
  assert.deepEqual(all.links, [{ from: 'a/x.ts', to: 'a/y.ts', count: 3 }], 'edges rolled up to files; ambiguous and reads left out');
  assert.equal(all.files[0].loc, 40);
  assert.deepEqual(fileGraph(m, 'a').files.map((f) => f.id), ['a/x.ts', 'a/y.ts'], 'the level: files under the container');
  assert.equal(fileGraph(m, 'b', { showTests: true }).files.length, 2);
});

const chain: FileGraph = { files: files(['p/a', 'p/b', 'p/c', 'q/d', 'q/e']), links: [
  { from: 'p/a', to: 'p/b', count: 1 }, { from: 'p/b', to: 'p/c', count: 1 }, { from: 'p/c', to: 'p/b', count: 1 }, { from: 'q/d', to: 'p/a', count: 1 }] };

test('Canvas: columns by dependency depth; a cycle shares a column; tall columns wrap', () => {
  const d = depthColumns(chain);
  assert.equal(d.get('p/b'), 0); assert.equal(d.get('p/c'), 0, 'b and c are a cycle: same column');
  assert.equal(d.get('p/a'), 1); assert.equal(d.get('q/d'), 2); assert.equal(d.get('q/e'), 0, 'a file depending on nothing is in column 0');
  const pos = canvasLayout(chain);
  assert.ok(pos.get('p/a')!.x > pos.get('p/b')!.x && pos.get('q/d')!.x > pos.get('p/a')!.x, 'each file right of what it depends on');
  const wide: FileGraph = { files: files(Array.from({ length: 30 }, (_, i) => `w/f${String(i).padStart(2, '0')}`)), links: [] };
  const wpos = canvasLayout(wide, undefined, 10);
  assert.equal(new Set([...wpos.values()].map((p) => p.x)).size, 3, '30 cards with 10 rows wrap into 3 sub-columns');
  assert.equal(Math.max(...[...wpos.values()].map((p) => p.y)), 9 * 44);
});

test('shortest path between two files, in either direction', () => {
  assert.deepEqual(shortestPath(chain, 'q/d', 'p/c'), ['q/d', 'p/a', 'p/b', 'p/c']);
  assert.deepEqual(shortestPath(chain, 'p/c', 'q/d'), ['q/d', 'p/a', 'p/b', 'p/c'], 'reverse direction found too');
  assert.equal(shortestPath(chain, 'q/e', 'p/a'), null);
});

test('Wheel: files grouped by folder, in order, with gaps between folders', () => {
  const w = wheelLayout(chain);
  assert.deepEqual(w.groups.map((g) => g.dir), ['p', 'q']);
  /** The angle of a file. */
  const a = (id: string) => w.angle.get(id)!;
  assert.ok(a('p/a') < a('p/b') && a('p/b') < a('p/c') && a('p/c') < a('q/d'));
  assert.ok(w.groups[1].start > w.groups[0].end, 'a gap between folders');
  assert.ok(w.groups[1].end < 2 * Math.PI);
});

test('Districts: squarified treemap areas are proportional, inside the bounds and do not overlap', () => {
  const r = { x: 0, y: 0, w: 600, h: 400 };
  const vals = [6, 6, 4, 3, 2, 2, 1];
  const rects = squarify(vals, r);
  const total = vals.reduce((a, b) => a + b, 0);
  rects.forEach((q, i) => {
    assert.ok(Math.abs(q.w * q.h - (vals[i] / total) * 600 * 400) < 1e-6, `area of ${i}`);
    assert.ok(q.x >= -1e-9 && q.y >= -1e-9 && q.x + q.w <= 600 + 1e-6 && q.y + q.h <= 400 + 1e-6, `inside ${i}`);
  });
  for (let i = 0; i < rects.length; i++) for (let j = i + 1; j < rects.length; j++) {
    const a = rects[i], b = rects[j];
    const ox = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x), oy = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
    assert.ok(ox <= 1e-6 || oy <= 1e-6, `${i} and ${j} do not overlap`);
  }
  const worst = Math.max(...rects.map((q) => Math.max(q.w / q.h, q.h / q.w)));
  assert.ok(worst < 4, `squarish tiles (${worst.toFixed(2)})`);
  const t = treemap(folderTree(chain), r);
  assert.equal(t.value, 50);
  assert.deepEqual(t.children!.map((c) => c.label).sort(), ['p', 'q']);
  assert.equal(t.children!.find((c) => c.label === 'p')!.children!.length, 3, 'files inside their folder');
});

test('inside a file the views show its symbols and the links between them (level by level)', async () => {
  const { symbolGraph } = await import('../../src/shared/views.js');
  const index: CodeAtlasIndex = {
    format: 'codeatlas.index/v1', meta: {},
    nodes: [N('lib/p.ts', 'file', null), N('lib/p.ts::quote', 'function', 'lib/p.ts', { line: 1, endLine: 20 }), N('lib/p.ts::tax', 'function', 'lib/p.ts', { line: 22, endLine: 26 }),
      N('lib/p.ts::Cart', 'class', 'lib/p.ts', { line: 30, endLine: 60 }), N('lib/p.ts::Cart.total', 'method', 'lib/p.ts::Cart'), N('lib/p.ts::x', 'import', 'lib/p.ts')],
    edges: [
      { from: 'lib/p.ts::quote', to: 'lib/p.ts::tax', relation: 'calls', confidence: 'typed', count: 2 },
      { from: 'lib/p.ts::Cart.total', to: 'lib/p.ts::quote', relation: 'calls', confidence: 'typed', count: 1 },
      { from: 'lib/p.ts::quote', to: 'lib/p.ts::Cart', relation: 'uses_type', confidence: 'ambiguous', count: 1 },
    ],
  };
  const g = symbolGraph(createModel(index), 'lib/p.ts');
  assert.deepEqual(g.files.map((f) => f.id).sort(), ['lib/p.ts::Cart', 'lib/p.ts::quote', 'lib/p.ts::tax'], 'imports are not units');
  assert.equal(g.files.find((f) => f.id === 'lib/p.ts::quote')!.loc, 20);
  assert.equal(g.files.find((f) => f.id === 'lib/p.ts::Cart')!.dir, 'types');
  assert.deepEqual(g.links.map((l) => `${l.from}>${l.to}`).sort(), ['lib/p.ts::Cart>lib/p.ts::quote', 'lib/p.ts::quote>lib/p.ts::tax'], 'a method rolls up to its class; name-only links are left out');
});
