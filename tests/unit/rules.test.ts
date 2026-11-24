import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { execFileSync } from 'child_process';
import { listTree } from '../../src/main/indexer/tree.js';
import { scanProject } from '../../src/main/rules.js';
import { indexProject } from '../../src/main/indexer/project.js';
import { createModel as buildModel } from '../../src/shared/model.js';
import { findingBadges, filterFindings, findingsUnder } from '../../src/shared/aggregate.js';
import { searchProject } from '../../src/main/patterns.js';

function tmp(files: Record<string, string>): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-rules-'));
  for (const [rel, body] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), body);
  }
  return dir;
}

const hasGit = (() => { try { execFileSync('git', ['--version']); return true; } catch { return false; } })();

test('listTree shows every non-ignored file and folder (git)', { skip: !hasGit }, async () => {
  const dir = tmp({
    '.gitignore': 'dist/\n*.log\n',
    'src/a.ts': 'export const a = 1;\n',
    'src/nested/.gitignore': 'secret.txt\n',
    'src/nested/secret.txt': 'x',
    'src/nested/keep.md': '# keep',
    'dist/out.js': '',
    'build/notes.txt': 'shown: not ignored',
    'node_modules/x/index.js': '',
    'debug.log': '',
    'assets/logo.png': 'PNG',
  });
  fs.mkdirSync(path.join(dir, 'empty-folder'));
  fs.writeFileSync(path.join(dir, '.git-info-excluded'), '');
  execFileSync('git', ['init', '-q'], { cwd: dir });
  fs.appendFileSync(path.join(dir, '.git', 'info', 'exclude'), '.git-info-excluded\n');
  const t = await listTree(dir, { showHidden: true });
  for (const f of ['src/a.ts', 'src/nested/keep.md', 'build/notes.txt', 'node_modules/x/index.js', 'assets/logo.png', '.gitignore']) assert.ok(t.files.includes(f), `missing ${f}`);
  for (const f of ['dist/out.js', 'debug.log', 'src/nested/secret.txt', '.git-info-excluded']) assert.ok(!t.files.includes(f), `should be ignored: ${f}`);
  assert.ok(t.dirs.includes('empty-folder'), 'empty folders are listed');
  assert.ok(!t.dirs.includes('dist'));
  assert.ok(!t.files.some((f) => f.startsWith('.git/')));
});

test('dotfiles are hidden by default and shown with showHidden', async () => {
  const dir = tmp({ '.gitignore': 'x\n', '.npmignore': 'y\n', '.github/workflows/ci.yml': 'on: push\n', 'src/.env.example': 'A=1\n', 'src/a.ts': 'export {};\n' });
  const hidden = await listTree(dir);
  assert.deepEqual(hidden.files, ['src/a.ts']);
  assert.ok(!hidden.dirs.includes('.github'));
  const shown = await listTree(dir, { showHidden: true });
  for (const f of ['.gitignore', '.npmignore', '.github/workflows/ci.yml', 'src/.env.example']) assert.ok(shown.files.includes(f), f);
});

