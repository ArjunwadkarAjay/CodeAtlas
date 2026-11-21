'use strict';
/*
 * Detect test frameworks and run the tests affected by a change.
 *
 * Test files are grouped by their nearest project manifest (package.json,
 * pyproject.toml / setup.cfg / pytest.ini, go.mod, Cargo.toml, gradle, pom).
 * Commands are spawned without a shell, with argument arrays only. The
 * command template comes from detection or the user's settings, never from
 * proposal content.
 */
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const isWin = process.platform === 'win32';
const npx = isWin ? 'npx.cmd' : 'npx';

const MANIFESTS = ['package.json', 'pyproject.toml', 'setup.cfg', 'pytest.ini', 'tox.ini', 'setup.py', 'go.mod', 'Cargo.toml', 'build.gradle', 'build.gradle.kts', 'pom.xml', 'Gemfile', 'mix.exs'];

function exists(p) { try { fs.accessSync(p); return true; } catch (_) { return false; } }

/** Nearest directory (from the file up to root) containing a manifest. */
function projectDirOf(root, relFile) {
  let dir = path.dirname(path.join(root, relFile));
  const top = path.resolve(root);
  for (;;) {
    for (const m of MANIFESTS) if (exists(path.join(dir, m))) return { dir, manifest: m };
    if (path.resolve(dir) === top) break;
    const up = path.dirname(dir);
    if (up === dir) break;
    dir = up;
  }
  return { dir: top, manifest: null };
}

function readJSON(p) { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch (_) { return null; } }

function detectNode(dir) {
  const pkg = readJSON(path.join(dir, 'package.json')) || {};
  const deps = Object.assign({}, pkg.dependencies, pkg.devDependencies);
  const script = (pkg.scripts && pkg.scripts.test) || '';
  if (deps.vitest || /\bvitest\b/.test(script)) return { framework: 'vitest', cmd: [npx, 'vitest', 'run'] };
  if (deps.jest || /\bjest\b/.test(script)) return { framework: 'jest', cmd: [npx, 'jest'] };
  if (deps.mocha || /\bmocha\b/.test(script)) return { framework: 'mocha', cmd: [npx, 'mocha'] };
  if (deps['@playwright/test'] && /playwright/.test(script)) return { framework: 'playwright', cmd: [npx, 'playwright', 'test', '--trace', 'off'] };
  return { framework: 'node:test', cmd: [process.versions.electron ? (isWin ? 'node.exe' : 'node') : process.execPath, '--test'] };
}

/**
 * Plan the jobs to run the given test files.
 * @param {string} root repository root
 * @param {{path:string, tests?:string[]}[]} testFiles repo-relative test files (+ test function names)
 * @param {{testCommand?:string}} [settings] `testCommand` template, e.g. "npm test -- {files}"
 */
