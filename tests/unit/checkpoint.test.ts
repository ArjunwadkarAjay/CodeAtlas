/*
 * Git checkpoints around an agent turn: a file the agent writes directly (not through the app) is found and
 * snapshotted (and the docs check pairs it with its HEAD text) however the repository path is spelled — here through a symlink, the way macOS temp folders
 * (/var → /private/var) and Windows short paths (RUNNER~1) differ from what git reports.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { execFileSync } from 'child_process';
import { beginTurn, endTurn } from '../../src/main/checkpoint.js';
import { pairs } from '../../src/main/docscheck.js';

const hasGit = (() => { try { execFileSync('git', ['--version']); return true; } catch { return false; } })();

/** A committed repository with lib/a.ts, and a symlink to it (null when symlinks are not allowed). */
function repoWithLink(): { real: string; link: string | null } {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'ca-cp-'));
  const real = path.join(base, 'repo');
  fs.mkdirSync(path.join(real, 'lib'), { recursive: true });
  fs.writeFileSync(path.join(real, 'lib', 'a.ts'), 'export const a = 1;\n');
  /** Run git in the repository. */
  const g = (...a: string[]) => execFileSync('git', a, { cwd: real, stdio: 'pipe' });
  g('init', '-q'); g('add', '-A'); g('-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'init');
  const link = path.join(base, 'link');
  try { fs.symlinkSync(real, link, 'dir'); return { real, link }; } catch { return { real, link: null }; }
}

test('a direct write is snapshotted when the repository is opened through a symlinked path', { skip: !hasGit && 'git not installed' }, async (t) => {
  const { link } = repoWithLink();
  if (!link) { t.skip('symlinks not allowed here'); return; }
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'ca-cp-out-'));
  const turn = await beginTurn(link);
  assert.ok(turn, 'the folder is in a git repository');
  fs.writeFileSync(path.join(link, 'lib', 'new.ts'), 'export const x = 1;\n'); // the agent's shell, not the app
  fs.writeFileSync(path.join(link, 'lib', 'a.ts'), 'export const a = 2;\n');
  const changed = (await endTurn(link, out, turn!)).sort();
  assert.deepEqual(changed, ['lib/a.ts', 'lib/new.ts']);
});

test('the same works on the real path', { skip: !hasGit && 'git not installed' }, async () => {
  const { real } = repoWithLink();
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'ca-cp-out-'));
  const turn = await beginTurn(real);
  fs.writeFileSync(path.join(real, 'lib', 'new.ts'), 'export const x = 1;\n');
  assert.deepEqual(await endTurn(real, out, turn!), ['lib/new.ts']);
});

test('the docs check pairs changed files with their HEAD text through a symlinked repository path', { skip: !hasGit && 'git not installed' }, async (t) => {
  const { link } = repoWithLink();
  if (!link) { t.skip('symlinks not allowed here'); return; }
  fs.writeFileSync(path.join(link, 'lib', 'a.ts'), 'export const a = 2;\n');
  fs.writeFileSync(path.join(link, 'lib', 'new.ts'), 'export const x = 1;\n');
  const got = (await pairs(link, { git: 'HEAD' })).sort((x, y) => x.file.localeCompare(y.file));
  assert.deepEqual(got, [{ file: 'lib/a.ts', before: 'export const a = 1;\n' }, { file: 'lib/new.ts', before: null }]);
});
