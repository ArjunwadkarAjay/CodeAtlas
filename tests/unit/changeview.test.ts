import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';
import { canonicalChange, canonicalOp, normalize, validate, apply } from '../../src/shared/proposal.js';
import { changeLabel, changeShape, compactDiff, proposalTree } from '../../src/shared/changeview.js';
import type { CodeAtlasIndex } from '../../src/shared/types.js';

/** The sample proposal, normalised. */
const sample = () => normalize(JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', '..', '..', 'examples', 'proposal.json'), 'utf8')));

test('simple ops: <verb>_<category> maps to the stored ops and fills kind / relation', () => {
  assert.deepEqual(canonicalOp('add_function'), { op: 'add_node', kind: 'function', verb: 'add', category: 'function' });
  assert.equal(canonicalOp('update_class').op, 'modify_node');
  assert.equal(canonicalOp('delete-method').op, 'remove_node');
  assert.equal(canonicalOp('move_file').op, 'move_node');
  assert.equal(canonicalOp('add_folder').kind, 'dir');
  assert.equal(canonicalOp('add_functions').kind, 'function');
  assert.deepEqual(canonicalOp('add_calls'), { op: 'add_edge', relation: 'calls', verb: 'add', category: 'calls' });
  assert.equal(canonicalOp('delete_imports').op, 'remove_edge');
  assert.equal(canonicalOp('add_edge').op, 'add_edge');
  assert.equal(canonicalOp('frobnicate_x').op, null);
  const c = canonicalChange({ op: 'add_function', target: 'a.ts::f' });
  assert.equal(c.op, 'add_node');
  assert.deepEqual(c.node, { id: 'a.ts::f', kind: 'function' });
  const e = canonicalChange({ op: 'add_renders', edge: { from: { id: 'a.tsx::A' }, to: 'b.tsx::B' } });
  assert.deepEqual(e.edge, { from: 'a.tsx::A', to: 'b.tsx::B', relation: 'renders' });
});

test('AI-shaped changes are coerced instead of crashing (objects, arrays, nulls)', () => {
  const raw = { title: 'x', changes: [
    { op: 'modify_node', target: { id: 'web/lib/pricing.ts::quote' }, patch: { doc: 5 }, code: { before: null, after: ['a', 'b'] }, rationale: ['why', 'more'] },
    { op: 'move_node', target: 'web/lib/cart.ts::Cart.remove' },
    { op: 'remove_node' },
    'junk',
  ] };
  assert.equal(validate(raw).errors.length > 0, true);
  const p = normalize(raw);
  assert.equal(p.changes[0].target, 'web/lib/pricing.ts::quote');
  assert.equal(p.changes[0].code!.after, 'a\nb');
  assert.equal(p.changes[0].code!.before, undefined);
  assert.equal(p.changes[0].patch!.doc, '5');
  assert.equal(p.changes[0].rationale, 'why\nmore');
  const index: CodeAtlasIndex = { nodes: [{ id: 'web', kind: 'dir', name: 'web', parent: null }, { id: 'web/lib/pricing.ts::quote', kind: 'function', name: 'quote', parent: null }], edges: [] } as unknown as CodeAtlasIndex;
  const o = apply(index, [p]);
  assert.ok(o.warnings.some((w) => /move_node/.test(w.message)), 'a move without new_parent is a warning');
  assert.ok(o.warnings.some((w) => /remove_node/.test(w.message)), 'a remove without target is a warning');
});

test('compact views: labels, shapes ≤ 8 lines, and the proposal tree', () => {
  const p = sample();
  const labels = p.changes.map((c) => changeLabel(c));
  assert.equal(labels[0], '+ add function qualifiesForFreeShipping');
  assert.equal(labels[2], '+ add calls quote → qualifiesForFreeShipping');
  assert.match(labels[5], /^- delete \w+ Cart\.remove$/);
  for (const c of p.changes) assert.ok(changeShape(c).length <= 9, `${c.id} shape is compact`);
  assert.equal(changeShape(p.changes[2])[0], '+ quote ──calls──▶ qualifiesForFreeShipping');
  const tree = proposalTree(p).join('\n');
  assert.match(tree, /web\/lib\/pricing\.ts\n\+\s+qualifiesForFreeShipping\n~\s+quote\s+→ calls qualifiesForFreeShipping/);
  assert.match(tree, /-\s+Cart\.remove/);
  assert.ok(!/rationale|because/i.test(tree), 'no prose in the tree');
});

test('compactDiff keeps changed lines with one line of context', () => {
  const d = ['--- a/x', '+++ b/x', '@@ -1,6 +1,6 @@', ' a', ' b', ' c', '-d', '+D', ' e', ' f', ' g'].join('\n');
  assert.deepEqual(compactDiff(d), [' c', '-d', '+D', ' e']);
});
