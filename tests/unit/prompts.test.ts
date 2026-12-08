/* Agent prompts (src/shared/prompts.ts): findings are sent grouped by rule. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fixFindingsPrompt, groupByRule, findingStillThere, mixedFixPrompt, implementPrompt, docGapPhases, docBatchPrompt, docBatchSize, reviseProposalPrompt } from '../../src/shared/prompts.js';

test('fix prompts group findings by rule, the rule note once per group', () => {
  const items = [
    { rule: 'long-function', severity: 'warning', message: 'f is long', note: 'Split it.', file: 'a.ts', line: 1 },
    { rule: 'cycle', severity: 'error', message: 'a ↔ b', file: 'b.ts', line: 2 },
    { rule: 'long-function', severity: 'warning', message: 'g is long', note: 'Split it.', file: 'c.ts', line: 3 },
  ];
  assert.deepEqual(groupByRule(items).map((g) => [g.rule, g.items.length]), [['long-function', 2], ['cycle', 1]]);
  const p = fixFindingsPrompt(items, 3);
  assert.match(p, /^Fix these code findings, grouped by rule \(2 rules\)/);
  assert.match(p, /### long-function \[warning\] — 2 findings\nwhy: Split it\.\n- a\.ts:1 f is long\n- c\.ts:3 g is long/);
  assert.equal(p.split('why: Split it.').length, 2, 'the note is given once');
  assert.match(fixFindingsPrompt(items.slice(0, 1), 9), /first 1 of 9/);
});

test('fix prompt asks for FALSE POSITIVE lines; the improve-rule prompt carries the rule, the places and the target file', async () => {
  const { improveRulePrompt } = await import('../../src/shared/prompts.js');
  assert.match(fixFindingsPrompt([{ rule: 'r', severity: 'info', message: 'm', file: 'a.ts', line: 1 }], 1), /FALSE POSITIVE: <file>:<line>/);
  const p = improveRulePrompt({ id: 'no-any', yaml: 'id: no-any\nrule: { pattern: any }', file: 'rules/design/x.yml', origin: 'default' }, [{ file: 'a.ts', line: 3, code: 'const x: any = y;', reason: 'boundary' }]);
  assert.match(p, /codeatlas\/rules\/no-any\.yml/);
  assert.match(p, /examples\.good/);
  assert.match(p, /a\.ts:3 — the developer says: boundary/);
  assert.match(p, /const x: any = y;/);
});

test('write-tests prompt follows the tests guide: docs, requirements, wiki, business rules first; setup when there are no tests', async () => {
  const { writeTestsPrompt } = await import('../../src/shared/prompts.js');
  const p = writeTestsPrompt(['web/lib/pricing.ts']);
  assert.match(p, /atlas_guide "tests"/);
  assert.match(p, /atlas_tests scoped to web\/lib\/pricing\.ts/);
  assert.match(p, /docs wiki/);
  assert.match(p, /business rules first/);
  assert.match(p, /Do not change production code/);
  assert.match(writeTestsPrompt([], { setup: true }), /no tests yet: set up/);
  assert.match(writeTestsPrompt([]), /whole project/);
});

test('fix one by one: a finding counts as still there by rule, file and node or text, not by its line', () => {
  const f = { rule: 'r', severity: 'warning', message: 'm', file: 'a.ts', line: 3, node: 'a.ts::f', text: 'x / y' };
  assert.equal(findingStillThere(f, [{ ...f, line: 9 }]), true);
  assert.equal(findingStillThere(f, [{ ...f, text: 'other' }]), false);
  assert.equal(findingStillThere(f, []), false);
  const mixed = mixedFixPrompt([f, { rule: 'docs-missing', severity: 'info', message: 'no doc', file: 'b.ts', line: 1, category: 'docs' }]);
  assert.match(mixed, /docs-missing|missing documentation/);
  assert.match(mixed, /a\.ts/);
});

test('implement and revise prompts carry the proposal and say what is already applied', () => {
  const p = { id: 'p1', title: 'T', plan: { summary: 's' } };
  const t = implementPrompt(p, [{ id: 'c2' }], ['c1']);
  assert.match(t, /already applied[^]*c1/);
  assert.match(t, /"id": "c2"/);
  assert.match(reviseProposalPrompt(p, [{ rule: 'r', severity: 'error', message: 'm', file: 'a.ts', line: 1 }]), /revised proposal[^]*"id": "p1"/);
});

test('Document Everything: folders, then files, then symbols, in batches', () => {
  const kinds: Record<string, string> = { d: 'dir', f: 'file', s: 'function' };
  /** A missing-docs finding on a node. */
  const gap = (node: string) => ({ category: 'docs', node, file: 'x', line: 1, message: 'missing' });
  const phases = docGapPhases([gap('s'), gap('f'), gap('d'), { ...gap('d'), category: 'complexity' }, gap('unknown')], (id) => kinds[id]);
  assert.deepEqual(phases.map((p) => [p.phase, p.findings.length]), [['folders', 1], ['files', 1], ['symbols', 1]]);
  assert.equal(docBatchSize('symbols'), 15);
  assert.match(docBatchPrompt('folders', [gap('d')]), /README\.md per folder[^]*x:1 missing \[d\]/);
});
