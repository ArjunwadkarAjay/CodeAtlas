import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseTestCases, moduleOf } from '../../src/main/testsuite.js';

test('JS / TS test cases: names, suites, the doc comment above, assertions per case', () => {
  const src = [
    "import { test } from 'node:test';",
    "describe('cart', () => {",
    '  /** Adding the same sku twice keeps one line with the summed quantity. */',
    "  it('merges quantity', () => {",
    '    expect(cart.items()).toHaveLength(1);',
    '    expect(cart.qty()).toBe(3);',
    '  });',
    '  // Empty carts cost nothing.',
    "  test.skip('empty cart', () => {",
    '    cart.clear();',
    '  });',
    '});',
  ].join('\n');
  const cases = parseTestCases('web/cart.test.ts', src);
  assert.deepEqual(cases.map((c) => [c.name, c.line, !!c.suite]), [['cart', 2, true], ['merges quantity', 4, false], ['empty cart', 9, false]]);
  assert.equal(cases[1].doc, 'Adding the same sku twice keeps one line with the summed quantity.');
  assert.equal(cases[1].assertions, 2);
  assert.equal(cases[2].doc, 'Empty carts cost nothing.');
  assert.equal(cases[2].assertions, 0, 'a test without assertion is counted as such');
});

test('Python, Go and Java test cases with docstrings and comments', () => {
  const py = parseTestCases('tests/test_stock.py', 'def test_reserve():\n    """Reserving lowers the free stock."""\n    assert s.free == 1\n\ndef test_too_many():\n    with pytest.raises(ValueError):\n        s.reserve(9)\n');
  assert.deepEqual(py.map((c) => [c.name, c.doc, c.assertions]), [['test_reserve', 'Reserving lowers the free stock.', 1], ['test_too_many', undefined, 1]]);
  const go = parseTestCases('rates_test.go', '// TestRate checks the flat rate.\nfunc TestRate(t *testing.T) {\n\tif r != 5 { t.Errorf("bad") }\n}\n');
  assert.deepEqual(go.map((c) => [c.name, c.doc, c.assertions]), [['TestRate', 'TestRate checks the flat rate.', 1]]);
  const java = parseTestCases('FooTest.java', '/** Totals add up. */\n@Test\nvoid totalsAddUp() {\n  assertEquals(3, total());\n}\n');
  assert.deepEqual(java.map((c) => [c.name, c.doc]), [['totalsAddUp', 'Totals add up.']]);
});

test('modules are top folders, one level deeper under src / services / packages', () => {
  assert.equal(moduleOf('src/main/ipc.ts'), 'src/main');
  assert.equal(moduleOf('services/shipping/rates.go'), 'services/shipping');
  assert.equal(moduleOf('web/lib/cart.ts'), 'web');
  assert.equal(moduleOf('README.md'), '(root)');
});
