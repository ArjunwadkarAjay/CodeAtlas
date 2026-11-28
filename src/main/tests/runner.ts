/*
 * Detect test frameworks and run the tests affected by a change.
 *
 * Test files are grouped by their nearest project manifest (package.json,
 * pyproject.toml / setup.cfg / pytest.ini, go.mod, Cargo.toml, gradle, pom).
 * Commands are spawned without a shell, with argument arrays only. The
 * command template comes from detection or the user's settings, never from
 * proposal content.
 */
import * as fs from 'fs';
import * as path from 'path';
import { spawn, type ChildProcess } from 'child_process';

const isWin = process.platform === 'win32';
const npx = isWin ? 'npx.cmd' : 'npx';
const MANIFESTS = ['package.json', 'pyproject.toml', 'setup.cfg', 'pytest.ini', 'tox.ini', 'setup.py', 'go.mod', 'Cargo.toml', 'build.gradle', 'build.gradle.kts', 'pom.xml', 'Gemfile', 'mix.exs'];

export interface TestFile { path: string; tests?: string[] }
export interface TestJob { cwd: string; framework: string; command: string | null; args: string[]; files: string[]; display: string; error?: string }
export interface JobResult { index: number; exitCode: number | null; cancelled?: boolean; durationMs?: number; error?: string }

const exists = (p: string) => { try { fs.accessSync(p); return true; } catch { return false; } };

