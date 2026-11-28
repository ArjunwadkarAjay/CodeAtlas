import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createModel, isTestPath } from '../../src/shared/model.js';
import { computeLevel, changeBadges } from '../../src/shared/aggregate.js';
import { compute as impact } from '../../src/shared/impact.js';
import { apply, normalize, validate, impactSeeds } from '../../src/shared/proposal.js';
import type { CodeAtlasIndex, IndexEdge, IndexNode } from '../../src/shared/types.js';

const N = (id: string, kind: string, parent: string | null, extra: Partial<IndexNode> = {}): IndexNode =>
  ({ id, kind, name: id.split(/::|\/|\./).pop()!, parent, path: id.split('::')[0], ...extra });
const E = (from: string, to: string, relation: string, extra: Partial<IndexEdge> = {}): IndexEdge =>
  ({ from, to, relation, confidence: 'typed', count: 1, ...extra });

const index: CodeAtlasIndex = {
  format: 'codeatlas.index/v1', meta: { rev: 'abc1234' },
  nodes: [
    N('app', 'dir', null), N('lib', 'dir', null),
    N('app/page.ts', 'file', 'app'), N('app/page.ts::Page', 'component', 'app/page.ts'),
    N('lib/math.ts', 'file', 'lib'), N('lib/math.ts::add', 'function', 'lib/math.ts'), N('lib/math.ts::mul', 'function', 'lib/math.ts'),
    N('lib/math.test.ts', 'file', 'lib', { test: true }), N('lib/math.test.ts::testAdd', 'test', 'lib/math.test.ts', { test: true }),
  ],
  edges: [
    E('app/page.ts::Page', 'lib/math.ts::add', 'calls', { count: 2 }),
    E('app/page.ts::Page', 'lib/math.ts::mul', 'calls', { confidence: 'ambiguous' }),
    E('app/page.ts', 'lib/math.ts', 'imports'),
    E('lib/math.ts::mul', 'lib/math.ts::add', 'calls'),
    E('lib/math.ts::add', 'lib/math.test.ts::testAdd', 'tested_by'),
  ],
};

test('isTestPath', () => {
  for (const p of ['a/__tests__/x.ts', 'x.test.ts', 'pkg/rates_test.go', 'tests/test_a.py', 'src/FooTest.java', 'spec/x_spec.rb']) assert.ok(isTestPath(p), p);
  for (const p of ['src/testing_utils_not.ts', 'contest.py', 'latest.go']) assert.ok(!isTestPath(p), p);
});

test('computeLevel shows one level and rolls edges up with counts', () => {
  const m = createModel(index);
  const top = computeLevel(m, '', {});
  assert.deepEqual(top.nodes.map((n) => n.id), ['app', 'lib']);
  const calls = top.links.find((l) => l.relation === 'calls')!;
  assert.equal(calls.count, 3);
  assert.equal(calls.edges, 2);
  assert.equal(calls.confidence, 'typed');
  assert.equal(computeLevel(m, '', { strongestOnly: true }).links.length, 1);
  assert.equal(computeLevel(m, '', { hiddenRelations: new Set(['calls']) }).links[0].relation, 'imports');
  assert.deepEqual(computeLevel(m, 'lib', {}).nodes.map((n) => n.id), ['lib/math.ts'], 'tests hidden by default');
  assert.equal(computeLevel(m, 'lib', { showTests: true }).nodes.length, 2);
});

