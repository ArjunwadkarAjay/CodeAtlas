/* Agent prompts (src/shared/prompts.ts): findings are sent grouped by rule. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fixFindingsPrompt, groupByRule } from '../../src/shared/prompts.js';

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
