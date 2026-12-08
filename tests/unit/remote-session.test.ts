/*
 * Remote tasks end to end without an AI: a task runs in its own git worktree (outside the repository), the client
 * fetches its patch, applies it to its checkout (three-way, checked first) and reverts it; a patch that no longer
 * applies changes nothing; removing a task removes its worktree. Also the git helpers (worktreeAdd refuses a folder
 * inside the repository).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { execFileSync } from 'child_process';
import { startServe, type TaskRunner } from '../../src/cli/serve.js';
import { RemoteClient, applyTask, revertTask } from '../../src/cli/remote.js';
import { worktreeAdd, applyPatch, patchFiles } from '../../src/main/git.js';
import { tempRepo } from '../fixtures/git-repo.js';

/** A stub agent: edits a file and adds one in the task's worktree. */
const editing: TaskRunner = {
  start: async (t) => {
    fs.writeFileSync(path.join(t.worktree, 'src', 'a.ts'), 'export const a = 2;\n');
    fs.writeFileSync(path.join(t.worktree, 'src', 'b.ts'), 'export const b = 1;\n');
  },
  stop: async () => undefined,
  state: async () => null,
};

test('a worktree must be outside the repository', async () => {
  const root = tempRepo();
  await assert.rejects(worktreeAdd(root, path.join(root, 'wt')), /outside the repository/);
});

test('a remote task runs in a worktree; its patch is applied to the checkout and reverted', { timeout: 60000 }, async () => {
  const root = tempRepo();
  const checkout = tempRepo(); // the developer's clone: same content, its own history
  const cache = fs.mkdtempSync(path.join(os.tmpdir(), 'remote-cache-'));
  const wts = fs.mkdtempSync(path.join(os.tmpdir(), 'remote-wt-'));
  const srv = await startServe({ root, runner: editing, worktrees: wts });
  try {
    const client = new RemoteClient(await RemoteClient.pair(srv.url, srv.auth.newPairing(), { name: 'cli', kind: 'cli' }));
    const t = await client.start('Change a, add b', 'auto');
    assert.ok(t.worktree.startsWith(wts));
    assert.equal(fs.readFileSync(path.join(root, 'src', 'a.ts'), 'utf8'), 'export const a = 1;\n', 'the server checkout is untouched');
    await new Promise((r) => setTimeout(r, 200));
    const d = await client.diff(t.id);
    assert.deepEqual(d.files.sort(), ['src/a.ts', 'src/b.ts']);
    assert.equal((await client.tasks())[0].id, t.id);

    assert.deepEqual((await applyTask(checkout, cache, t.id, d.patch)).sort(), ['src/a.ts', 'src/b.ts']);
    assert.equal(fs.readFileSync(path.join(checkout, 'src', 'a.ts'), 'utf8'), 'export const a = 2;\n');
    assert.ok(fs.existsSync(path.join(checkout, 'src', 'b.ts')));
    await revertTask(checkout, cache, t.id);
    assert.equal(fs.readFileSync(path.join(checkout, 'src', 'a.ts'), 'utf8'), 'export const a = 1;\n');
    assert.ok(!fs.existsSync(path.join(checkout, 'src', 'b.ts')));
    assert.equal(execFileSync('git', ['status', '--porcelain'], { cwd: checkout, encoding: 'utf8' }), '', 'index and files as before');
    await assert.rejects(revertTask(checkout, cache, t.id), /not applied here/);

    // A checkout whose code moved on: the patch does not apply and nothing changes.
    fs.writeFileSync(path.join(checkout, 'src', 'a.ts'), 'export const a = 99;\n');
    await assert.rejects(applyPatch(checkout, d.patch));
    assert.ok(!fs.existsSync(path.join(checkout, 'src', 'b.ts')), 'checked first: no partial apply');

    await client.remove(t.id);
    assert.ok(!fs.existsSync(t.worktree));
    assert.equal((await client.tasks()).length, 0);
  } finally { await srv.close(); }
});

test('patch paths are checked to stay inside the checkout', async () => {
  assert.deepEqual(patchFiles('diff --git a/x.ts b/x.ts\n--- a/x.ts\n+++ b/x.ts\n'), ['x.ts']);
  await assert.rejects(applyPatch(tempRepo(), 'diff --git a/../evil b/../evil\n--- a/../evil\n+++ b/../evil\n@@ -0,0 +1 @@\n+x\n'), /Not a file of this repository/);
});