test('computeLevel draws inner contents to a depth, with links between inner boxes', () => {
  const m = createModel(index);
  const one = computeLevel(m, '', { depth: 1 });
  assert.deepEqual(one.nodes.map((n) => n.id), ['app', 'lib', 'app/page.ts', 'lib/math.ts']);
  assert.deepEqual(one.parents, { 'app/page.ts': 'app', 'lib/math.ts': 'lib' });
  const calls = one.links.find((l) => l.relation === 'calls')!;
  assert.deepEqual([calls.from, calls.to, calls.count], ['app/page.ts', 'lib/math.ts', 3], 'links roll up to the innermost drawn boxes');
  const two = computeLevel(m, '', { depth: 2 });
  assert.equal(two.parents['lib/math.ts::add'], 'lib/math.ts');
  assert.ok(two.links.some((l) => l.from === 'lib/math.ts::mul' && l.to === 'lib/math.ts::add'), 'links inside one box are drawn');
  assert.ok(two.links.some((l) => l.relation === 'imports' && l.from === 'app/page.ts' && l.to === 'lib/math.ts'), 'a file importing a file links the two open boxes');
  assert.ok(!two.links.some((l) => two.parents[l.to] === l.from || two.parents[l.from] === l.to), 'no link between a box and the box drawn around it');
  const capped = computeLevel(m, '', { depth: 2, maxInner: 1 });
  assert.ok(capped.folded.includes('lib/math.ts'), 'a box with more parts than the limit stays closed');
  assert.ok(!capped.nodes.some((n) => n.id === 'lib/math.ts::add'));
  assert.deepEqual(computeLevel(m, '', {}).parents, {}, 'depth 0 is the plain level');
  const byHand = computeLevel(m, '', { depth: 1, closed: new Set(['app']), open: new Set(['lib/math.ts']) });
  assert.ok(!byHand.parents['app/page.ts'], 'a box closed by hand stays closed within the depth');
  assert.equal(byHand.parents['lib/math.ts::add'], 'lib/math.ts', 'a box opened by hand opens past the depth');
  assert.deepEqual(byHand.openable.sort(), ['app', 'lib', 'lib/math.ts'], 'every drawn box with contents gets a button');
  assert.equal(computeLevel(m, '', { open: new Set(['lib']), maxInner: 0 }).parents['lib/math.ts'], 'lib', 'a box opened by hand ignores the size limit');
});

test('computeLevel opens default boxes smallest first within a link budget; boxes opened by hand always open', () => {
  /** n files in a folder. */
  const files = (dir: string, n: number) => Array.from({ length: n }, (_, i) => N(`${dir}/f${i}.ts`, 'file', dir));
  const a = files('a', 2), b = files('b', 10), c = files('c', 1);
  const fan: CodeAtlasIndex = {
    format: 'codeatlas.index/v1', meta: {},
    nodes: [N('a', 'dir', null), N('b', 'dir', null), N('c', 'dir', null), ...a, ...b, ...c],
    edges: [...a.flatMap((x) => b.map((y) => E(x.id, y.id, 'imports'))), E('c/f0.ts', 'a/f0.ts', 'imports')],
  };
  const m = createModel(fan);
  const all = computeLevel(m, '', { depth: 1 });
  assert.equal(all.links.length, 21, 'without a budget every box opens');
  const lv = computeLevel(m, '', { depth: 1, linkBudget: 5 });
  assert.ok(lv.links.length <= 5, `stays within the budget (${lv.links.length})`);
  assert.equal(lv.parents['c/f0.ts'], 'c', 'the box that adds no links opens');
  assert.equal(lv.parents['a/f0.ts'], 'a', 'the next smallest opens while under the budget');
  assert.ok(!lv.parents['b/f0.ts'], 'the box that would pass the budget stays closed');
  assert.ok(lv.folded.includes('b') && lv.foldReason.b === 'links', 'and is listed as kept closed for links');
  assert.ok(lv.openable.includes('b'), 'it can still be opened with its button');
  const asked = computeLevel(m, '', { depth: 1, linkBudget: 5, open: new Set(['b']) });
  assert.equal(asked.parents['b/f3.ts'], 'b', 'a box opened by hand opens whatever the budget');
  const shut = computeLevel(m, '', { depth: 1, linkBudget: 500, closed: new Set(['a']) });
  assert.ok(!shut.parents['a/f0.ts'] && shut.parents['b/f0.ts'] === 'b', 'closed by hand stays closed; the rest open under a large budget');
  assert.equal(computeLevel(m, '', { depth: 1, linkBudget: 5, strongestOnly: true }).links.length <= 5, true, 'the budget counts the drawn links when only the strongest show');
});

