import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compareSources, digestSource } from '../../src/main/docscheck.js';

const verdicts = (file: string, a: string | null, b: string | null) => {
  const r = compareSources(file, a, b);
  assert.ok(r, 'file parses');
  return Object.fromEntries(r!.map((i) => [i.symbol, i.verdict]));
};

const TS_V1 = `/** Adds tax to a price. */
export function withTax(price: number): number {
  const rate = 0.2;
  return price * (1 + rate);
}
`;

test('TypeScript: formatting, comments and local renames need no docs change', () => {
  const refactor = `/** Adds tax to a price. */
export function withTax(price: number): number {
  // apply the standard rate
  const taxRate = 0.2;
  return price * (1 + taxRate);
}
`;
  assert.deepEqual(verdicts('a.ts', TS_V1, refactor), { withTax: 'no-logic-change' });
  const reformatted = TS_V1.replace('const rate = 0.2;', 'const   rate  =  0.2 ;');
  assert.deepEqual(verdicts('a.ts', TS_V1, reformatted), { withTax: 'no-logic-change' });
});

test('TypeScript: signature or logic change without a doc update requires docs', () => {
  const sig = TS_V1.replace('(price: number)', '(price: number, rate = 0.2)').replace('const rate = 0.2;\n  ', '');
  assert.deepEqual(verdicts('a.ts', TS_V1, sig), { withTax: 'docs-required' });
  const logic = TS_V1.replace('0.2', '0.25');
  assert.deepEqual(verdicts('a.ts', TS_V1, logic), { withTax: 'docs-required' });
  const callee = `/** Adds tax to a price. */
export function withTax(price: number): number {
  const rate = 0.2;
  return round(price * (1 + rate));
}
`;
  assert.deepEqual(verdicts('a.ts', TS_V1, callee), { withTax: 'docs-required' });
});

test('TypeScript: updating the doc with the code, and new symbols', () => {
  const both = TS_V1.replace('0.2', '0.25').replace('Adds tax to a price.', 'Adds 25% tax to a price.');
  assert.deepEqual(verdicts('a.ts', TS_V1, both), { withTax: 'docs-updated' });
  const added = TS_V1 + `export function fresh(): void {}\n/** Documented. */\nexport function ok(): void {}\n`;
  assert.deepEqual(verdicts('a.ts', TS_V1, added), { fresh: 'docs-required', ok: 'docs-updated' });
  assert.deepEqual(verdicts('a.ts', TS_V1, ''), { withTax: 'removed' });
});

test('Python: docstring edits are not logic; added parameter requires docs', () => {
  const v1 = `def area(w, h):\n    """Return the area."""\n    result = w * h\n    return result\n`;
  assert.deepEqual(verdicts('a.py', v1, v1.replace(/result/g, 'value')), { area: 'no-logic-change' });
  assert.deepEqual(verdicts('a.py', v1, v1.replace('Return the area.', 'Return the rectangle area.')), { area: 'docs-updated' });
  assert.deepEqual(verdicts('a.py', v1, v1.replace('def area(w, h):', 'def area(w, h, scale=1):').replace('w * h', 'w * h * scale')), { area: 'docs-required' });
});

test('Go: comment-only and rename-only changes', () => {
  const v1 = `package p\n\n// Double returns twice n.\nfunc Double(n int) int {\n\tout := n * 2\n\treturn out\n}\n`;
  assert.deepEqual(verdicts('a.go', v1, v1.replace(/out/g, 'res')), { Double: 'no-logic-change' });
  assert.deepEqual(verdicts('a.go', v1, v1.replace('n * 2', 'n * 3')), { Double: 'docs-required' });
});

test('files without a grammar are skipped, untouched symbols are not reported', () => {
  assert.equal(compareSources('notes.xyz', 'a', 'b'), null);
  assert.deepEqual(verdicts('a.ts', TS_V1, TS_V1), {});
  const d = digestSource('a.ts', TS_V1)!;
  assert.equal(d.length, 1);
  assert.equal(d[0].doc, 'Adds tax to a price.');
});
