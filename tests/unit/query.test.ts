import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { validateQuery, ruleFile, saveRule } from '../../src/main/query.js';

function repo(): string {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'ca-query-'));
  fs.writeFileSync(path.join(d, 'a.ts'), 'export async function load(u: string) { const r = await fetch(u); return r.json(); }\n');
  return d;
}

test('a tested pattern is accepted with its match count', async () => {
  const d = repo();
  const r = await validateQuery(d, { kind: 'pattern', lang: 'TypeScript', pattern: 'fetch($URL)', explanation: 'Calls to fetch.' });
  assert.deepEqual(r, { ok: true, matches: 1, files: 1 });
});

test('bad submissions are rejected with a reason the agent can act on', async () => {
  const d = repo();
  const noLang = await validateQuery(d, { kind: 'pattern', pattern: 'fetch($URL)', explanation: 'x' });
  assert.equal(noLang.ok, false);
  const badYaml = await validateQuery(d, { kind: 'rule', rule: 'id: x\nlanguage: TypeScript\n', explanation: 'x' });
  assert.equal(badYaml.ok, false);
  assert.match((badYaml as { error: string }).error, /rule/i);
  const noExplain = await validateQuery(d, { kind: 'pattern', lang: 'TypeScript', pattern: 'fetch($URL)', explanation: '' });
  assert.equal(noExplain.ok, false);
  const broken = await validateQuery(d, { kind: 'pattern', lang: 'TypeScript', pattern: 'fetch((', explanation: 'x' });
  assert.equal(broken.ok, false);
});

test('a rule is accepted and saved only when it does not exist yet', async () => {
  const d = repo();
  const rule = 'id: fetch-call\nlanguage: TypeScript\nseverity: warning\nmessage: "fetch call"\nrule:\n  pattern: fetch($URL)\n';
  const r = await validateQuery(d, { kind: 'rule', rule, explanation: 'Flags fetch.' });
  assert.equal(r.ok && r.matches, 1);
  const f = ruleFile({ kind: 'rule', rule }, 'ignored');
  assert.equal(f.id, 'fetch-call');
  assert.equal(saveRule(d, f.id, f.yaml), 'codeatlas/rules/fetch-call.yml');
  assert.throws(() => saveRule(d, f.id, f.yaml), /already exists/);
  assert.throws(() => saveRule(d, '../evil', 'x'), /rule id/);
});

test('a pattern is wrapped into a rule with message and fix', () => {
  const f = ruleFile({ kind: 'pattern', lang: 'TypeScript', pattern: 'console.log($X)', rewrite: 'logger.debug($X)', explanation: 'Use the logger.' }, 'no-console');
  assert.match(f.yaml, /^id: no-console/);
  assert.match(f.yaml, /message: "Use the logger\."/);
  assert.match(f.yaml, /fix: \|\n  logger\.debug\(\$X\)/);
});