test('tracked files matched by .gitignore are hidden; symlinked roots still work', { skip: !hasGit }, async () => {
  const dir = tmp({ 'src/a.ts': 'export {};\n', 'dist/bundle.js': '//\n', 'package-lock.json': '{}' });
  const git = (...a: string[]) => execFileSync('git', a, { cwd: dir });
  git('init', '-q'); git('add', '-A'); git('-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'x');
  fs.writeFileSync(path.join(dir, '.gitignore'), 'dist/\npackage-lock.json\n');
  const t = await listTree(dir);
  assert.deepEqual(t.files, ['src/a.ts'], 'committed-then-ignored files are hidden');
  const link = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-link-')), 'repo');
  fs.symlinkSync(dir, link, 'dir');
  assert.deepEqual((await listTree(link)).files, ['src/a.ts'], 'opening through a symlink');
  assert.deepEqual((await listTree(path.join(link, 'src'))).files, ['a.ts'], 'sub-folder of a repo opened through a symlink');
});

test('listTree honours .gitignore without git', async () => {
  const dir = tmp({ '.gitignore': 'tmp/\n', 'tmp/a.txt': '', 'lib/b.py': 'x = 1\n', 'lib/.gitignore': '*.bak\n', 'lib/c.bak': '' });
  const t = await listTree(dir);
  assert.ok(t.files.includes('lib/b.py'));
  assert.ok(!t.files.includes('tmp/a.txt'));
  assert.ok(!t.files.includes('lib/c.bak'));
});

const DOCS_FIXTURE = {
  'a.ts': '/** File doc. */\n/** Documented. */\nexport function a() {}\nexport function b() {}\nclass C { n() {} }\nconst arrow = () => 1;\nfunction _hidden() {}\n',
  'a.py': '"""Module."""\n\ndef f():\n    """Doc."""\n\ndef g():\n    pass\n\ndef _private():\n    pass\n',
  'a.go': '// Package a does things.\npackage a\n\n// F is documented.\nfunc F() {}\nfunc G() {}\nfunc lower() {}\n',
  'A.java': '/** A. */\npublic class A {\n  /** ok */\n  public void d() {}\n  public void m() {}\n}\n',
};

test('docs rules flag undocumented symbols only (TS, Python, Go, Java)', async () => {
  const dir = tmp(DOCS_FIXTURE);
  const r = await scanProject(dir, { docs: 'on' });
  assert.deepEqual(r.errors, []);
  const names = (file: string) => r.findings.filter((f) => f.file === file && f.category === 'docs').map((f) => f.message.split(': ').pop()).sort();
  assert.deepEqual(names('a.ts'), ['C', '_hidden', 'arrow', 'b', 'n']);
  assert.deepEqual(names('a.py'), ['_private', 'g']);
  assert.ok(names('a.go').includes('G') && !names('a.go').includes('F'));
  assert.deepEqual(names('A.java'), ['m']);
  const pub = await scanProject(dir, { docs: 'public' });
  const pubPy = pub.findings.filter((f) => f.file === 'a.py').map((f) => f.message);
  assert.ok(!pubPy.some((m) => m.includes('_private')), 'public mode skips _private');
  const off = await scanProject(dir, { docs: 'off' });
  assert.equal(off.findings.filter((f) => f.category === 'docs').length, 0);
});

test('a broken rule is reported and the other rules still run', async () => {
  const dir = tmp({ 'a.py': 'print(1)\n', 'codeatlas/rules/bad.yml': 'id: bad\nlanguage: Python\nrule: { kind: no_such_kind_here }\n---\nid: ok\nlanguage: Python\nmessage: print\nrule: { pattern: print($A) }\n' });
  const r = await scanProject(dir, { docs: 'off' });
  assert.ok(r.errors.some((e) => e.includes('bad')), JSON.stringify(r.errors));
  assert.ok(r.findings.some((f) => f.rule === 'ok'));
});

test('indexing attaches findings, adds fallback docs findings and badges roll up', async () => {
  const dir = tmp({ ...DOCS_FIXTURE, 'lib.rb': '# Doc\ndef documented; end\n\ndef bare\nend\n', 'a_test.go': 'package a\n\nfunc TestX() {}\n' });
  const index = await indexProject(dir, { incremental: false, docs: 'on' });
  const docs = (index.findings || []).filter((f) => f.category === 'docs');
  assert.ok(docs.some((f) => f.node === 'a.ts::b'), 'finding attached to its symbol');
  assert.ok(docs.some((f) => f.node === 'a.ts::C') && docs.some((f) => f.node === 'a.ts::C.n'), 'class and method on one line get their own findings');
  assert.ok(docs.some((f) => f.rule === 'docs-missing' && f.node === 'lib.rb::bare'), 'fallback covers languages without docs rules');
  assert.ok(!docs.some((f) => f.node === 'lib.rb::documented'));
  assert.ok(!docs.some((f) => (f.node || '').includes('TestX')), 'tests are not flagged');
  const rb = docs.filter((f) => f.file === 'lib.rb');
  if (rb.length) assert.ok(rb.every((f) => f.rule === 'docs-missing' || f.rule.startsWith('docs-')));
  const model = buildModel(index);
  const visible = filterFindings(index.findings, { hiddenCategories: new Set(['rules']) });
  const badges = findingBadges(model, ['a.ts', 'a.py'], visible);
  assert.equal(badges.get('a.ts')!.docs, docs.filter((f) => f.file === 'a.ts').length);
  assert.ok(findingsUnder(model, 'a.ts::C', visible).some((f) => f.node === 'a.ts::C.n'));
  assert.equal(filterFindings(index.findings, { hiddenCategories: new Set(['docs']) }).filter((f) => f.category === 'docs').length, 0);
});

test('pattern search and rewrite preview', async () => {
  const dir = tmp({ 'm.ts': 'export function f(c: number) { return (c / 100).toFixed(2); }\n' });
  const r = await searchProject(dir, { pattern: '($A / $B).toFixed($N)', lang: 'ts', rewrite: 'formatCents($A)' });
  assert.equal(r.matches.length, 1);
  assert.equal(r.matches[0].vars.A, 'c');
  assert.match(r.rewrites![0].diff, /\+.*formatCents\(c\)/);
  assert.match(fs.readFileSync(path.join(dir, 'm.ts'), 'utf8'), /toFixed/, 'preview does not write');
});

test('everything can be shown: git-ignored entries are listed (folders not expanded) and other ignore files can hide', { skip: !hasGit }, async () => {
  const dir = tmp({ '.gitignore': 'dist/\n*.log\n', '.dockerignore': 'docs/\n', 'src/a.ts': 'export {};\n', 'dist/out.js': '//\n', 'debug.log': 'x', 'docs/guide.md': '# g\n' });
  execFileSync('git', ['init', '-q'], { cwd: dir });
  const all = await listTree(dir, { showHidden: true, hideGitIgnored: false });
  for (const f of ['src/a.ts', 'debug.log', '.gitignore', 'docs/guide.md']) assert.ok(all.files.includes(f), f);
  assert.ok(all.dirs.includes('dist') && !all.files.includes('dist/out.js'), 'ignored folder listed, not expanded');
  assert.ok(all.ignored.has('dist') && all.ignored.has('debug.log') && !all.ignored.has('src/a.ts'));
  const other = await listTree(dir, { showHidden: true, hideGitIgnored: false, hideOtherIgnored: true, ignoreFiles: ['.dockerignore'] });
  assert.ok(!other.files.includes('docs/guide.md') && !other.dirs.includes('docs'), 'other ignore files hide');
  const git = await listTree(dir, { showHidden: true, hideGitIgnored: true });
  assert.ok(!git.dirs.includes('dist') && !git.files.includes('debug.log'));
});