function planTests(root, testFiles, settings) {
  const groups = new Map();
  for (const tf of testFiles) {
    const { dir, manifest } = projectDirOf(root, tf.path);
    if (!groups.has(dir)) groups.set(dir, { dir, manifest, files: [], tests: [] });
    const g = groups.get(dir);
    g.files.push(path.relative(dir, path.join(root, tf.path)).split(path.sep).join('/'));
    for (const t of tf.tests || []) g.tests.push(t);
  }
  const jobs = [];
  for (const g of groups.values()) {
    const custom = settings && settings.testCommand && settings.testCommand.trim();
    if (custom) {
      const parts = splitArgs(custom);
      const args = [];
      for (const p of parts) {
        if (p === '{files}') args.push(...g.files);
        else if (p === '{tests}') args.push(...g.tests);
        else args.push(p);
      }
      jobs.push({ cwd: g.dir, framework: 'custom', command: args[0], args: args.slice(1), files: g.files });
      continue;
    }
    const m = g.manifest || '';
    if (m === 'go.mod') {
      const pkgs = [...new Set(g.files.map((f) => './' + path.posix.dirname(f)))].map((d) => (d === './.' ? '.' : d));
      const args = ['test', ...pkgs];
      if (g.tests.length) args.push('-run', '^(' + [...new Set(g.tests)].map(escapeRe).join('|') + ')$');
      jobs.push({ cwd: g.dir, framework: 'go test', command: 'go', args, files: g.files });
    } else if (m === 'Cargo.toml') {
      const args = ['test'];
      if (g.tests.length === 1) args.push(g.tests[0]);
      jobs.push({ cwd: g.dir, framework: 'cargo test', command: 'cargo', args, files: g.files });
    } else if (/^(pyproject\.toml|setup\.cfg|pytest\.ini|tox\.ini|setup\.py)$/.test(m) || g.files.every((f) => f.endsWith('.py'))) {
      const py = isWin ? 'python' : 'python3';
      jobs.push({ cwd: g.dir, framework: 'pytest', command: py, args: ['-m', 'pytest', '-q', ...g.files], files: g.files });
    } else if (m === 'package.json' || g.files.every((f) => /\.(m|c)?[jt]sx?$/.test(f))) {
      const d = detectNode(g.dir);
      jobs.push({ cwd: g.dir, framework: d.framework, command: d.cmd[0], args: [...d.cmd.slice(1), ...g.files], files: g.files });
    } else if (/build\.gradle/.test(m)) {
      const gradlew = path.join(g.dir, isWin ? 'gradlew.bat' : 'gradlew');
      const classes = g.files.map((f) => path.basename(f).replace(/\.\w+$/, ''));
      jobs.push({ cwd: g.dir, framework: 'gradle', command: exists(gradlew) ? gradlew : 'gradle', args: ['test', ...classes.flatMap((c) => ['--tests', '*' + c])], files: g.files });
    } else if (m === 'pom.xml') {
      const classes = g.files.map((f) => path.basename(f).replace(/\.\w+$/, ''));
      jobs.push({ cwd: g.dir, framework: 'maven', command: 'mvn', args: ['-q', 'test', '-Dtest=' + classes.join(',')], files: g.files });
    } else if (m === 'Gemfile') {
      const rspec = g.files.some((f) => f.endsWith('_spec.rb'));
      jobs.push({ cwd: g.dir, framework: rspec ? 'rspec' : 'minitest', command: 'bundle', args: rspec ? ['exec', 'rspec', ...g.files] : ['exec', 'ruby', '-Itest', ...g.files], files: g.files });
    } else if (m === 'mix.exs') {
      jobs.push({ cwd: g.dir, framework: 'mix test', command: 'mix', args: ['test', ...g.files], files: g.files });
    } else {
      jobs.push({ cwd: g.dir, framework: 'unknown', command: null, args: [], files: g.files, error: 'Could not detect a test framework — set a test command in Settings (use {files}).' });
    }
  }
  for (const j of jobs) j.display = j.command ? [j.command, ...j.args].map(quoteForDisplay).join(' ') : '(no command)';
  return jobs;
}

function escapeRe(s) { return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

function quoteForDisplay(a) { return /[\s"'$`|&;<>()]/.test(a) ? JSON.stringify(a) : a; }

/** Split a command template into args, honouring simple quotes. */
function splitArgs(s) {
  const out = [];
  let cur = '', q = null, has = false;
  for (const ch of s) {
    if (q) { if (ch === q) q = null; else cur += ch; continue; }
    if (ch === '"' || ch === "'") { q = ch; has = true; continue; }
    if (/\s/.test(ch)) { if (cur || has) { out.push(cur); cur = ''; has = false; } continue; }
    cur += ch;
  }
  if (cur || has) out.push(cur);
  return out;
}

/** Spawn the jobs one after another, streaming output. Returns a controller with cancel(). */
function runJobs(jobs, handlers) {
  const h = handlers || {};
  let child = null;
  let cancelled = false;
  const results = [];
  const done = (async () => {
    for (let i = 0; i < jobs.length; i++) {
      const j = jobs[i];
      if (cancelled) { results.push({ index: i, exitCode: null, cancelled: true }); continue; }
      if (!j.command) { h.onOutput && h.onOutput(i, 'stderr', (j.error || 'No command') + '\n'); results.push({ index: i, exitCode: null, error: j.error }); continue; }
      h.onStart && h.onStart(i, j);
      const started = Date.now();
      const code = await new Promise((resolve) => {
        try {
          child = spawn(j.command, j.args, { cwd: j.cwd, windowsHide: true, env: Object.assign({}, process.env, { FORCE_COLOR: '0', CI: '1' }) });
        } catch (err) {
          h.onOutput && h.onOutput(i, 'stderr', String(err.message) + '\n');
          return resolve(-1);
        }
        child.stdout.on('data', (d) => h.onOutput && h.onOutput(i, 'stdout', d.toString()));
        child.stderr.on('data', (d) => h.onOutput && h.onOutput(i, 'stderr', d.toString()));
        child.on('error', (err) => { h.onOutput && h.onOutput(i, 'stderr', `${err.message}\n`); resolve(-1); });
        child.on('close', (c) => resolve(c == null ? -1 : c));
      });
      child = null;
      const r = { index: i, exitCode: code, cancelled, durationMs: Date.now() - started };
      results.push(r);
      h.onJobDone && h.onJobDone(i, r);
    }
    return results;
  })();
  return {
    done,
    cancel() { cancelled = true; if (child) { try { child.kill(); } catch (_) { /* gone */ } } },
  };
}

module.exports = { planTests, runJobs, projectDirOf, splitArgs };
