import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { planTests, splitArgs } from '../../src/main/tests/runner.js';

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
