import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseDiff, proposalFromChanges } from '../../src/shared/fromchanges.js';
import { apply } from '../../src/shared/proposal.js';
import { changeLabel } from '../../src/shared/changeview.js';
import type { CodeAtlasIndex, IndexNode } from '../../src/shared/types.js';

/** A symbol node of a test index. */
const N = (id: string, kind: string, line: number, endLine: number): IndexNode => ({ id, kind, name: id.split('::')[1].split('.').pop()!, parent: id.split('::')[0], path: id.split('::')[0], line, endLine });

const diff = [
  '--- a/web/lib/pricing.ts', '+++ b/web/lib/pricing.ts',
  '@@ -1,6 +1,10 @@',
  ' export function quote(cart) {',
  '-  return cart.total;',
  '+  return cart.total + shipping(cart);',
  ' }',
  '+',
  '+export function shipping(cart) {',
  '+  return cart.total >= 5000 ? 0 : 499;',
  '+}',
  '-export function legacyTotal(cart) {',
  '-  return 0;',
  '-}',
].join('\n');

test('parseDiff: added lines by new-side number, removed text, hunks', () => {
  const d = parseDiff(diff);
  assert.deepEqual([...d.added].sort((a, b) => a - b), [2, 4, 5, 6, 7]);
  assert.ok(d.removed.includes('export function legacyTotal(cart) {'));
  assert.equal(d.hunks.length, 1);
});

test('change first: edits become add / update / delete changes and links, drawn as an applied proposal', () => {
  const nodes = [
    { id: 'web', kind: 'dir', name: 'web', parent: null }, { id: 'web/lib', kind: 'dir', name: 'lib', parent: 'web' },
    { id: 'web/lib/pricing.ts', kind: 'file', name: 'pricing.ts', parent: 'web/lib', path: 'web/lib/pricing.ts' },
    N('web/lib/pricing.ts::quote', 'function', 1, 3), N('web/lib/pricing.ts::shipping', 'function', 5, 7),
    { id: 'web/lib/new.ts', kind: 'file', name: 'new.ts', parent: 'web/lib', path: 'web/lib/new.ts' }, N('web/lib/new.ts::helper', 'function', 1, 3),
  ] as IndexNode[];
  const edges = [{ from: 'web/lib/pricing.ts::quote', to: 'web/lib/pricing.ts::shipping', relation: 'calls' }];
  const p = proposalFromChanges([
    { file: 'web/lib/pricing.ts', diff },
    { file: 'web/lib/new.ts', diff: '+export function helper() {\n+  return 1;\n+}', created: true },
  ], nodes, edges as never);
  const labels = p.changes.map((c) => changeLabel(c, (id) => nodes.find((n) => n.id === id)));
  assert.deepEqual(labels, [
    '~ update function quote',
    '+ add function shipping',
    '- delete function legacyTotal',
    '+ add file new.ts',
    '+ add function helper',
    '+ add calls quote → shipping',
  ]);
  assert.equal(p.status, 'applied');
  assert.match(String(p.changes[0].code!.diff), /\+  return cart\.total \+ shipping/);
  const o = apply({ nodes, edges } as unknown as CodeAtlasIndex, [p]);
  assert.deepEqual(o.warnings, [], 'no "already exists" warnings for an applied proposal');
  const byId = new Map(o.index.nodes.map((n) => [n.id, n]));
  assert.equal(byId.get('web/lib/pricing.ts::shipping')!.status, 'added');
  assert.equal(byId.get('web/lib/pricing.ts::legacyTotal')!.status, 'removed');
});
