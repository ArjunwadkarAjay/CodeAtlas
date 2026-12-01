/* The standards check: findings a change introduces, by the ast-grep rules (main/standards.ts) and design.yml (shared/verify.ts). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { checkStandards } from '../../src/main/standards.js';
import { introduced, designDelta } from '../../src/shared/verify.js';
import { DEFAULT_THRESHOLDS } from '../../src/shared/design.js';
import type { CodeAtlasIndex, Finding } from '../../src/shared/types.js';

process.env.CODEATLAS_CACHE_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-std-cache-'));

/** A finding for the comparison tests. */
const f = (rule: string, file: string, text: string, line = 1): Finding => ({ rule, file, line, endLine: line, severity: 'warning', message: rule, text });

test('introduced: only what the change adds, whatever the lines; a second copy counts', () => {
  const before = [f('r1', 'a.ts', 'catch (e) {}', 3)];
  const after = [f('r1', 'a.ts', 'catch (e)   {}', 9), f('r1', 'a.ts', 'catch (x) {}', 12), f('r2', 'b.ts', 'any', 1)];
  assert.deepEqual(introduced(before, after).map((x) => `${x.rule}@${x.line}`), ['r1@12', 'r2@1']);
  assert.equal(introduced(after, after).length, 0);
});

test('checkStandards: the rules run on texts that are not on disk; old findings do not count; nothing is written', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-std-'));
  fs.writeFileSync(path.join(root, 'a.ts'), 'unchanged on disk\n');
  const before = 'export function f() {\n  try { g(); } catch (e) {}\n}\n';
  const after = before + 'export function h() {\n  try { g(); } catch (err) {}\n}\n';
  const r = await checkStandards(root, [{ file: 'a.ts', before, after }, { file: 'new.ts', before: null, after: 'try { x(); } catch (e) {}\n' }, { file: 'same.ts', before: 'x', after: 'x' }]);
  assert.equal(r.files, 2, 'unchanged files are skipped');
  const got = r.findings.filter((x) => x.rule === 'design-empty-catch').map((x) => `${x.file}:${x.line}`).sort();
  assert.deepEqual(got, ['a.ts:5', 'new.ts:1']);
  assert.ok(r.rules > 10);
  assert.ok(!r.findings.some((x) => x.category === 'docs'), 'docs are left to the docs check');
  assert.equal(fs.readFileSync(path.join(root, 'a.ts'), 'utf8'), 'unchanged on disk\n');
  assert.deepEqual(fs.readdirSync(root), ['a.ts']);
});

test('designDelta: a new dependency against design.yml layers is new; an existing violation is not', () => {
  /** A graph node at a path. */
  const node = (id: string, kind = 'file') => ({ id, kind, name: id, path: id.split('::')[0], line: 1, endLine: 5 });
  const base: CodeAtlasIndex = {
    format: 'codeatlas.index/v1', generator: { name: 't', version: '1' }, root: '/r', createdAt: '', languages: [], findings: [],
    nodes: [node('ui/view.ts'), node('ui/old.ts'), node('data/db.ts'), node('ui'), node('data')].map((n) => ({ ...n, kind: n.id.includes('.') ? 'file' : 'dir' })),
    edges: [{ from: 'ui/view.ts', to: 'data/db.ts', relation: 'imports', confidence: 'typed' }, { from: 'data/db.ts', to: 'ui/old.ts', relation: 'imports', confidence: 'typed' }],
  } as unknown as CodeAtlasIndex;
  const after = { ...base, edges: [...base.edges, { from: 'data/db.ts', to: 'ui/view.ts', relation: 'imports', confidence: 'typed' }] } as CodeAtlasIndex;
  const cfg = { layers: [{ name: 'ui', paths: ['ui/**'] }, { name: 'data', paths: ['data/**'] }], thresholds: DEFAULT_THRESHOLDS, ignore: [] };
  const fresh = designDelta(base, after, cfg);
  assert.ok(fresh.some((x) => x.rule === 'design-layer' && x.message.includes('view.ts')), JSON.stringify(fresh.map((x) => x.message)));
  assert.ok(!fresh.some((x) => x.rule === 'design-layer' && x.message.includes('old.ts')), 'the violation that was already there is not new');
  assert.equal(designDelta(base, base, cfg).length, 0);
});