/** Nearest directory (from the file up to root) containing a manifest. */
export function projectDirOf(root: string, relFile: string): { dir: string; manifest: string | null } {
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

/** The test framework of a Node project (vitest, jest, mocha, playwright, else node:test) and the command that runs it. */
export function detectNode(dir: string): { framework: string; cmd: string[] } {
  let pkg: { dependencies?: Record<string, string>; devDependencies?: Record<string, string>; scripts?: Record<string, string> } = {};
  try { pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')); } catch { /* none */ }
  const deps = { ...pkg.dependencies, ...pkg.devDependencies };
  const script = (pkg.scripts && pkg.scripts.test) || '';
  if (deps.vitest || /\bvitest\b/.test(script)) return { framework: 'vitest', cmd: [npx, 'vitest', 'run'] };
  if (deps.jest || /\bjest\b/.test(script)) return { framework: 'jest', cmd: [npx, 'jest'] };
  if (deps.mocha || /\bmocha\b/.test(script)) return { framework: 'mocha', cmd: [npx, 'mocha'] };
  if (deps['@playwright/test'] && /playwright/.test(script)) return { framework: 'playwright', cmd: [npx, 'playwright', 'test', '--trace', 'off'] };
  // Electron's execPath is the app, not node.
  return { framework: 'node:test', cmd: [process.versions.electron ? (isWin ? 'node.exe' : 'node') : process.execPath, '--test'] };
}

const escapeRe = (s: string) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const quoteForDisplay = (a: string) => (/[\s"'$`|&;<>()]/.test(a) ? JSON.stringify(a) : a);

/** Split a command template into args, honouring simple quotes. */
export function splitArgs(s: string): string[] {
  const out: string[] = [];
  let cur = '', q: string | null = null, has = false;
  for (const ch of s) {
    if (q) { if (ch === q) q = null; else cur += ch; continue; }
    if (ch === '"' || ch === "'") { q = ch; has = true; continue; }
    if (/\s/.test(ch)) { if (cur || has) { out.push(cur); cur = ''; has = false; } continue; }
    cur += ch;
  }
  if (cur || has) out.push(cur);
  return out;
}

/**
 * Plan the jobs to run the given test files.
 * @param settings.testCommand optional template, e.g. "npm test -- {files}"
 */
export function planTests(root: string, testFiles: TestFile[], settings?: { testCommand?: string }): TestJob[] {
  const groups = new Map<string, { dir: string; manifest: string | null; files: string[]; tests: string[] }>();
  for (const tf of testFiles) {
    const { dir, manifest } = projectDirOf(root, tf.path);
    if (!groups.has(dir)) groups.set(dir, { dir, manifest, files: [], tests: [] });
    const g = groups.get(dir)!;
    g.files.push(path.relative(dir, path.join(root, tf.path)).split(path.sep).join('/'));
    for (const t of tf.tests || []) g.tests.push(t);
  }
  const jobs: Omit<TestJob, 'display'>[] = [];
  for (const g of groups.values()) {
    const custom = settings && settings.testCommand && settings.testCommand.trim();
    if (custom) {
      const args: string[] = [];
      for (const p of splitArgs(custom)) {
        if (p === '{files}') args.push(...g.files);
        else if (p === '{tests}') args.push(...g.tests);
        else args.push(p);
      }
      jobs.push({ cwd: g.dir, framework: 'custom', command: args[0], args: args.slice(1), files: g.files });
      continue;
    }
    const m = g.manifest || '';
    const classes = () => g.files.map((f) => path.basename(f).replace(/\.\w+$/, ''));
    if (m === 'go.mod') {
      const pkgs = [...new Set(g.files.map((f) => './' + path.posix.dirname(f)))].map((d) => (d === './.' ? '.' : d));
      const args = ['test', ...pkgs];
      if (g.tests.length) args.push('-run', '^(' + [...new Set(g.tests)].map(escapeRe).join('|') + ')$');
      jobs.push({ cwd: g.dir, framework: 'go test', command: 'go', args, files: g.files });
    } else if (m === 'Cargo.toml') {
      jobs.push({ cwd: g.dir, framework: 'cargo test', command: 'cargo', args: g.tests.length === 1 ? ['test', g.tests[0]] : ['test'], files: g.files });
    } else if (/^(pyproject\.toml|setup\.cfg|pytest\.ini|tox\.ini|setup\.py)$/.test(m) || g.files.every((f) => f.endsWith('.py'))) {
      jobs.push({ cwd: g.dir, framework: 'pytest', command: isWin ? 'python' : 'python3', args: ['-m', 'pytest', '-q', ...g.files], files: g.files });
    } else if (m === 'package.json' || g.files.every((f) => /\.(m|c)?[jt]sx?$/.test(f))) {
      const d = detectNode(g.dir);
      jobs.push({ cwd: g.dir, framework: d.framework, command: d.cmd[0], args: [...d.cmd.slice(1), ...g.files], files: g.files });
    } else if (/build\.gradle/.test(m)) {
      const gradlew = path.join(g.dir, isWin ? 'gradlew.bat' : 'gradlew');
      jobs.push({ cwd: g.dir, framework: 'gradle', command: exists(gradlew) ? gradlew : 'gradle', args: ['test', ...classes().flatMap((c) => ['--tests', '*' + c])], files: g.files });
    } else if (m === 'pom.xml') {
      jobs.push({ cwd: g.dir, framework: 'maven', command: 'mvn', args: ['-q', 'test', '-Dtest=' + classes().join(',')], files: g.files });
    } else if (m === 'Gemfile') {
      const rspec = g.files.some((f) => f.endsWith('_spec.rb'));
      jobs.push({ cwd: g.dir, framework: rspec ? 'rspec' : 'minitest', command: 'bundle', args: rspec ? ['exec', 'rspec', ...g.files] : ['exec', 'ruby', '-Itest', ...g.files], files: g.files });
    } else if (m === 'mix.exs') {
      jobs.push({ cwd: g.dir, framework: 'mix test', command: 'mix', args: ['test', ...g.files], files: g.files });
    } else {
      jobs.push({ cwd: g.dir, framework: 'unknown', command: null, args: [], files: g.files, error: 'Could not detect a test framework — set a test command in Settings (use {files}).' });
    }
  }
  return jobs.map((j) => ({ ...j, display: j.command ? [j.command, ...j.args].map(quoteForDisplay).join(' ') : '(no command)' }));
}

export interface RunHandlers {
  onStart?: (i: number, job: TestJob) => void;
  onOutput?: (i: number, stream: 'stdout' | 'stderr', chunk: string) => void;
  onJobDone?: (i: number, res: JobResult) => void;
}

/** Spawn the jobs one after another, streaming output. */
export function runJobs(jobs: TestJob[], h: RunHandlers = {}): { done: Promise<JobResult[]>; cancel(): void } {
  let child: ChildProcess | null = null;
  let cancelled = false;
  const results: JobResult[] = [];
  const done = (async () => {
    for (let i = 0; i < jobs.length; i++) {
      const j = jobs[i];
      if (cancelled) { results.push({ index: i, exitCode: null, cancelled: true }); continue; }
      if (!j.command) {
        h.onOutput?.(i, 'stderr', (j.error || 'No command') + '\n');
        results.push({ index: i, exitCode: null, error: j.error });
        continue;
      }
      h.onStart?.(i, j);
      const started = Date.now();
      const command = j.command;
      const code = await new Promise<number>((resolve) => {
        try {
          child = spawn(command, j.args, { cwd: j.cwd, windowsHide: true, env: { ...process.env, FORCE_COLOR: '0', CI: '1' } });
        } catch (err) {
          h.onOutput?.(i, 'stderr', `${(err as Error).message}\n`);
          resolve(-1);
          return;
        }
        child.stdout?.on('data', (d: Buffer) => h.onOutput?.(i, 'stdout', d.toString()));
        child.stderr?.on('data', (d: Buffer) => h.onOutput?.(i, 'stderr', d.toString()));
        child.on('error', (err) => { h.onOutput?.(i, 'stderr', `${err.message}\n`); resolve(-1); });
        child.on('close', (c) => resolve(c == null ? -1 : c));
      });
      child = null;
      const r: JobResult = { index: i, exitCode: code, cancelled, durationMs: Date.now() - started };
      results.push(r);
      h.onJobDone?.(i, r);
    }
    return results;
  })();
  return {
    done,
    cancel() {
      cancelled = true;
      const c = child as ChildProcess | null;
      if (c) { try { c.kill(); } catch { /* gone */ } }
    },
  };
}
