/* Source control service (src/main/git.ts) on temporary repositories. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { execFileSync } from 'child_process';
import * as g from '../../src/main/git.js';

const hasGit = (() => { try { execFileSync('git', ['--version']); return true; } catch { return false; } })();

/** A temp repository with one commit (LF line endings kept, also on Windows). */
function repo(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-git-'));
  /** Run git in the temp repository. */
  const run = (...a: string[]) => execFileSync('git', a, { cwd: dir });
  run('init', '-q', '-b', 'main');
  run('config', 'core.autocrlf', 'false'); // the files keep LF on Windows too (runners set autocrlf=true globally)
  run('config', 'user.email', 'qa@example.invalid');
  run('config', 'user.name', 'QA');
  fs.mkdirSync(path.join(dir, 'src'));
  fs.writeFileSync(path.join(dir, 'src/a.ts'), 'one\ntwo\nthree\n');
  fs.writeFileSync(path.join(dir, 'README.md'), '# r\n');
  run('add', '-A');
  run('commit', '-q', '-m', 'first');
  return dir;
}

test('status, stage, unstage, commit, log and show', { skip: !hasGit }, async () => {
  const dir = repo();
  fs.writeFileSync(path.join(dir, 'src/a.ts'), 'one\n2\nthree\nfour\n');
  fs.writeFileSync(path.join(dir, 'new.txt'), 'x');
  let st = await g.status(dir);
  assert.equal(st.repo, true);
  assert.equal(st.branch, 'main');
  assert.deepEqual(st.files.map((f) => [f.path, f.work, f.untracked]), [['new.txt', '?', true], ['src/a.ts', 'M', false]]);
  await g.stage(dir, ['src/a.ts']);
  st = await g.status(dir);
  assert.ok(st.files.find((f) => f.path === 'src/a.ts')!.staged);
  assert.equal(await g.show(dir, 'src/a.ts', ':'), 'one\n2\nthree\nfour\n');
  assert.equal(await g.show(dir, 'src/a.ts', 'HEAD'), 'one\ntwo\nthree\n');
  await g.unstage(dir, ['src/a.ts']);
  assert.ok(!(await g.status(dir)).files.find((f) => f.path === 'src/a.ts')!.staged);
  assert.deepEqual(await g.lineMarks(dir, 'src/a.ts'), [{ line: 2, end: 2, kind: 'modified' }, { line: 4, end: 4, kind: 'added' }]);
  await g.stage(dir, ['src/a.ts']);
  const sha = await g.commit(dir, 'second: change a\n\nbody line');
  assert.match(sha, /^[0-9a-f]{7,}$/);
  const log = await g.log(dir, { file: 'src/a.ts' });
  assert.deepEqual(log.map((c) => c.subject), ['second: change a', 'first']);
  const cf = await g.commitFile(dir, log[0].sha, 'src/a.ts');
  assert.equal(cf.before, 'one\ntwo\nthree\n');
  await assert.rejects(g.commit(dir, '  '), /message/);
});

test('discard restores tracked files and deletes new ones', { skip: !hasGit }, async () => {
  const dir = repo();
  fs.writeFileSync(path.join(dir, 'src/a.ts'), 'changed\n');
  fs.writeFileSync(path.join(dir, 'new.txt'), 'x');
  fs.writeFileSync(path.join(dir, 'added.txt'), 'y');
  await g.stage(dir, ['added.txt']);
  await g.discard(dir, ['src/a.ts', 'new.txt', 'added.txt']);
  assert.equal(fs.readFileSync(path.join(dir, 'src/a.ts'), 'utf8'), 'one\ntwo\nthree\n');
  assert.ok(!fs.existsSync(path.join(dir, 'new.txt')));
  assert.ok(!fs.existsSync(path.join(dir, 'added.txt')));
  assert.equal((await g.status(dir)).files.length, 0);
});

test('branches: create, switch, refuse bad names', { skip: !hasGit }, async () => {
  const dir = repo();
  await g.createBranch(dir, 'feature/x');
  assert.equal((await g.status(dir)).branch, 'feature/x');
  assert.deepEqual((await g.branches(dir)).map((b) => [b.name, b.current]).sort(), [['feature/x', true], ['main', false]]);
  await g.checkout(dir, 'main');
  assert.equal((await g.status(dir)).branch, 'main');
  await assert.rejects(g.createBranch(dir, '-bad'), /valid branch/);
  await assert.rejects(g.createBranch(dir, 'a..b'), /valid branch/);
  await assert.rejects(g.checkout(dir, 'nope'), /No branch/);
  await assert.rejects(g.push(dir), /no remote/);
});

test('paths are confined and a sub-folder works as the root', { skip: !hasGit }, async () => {
  const dir = repo();
  assert.throws(() => g.checkPaths(dir, ['../x']), /Not a file/);
  assert.throws(() => g.checkPaths(dir, ['/etc/passwd']), /Not a file/);
  assert.throws(() => g.checkPaths(dir, ['.git/config']), /Not a file/);
  assert.throws(() => g.checkPaths(dir, []), /No files/);
  await assert.rejects(g.show(dir, 'src/a.ts', 'HEAD; rm -rf'), /revision/);
  fs.writeFileSync(path.join(dir, 'src/a.ts'), 'x\n');
  fs.writeFileSync(path.join(dir, 'README.md'), 'changed\n');
  const sub = path.join(dir, 'src');
  const st = await g.status(sub);
  assert.deepEqual(st.files.map((f) => f.path), ['a.ts'], 'only the opened folder, with paths relative to it');
  await g.stage(sub, ['a.ts']);
  assert.ok((await g.status(sub)).files[0].staged);
  assert.equal(await g.show(sub, 'a.ts'), 'one\ntwo\nthree\n');
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-nogit-'));
  assert.equal((await g.status(outside)).repo, false);
});
