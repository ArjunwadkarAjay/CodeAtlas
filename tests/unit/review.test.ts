import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalize, orderedChanges, validate } from '../../src/shared/proposal.js';
import { createModel } from '../../src/shared/model.js';
import { describeNode } from '../../src/shared/aggregate.js';
import type { CodeAtlasIndex, Finding } from '../../src/shared/types.js';

const base = (changes: object[]) => ({ format: 'codeatlas.proposal/v1', title: 'T', plan: { summary: 's' }, changes });
const ch = (id: string, seq?: number) => ({ id, op: 'remove_node', target: `a.ts::${id}`, rationale: 'r', ...(seq === undefined ? {} : { seq }) });

test('orderedChanges: seq ascending, unnumbered after numbered in file order, ties keep file order', () => {
  const p = normalize(base([ch('a', 3), ch('b'), ch('c', 1), ch('d', 3), ch('e')]));
  assert.deepEqual(orderedChanges(p).map((c) => c.id), ['c', 'a', 'd', 'b', 'e']);
  // the proposal itself is not reordered
  assert.deepEqual(p.changes.map((c) => c.id), ['a', 'b', 'c', 'd', 'e']);
});

test('normalize gives every change a stable review number after the highest given one', () => {
  const p = normalize(base([ch('a', 5), ch('b'), ch('c', 2), ch('d')]));
  assert.deepEqual(p.changes.map((c) => c.seq), [5, 6, 2, 7]);
  assert.deepEqual(orderedChanges(p).map((c) => c.id), ['c', 'a', 'b', 'd']);
  const q = normalize(base([ch('x'), ch('y')]));
  assert.deepEqual(q.changes.map((c) => c.seq), [1, 2], 'no seq at all keeps file order');
});

test('validate warns about bad or duplicate seq without rejecting', () => {
  const v = validate(base([ch('a', 1), ch('b', 1), ch('c', 0), ch('d', 2.5), { ...ch('e'), seq: 'x' }]));
  assert.deepEqual(v.errors, []);
  assert.equal(v.warnings.filter((w) => /duplicate seq 1/.test(w)).length, 1);
  assert.equal(v.warnings.filter((w) => /positive integer/.test(w)).length, 3);
  // invalid seq is ignored for ordering
  assert.deepEqual(orderedChanges(base([ch('p', 0), ch('q', 1)]) as never).map((c) => c.id), ['q', 'p']);
});

test('describeNode summarises kind, docs, contents, relations, findings and proposal changes', () => {
  const index = {
    format: 'codeatlas.index/v1', meta: {},
    nodes: [
      { id: 'a.ts', kind: 'file', name: 'a.ts', parent: null, path: 'a.ts' },
      { id: 'a.ts::f', kind: 'function', name: 'f', parent: 'a.ts', path: 'a.ts', line: 3, endLine: 9, signature: 'function f(x: number): number', doc: { text: 'Doubles x.\n\nMore.', summary: 'Doubles x.', description: '', params: [], returns: [], throws: [], tags: [] }, changes: ['p/c1'] },
      { id: 'a.ts::g', kind: 'function', name: 'g', parent: 'a.ts', path: 'a.ts', line: 11, routes: [{ method: 'GET', path: '/g', line: 11 }] },
    ],
    edges: [
      { from: 'a.ts::g', to: 'a.ts::f', relation: 'calls', confidence: 'typed', count: 2 },
      { from: 'a.ts', to: 'a.ts::f', relation: 'member', confidence: 'typed', count: 1 },
    ],
  } as unknown as CodeAtlasIndex;
  const model = createModel(index);
  const finding: Finding = { rule: 'no-x', severity: 'warning', message: 'm', file: 'a.ts', line: 4, endLine: 4, node: 'a.ts::f' };
  const d = describeNode(model, 'a.ts::f', { findings: [finding], change: (k) => (k === 'p/c1' ? { op: 'modify_node', seq: 2, rationale: 'why' } : null) })!;
  assert.equal(d.location, 'a.ts:3-9');
  assert.equal(d.signature, 'function f(x: number): number');
  assert.equal(d.doc, 'Doubles x.');
  assert.deepEqual(d.in, [['calls', 2]], 'member edges are not relations');
  assert.equal(d.findings.total, 1);
  assert.match(d.findings.top || '', /no-x/);
  assert.deepEqual(d.changes, [{ key: 'p/c1', op: 'modify_node', seq: 2, rationale: 'why' }]);
  const file = describeNode(model, 'a.ts')!;
  assert.deepEqual(file.contains, ['2 functions']);
  assert.deepEqual(describeNode(model, 'a.ts::g')!.routes, ['GET /g']);
  assert.equal(describeNode(model, 'nope'), null);
});
