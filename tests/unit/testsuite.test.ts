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

test('discovered tests: unverified requirements, documented errors, complex untested code and routes; tested code gives none', async () => {
  const fs = await import('fs'), os = await import('os'), path = await import('path');
  const { testCandidates, checkScenario } = await import('../../src/main/discover/tests.js');
  const { testReport } = await import('../../src/main/testsuite.js');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-tc-'));
  fs.mkdirSync(path.join(root, 'docs', 'ears'), { recursive: true });
  fs.writeFileSync(path.join(root, 'docs', 'ears', 'pricing.md'), '| ID | Type | Requirement | Verified by |\n| --- | --- | --- | --- |\n| PRC-001 | Ubiquitous | The system shall charge no shipping above $50. | — |\n| PRC-002 | Ubiquitous | The system shall round to cents. | pricing.test |\n');
  /** File metrics with this many functions. */
  const fm = (functions: number) => ({ loc: 40, comments: 0, functions, cc: 12, maxCc: 12 });
  const index = {
    format: 'codeatlas.index/v1', meta: {},
    nodes: [
      { id: 'docs/ears/pricing.md', kind: 'file', name: 'pricing.md', parent: null, path: 'docs/ears/pricing.md', language: 'md' },
      { id: 'src/pricing.ts', kind: 'file', name: 'pricing.ts', parent: null, path: 'src/pricing.ts', language: 'typescript', fileMetrics: fm(2) },
      { id: 'src/pricing.ts::quote', kind: 'function', name: 'quote', parent: 'src/pricing.ts', path: 'src/pricing.ts', metrics: { cc: 14 }, doc: { text: 'x', summary: 'Price a cart.', description: '', params: [], returns: [], throws: [{ name: 'RangeError', description: 'when the total is negative' }], tags: [] } },
      { id: 'src/api.ts', kind: 'file', name: 'api.ts', parent: null, path: 'src/api.ts', language: 'typescript', fileMetrics: fm(1) },
      { id: 'src/api.ts::getQuote', kind: 'function', name: 'getQuote', parent: 'src/api.ts', path: 'src/api.ts', routes: [{ method: 'GET', path: '/quote' }] },
      { id: 'src/tested.ts', kind: 'file', name: 'tested.ts', parent: null, path: 'src/tested.ts', language: 'typescript', fileMetrics: fm(1) },
      { id: 'src/tested.ts::big', kind: 'function', name: 'big', parent: 'src/tested.ts', path: 'src/tested.ts', metrics: { cc: 30 } },
      { id: 'src/tested.test.ts', kind: 'file', name: 'tested.test.ts', parent: null, path: 'src/tested.test.ts', language: 'typescript', test: true },
    ],
    edges: [{ from: 'src/tested.ts::big', to: 'src/tested.test.ts', relation: 'tested_by', confidence: 'typed', count: 1 }],
  } as never;
  const c = testCandidates(root, index, testReport(root, index), { noHistory: true });
  /** The candidates of one source. */
  const by = (s: string) => c.filter((x) => x.source === s);
  assert.equal(by('requirements').length, 1, 'only the row with nothing in Verified by');
  assert.match(by('requirements')[0].title, /PRC-001/);
  assert.ok(by('docs').some((x) => /quote throws RangeError when the total is negative/.test(x.title)));
  assert.ok(by('complexity').some((x) => x.target.symbol === 'src/pricing.ts::quote'));
  assert.ok(!c.some((x) => x.target.file === 'src/tested.ts'), 'tested code gives no candidate');
  assert.ok(by('entry').some((x) => /GET \/quote/.test(x.title)));
  assert.equal(new Set(c.map((x) => x.id)).size, c.length, 'ids are unique and stable');
  assert.equal(checkScenario(index, { title: 'charges no shipping above $50', target: 'src/pricing.ts' }).ok, true);
  assert.equal(checkScenario(index, { title: 'something about a missing file', target: 'src/nope.ts' }).ok, false);
});

test('scenario, focus and run prompts', async () => {
  const { writeTestsPrompt, runTestsPrompt } = await import('../../src/shared/prompts.js');
  assert.match(writeTestsPrompt([], { scenarios: [{ title: 'free shipping above $50', target: 'web/lib/pricing.ts', given: 'a $60 cart', when: 'quote()', then: 'no shipping' }] }), /1\. free shipping above \$50 — in web\/lib\/pricing\.ts[\s\S]*given a \$60 cart/);
  assert.match(writeTestsPrompt([], { focus: 'discount stacking' }), /"discount stacking"/);
  assert.match(runTestsPrompt('changes'), /uncommitted changes affect[\s\S]*Do not edit any file/);
  assert.match(runTestsPrompt('selection', 'web/lib'), /tests of web\/lib/);
});
