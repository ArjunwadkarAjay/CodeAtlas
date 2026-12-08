/*
 * The proposal-only (intent) view (src/shared/schemaview.ts): symbol, file, action, before / after shape, impact and
 * state of each change, never its code; states from the review and from what Apply finds (conflict, already applied).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { changeIntent, intentMarkdown, intentState } from '../../src/shared/schemaview.js';
import type { IndexNode, ProposalChange } from '../../src/shared/types.js';

const nodes = new Map<string, IndexNode>([
  ['web/lib/money.ts::formatMoney', { id: 'web/lib/money.ts::formatMoney', kind: 'function', name: 'formatMoney', path: 'web/lib/money.ts', signature: 'formatMoney(cents: number): string' } as IndexNode],
]);
/** Look a node up by id. */
const get = (id: string) => nodes.get(id);

test('states: the review, overridden by what Apply finds', () => {
  assert.equal(intentState(undefined), 'pending');
  assert.equal(intentState('accepted'), 'accepted');
  assert.equal(intentState('rejected'), 'rejected');
  assert.equal(intentState('accepted', 'conflict'), 'conflict');
  assert.equal(intentState(undefined, 'already'), 'applied');
  assert.equal(intentState('accepted', 'applied'), 'accepted', 'would apply: still the reviewer\'s state');
});

test('an update shows the symbol, file, signatures and impact, not the code', () => {
  const c = { id: 'c1', op: 'modify_node', target: 'web/lib/money.ts::formatMoney', patch: { signature: 'formatMoney(cents: number, currency: string): string' }, code: { diff: '--- a/x\n+++ b/x\n+secret code' }, rationale: 'currencies' } as unknown as ProposalChange;
  const i = changeIntent(c, { get, review: 'accepted', incoming: () => 4 });
  assert.equal(i.symbol, 'formatMoney');
  assert.equal(i.file, 'web/lib/money.ts');
  assert.equal(i.action, 'update');
  assert.equal(i.before, 'formatMoney(cents: number): string');
  assert.equal(i.after, 'formatMoney(cents: number, currency: string): string');
  assert.equal(i.impact, 4);
  assert.equal(i.state, 'accepted');
  const md = intentMarkdown({ title: 'Currencies', plan: { summary: 'Add currency' } as never }, [i]);
  assert.match(md, /\| 1 \| `formatMoney` \| web\/lib\/money\.ts \| update function \|/);
  assert.doesNotMatch(md, /secret code/);
  assert.match(md, /1 accepted/);
});

test('adds, deletes and links', () => {
  const add = changeIntent({ id: 'a', op: 'add_node', node: { id: 'web/lib/money.ts::parseMoney', kind: 'function', signature: 'parseMoney(s: string): number' } } as unknown as ProposalChange, { get });
  assert.equal(add.action, 'add');
  assert.equal(add.before, '');
  assert.equal(add.after, 'parseMoney(s: string): number');
  const del = changeIntent({ id: 'd', op: 'remove_node', target: 'web/lib/money.ts::formatMoney' } as unknown as ProposalChange, { get });
  assert.equal(del.action, 'delete');
  assert.equal(del.after, '');
  const link = changeIntent({ id: 'l', op: 'add_edge', edge: { from: 'web/lib/money.ts::formatMoney', to: 'web/lib/money.ts::parseMoney', relation: 'calls' } } as unknown as ProposalChange, { get });
  assert.equal(link.action, 'link');
  assert.equal(link.after, 'calls parseMoney');
});
