import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';

const ROOT = path.join(__dirname, '..', '..', '..', '..');

test('every source folder of Code Atlas has a README', () => {
  const dirs = ['scripts', 'src/cli', 'src/core', 'src/main', 'src/main/indexer', 'src/pi', 'src/preload', 'src/renderer/js', 'src/shared', 'rules', 'skills', 'schema', 'tests', 'tests/e2e', 'ide', 'ide/scripts', 'ide/patches', 'ide/extensions/codeatlas', 'ide/extensions/codeatlas/walkthrough', 'ide/parity', 'ide/test'];
  for (const d of dirs) assert.ok(fs.existsSync(path.join(ROOT, d, 'README.md')), `${d}/README.md is missing`);
});