test('impact walks callers and finds tests', () => {
  const r = impact(createModel(index), ['lib/math.ts::add'], { depth: 3 });
  assert.deepEqual(r.impacted.map((x) => x.id).sort(), ['app/page.ts::Page', 'lib/math.ts::mul']);
  assert.deepEqual(r.tests.map((t) => t.path), ['lib/math.test.ts']);
  const noAmb = impact(createModel(index), ['lib/math.ts::mul'], { includeAmbiguous: false });
  assert.equal(noAmb.impacted.length, 0);
});

test('proposals: validate, apply every op, review, badges', () => {
  const p = normalize({
    format: 'codeatlas.proposal/v1', title: 'T', plan: { summary: 's' },
    changes: [
      { op: 'add_node', node: { id: 'lib/stats/mean.ts::mean', kind: 'function' }, rationale: 'r' },
      { op: 'modify_node', target: 'lib/math.ts::add', patch: { signature: 'add(a, b, c)' }, rationale: 'r' },
      { op: 'remove_node', target: 'lib/math.ts::mul', rationale: 'r' },
      { op: 'move_node', target: 'app/page.ts::Page', new_parent: 'app/new.ts', rationale: 'r' },
      { op: 'add_edge', edge: { from: 'app/page.ts::Page', to: 'lib/stats/mean.ts::mean', relation: 'calls' }, rationale: 'r' },
      { op: 'remove_edge', edge: { from: 'app/page.ts', to: 'lib/math.ts', relation: 'imports' }, rationale: 'r' },
      { op: 'modify_node', target: 'nope::x', rationale: 'r' },
    ],
  });
  assert.deepEqual(validate(p).errors, []);
  const o = apply(index, [p]);
  const m = createModel(o.index);
  assert.equal(m.get('lib/stats/mean.ts::mean')!.status, 'added');
  assert.equal(m.get('lib/stats')!.kind, 'dir', 'missing parents are created');
  assert.equal(m.get('lib/stats/mean.ts')!.kind, 'file');
  assert.equal(m.get('lib/math.ts::add')!.status, 'modified');
  assert.equal(m.get('lib/math.ts::add')!.before!.signature, undefined);
  assert.equal(m.get('lib/math.ts::mul')!.status, 'removed');
  assert.equal(m.get('app/page.ts::Page')!.parent, 'app/new.ts');
  assert.ok(o.index.edges.some((e) => e.status === 'added' && e.to === 'lib/stats/mean.ts::mean'));
  assert.ok(o.index.edges.some((e) => e.status === 'removed' && e.relation === 'imports'));
  assert.equal(o.warnings.length, 1);
  assert.match(o.warnings[0].message, /not found/);
  const badges = changeBadges(m, ['app', 'lib'], o.anchors);
  assert.equal(badges.get('lib')!.added, 1);
  // rejecting a change removes it from the overlay
  const o2 = apply(index, [p], { review: { [`${p.id}/c1`]: 'rejected' } });
  assert.ok(!o2.index.nodes.some((n) => n.id === 'lib/stats/mean.ts::mean'));
  assert.deepEqual(impactSeeds(p, index).sort(), ['app/page.ts', 'app/page.ts::Page', 'lib/math.ts::add', 'lib/math.ts::mul']);
});

test('validate reports structural errors', () => {
  const v = validate({ format: 'x', changes: [{ op: 'nope' }, { op: 'add_edge', edge: { from: 'a' } }] });
  assert.ok(v.errors.some((e) => /Unsupported format/.test(e)));
  assert.ok(v.errors.some((e) => /unknown op/.test(e)));
  assert.ok(v.errors.some((e) => /edge.from and edge.to/.test(e)));
});
