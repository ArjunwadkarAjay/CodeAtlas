import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { planTests, splitArgs } from '../../src/main/tests/runner.js';
import { updateAgentFiles } from '../../src/main/store.js';
import { buildPages, renderPages } from '../../src/main/wiki/generate.js';
import type { CodeAtlasIndex } from '../../src/shared/types.js';

const SAMPLE = path.resolve(__dirname, '..', '..', '..', '..', 'examples', 'sample-project');

test('planTests picks the framework per project', () => {
  const jobs = planTests(SAMPLE, [
    { path: 'web/lib/cart.test.ts' },
    { path: 'services/inventory/tests/test_stock.py' },
    { path: 'services/shipping/rates_test.go', tests: ['TestCheapest'] },
  ]);
  assert.deepEqual(jobs.map((j) => j.framework), ['node:test', 'pytest', 'go test']);
  assert.deepEqual(jobs[2].args, ['test', '.', '-run', '^(TestCheapest)$']);
  const custom = planTests(SAMPLE, [{ path: 'web/lib/cart.test.ts' }], { testCommand: 'npx vitest run {files} --reporter "dot"' });
  assert.deepEqual([custom[0].command, ...custom[0].args], ['npx', 'vitest', 'run', 'lib/cart.test.ts', '--reporter', 'dot']);
  assert.deepEqual(splitArgs(`a "b c" 'd'`), ['a', 'b c', 'd']);
});

test('AGENTS.md pointer block is inserted once and refreshed in place', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ca-agents-'));
  fs.writeFileSync(path.join(dir, 'AGENTS.md'), '# Rules\n\nBe nice.\n');
  assert.deepEqual(updateAgentFiles(dir, null, 'auto'), ['AGENTS.md']);
  assert.deepEqual(updateAgentFiles(dir, null, 'auto'), []);
  const text = fs.readFileSync(path.join(dir, 'AGENTS.md'), 'utf8');
  assert.match(text, /^# Rules\n\nBe nice\.\n\n<!-- CODEATLAS:START -->/);
  assert.equal(text.split('CODEATLAS:START').length, 2);
  assert.ok(!fs.existsSync(path.join(dir, 'CLAUDE.md')), 'CLAUDE.md is only refreshed when it exists');
});

test('wiki pages: front matter, anchors that resolve, stable timestamps', () => {
  const idx: CodeAtlasIndex = {
    format: 'codeatlas.index/v1', meta: { name: 'demo' },
    nodes: [
      { id: 'src', kind: 'dir', name: 'src', parent: null, path: 'src' },
      { id: 'src/a.ts', kind: 'file', name: 'a.ts', parent: 'src', path: 'src/a.ts' },
      { id: 'src/a.ts::f', kind: 'function', name: 'f', parent: 'src/a.ts', path: 'src/a.ts', line: 1, endLine: 3, doc: { text: 'Does f.', summary: 'Does f.', description: 'Does f.', params: [], returns: [], throws: [], tags: [] } },
      { id: 'src/a.ts::g', kind: 'function', name: 'g', parent: 'src/a.ts', path: 'src/a.ts', line: 5 },
    ],
    edges: [{ from: 'src/a.ts::g', to: 'src/a.ts::f', relation: 'calls', confidence: 'typed', count: 1 }],
  };
  const pages = buildPages(idx);
  assert.deepEqual([...pages.keys()].sort(), ['code/src.md', 'index.md', 'quickstart.md', 'services.md']);
  const body = pages.get('code/src.md')!.body;
  assert.match(body, /### function f/);
  assert.match(body, /\*\*Called by:\*\* \[g\]\(#function-g\)/);
  assert.match(body, /repo:\/\/src\/a\.ts#L1-L3/);
  const first = renderPages(pages, null, { now: 'T1', generator: 'x' });
  const second = renderPages(pages, first.manifest, { now: 'T2', generator: 'x' });
  assert.equal(second.manifest.pages['code/src.md'].at, 'T1', 'unchanged body keeps generated.at');
  assert.match(first.files.get('index.md')!, /okf_version: "0.2"/);
});
