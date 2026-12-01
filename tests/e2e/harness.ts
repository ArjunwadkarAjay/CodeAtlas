/*
 * QA end-to-end harness: launches the real Electron app with Playwright on a
 * throw-away git copy of the sample project, runs feature specs, records each
 * step and writes a report (tests/e2e/report.md). Specs keep going after a
 * failure so one broken feature does not hide the state of the others.
 */
import * as path from 'path';
import * as fs from 'fs';
import * as os from 'os';
import { execFileSync } from 'child_process';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
/** Run git in the test repository, retrying a few times while the app's own git (status, checkpoints) holds .git/index.lock. */
function gitRetry(repo: string, args: string[]): string {
  for (let i = 0; ; i++) {
    try { return execFileSync('git', args, { cwd: repo, stdio: 'pipe' }).toString(); } catch (e) {
      if (i >= 20 || !/index\.lock/.test(String((e as { stderr?: Buffer }).stderr || (e as Error).message))) throw e;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 150); // wait 150 ms and try again
    }
  }
}

export type Any = any;
declare const document: Any;

/** The parts of a Playwright page the specs use (including emulateMedia). */
export interface Page {
  on(ev: string, cb: (x: Any) => void): void;
  waitForFunction<A = Any>(fn: (arg: A) => unknown, arg?: A, opts?: { timeout?: number }): Promise<unknown>;
  evaluate<T, A = Any>(fn: (arg: A) => T, arg?: A): Promise<T>;
  screenshot(o: { path: string }): Promise<unknown>;
  click(sel: string, o?: Any): Promise<void>;
  fill(sel: string, v: string): Promise<void>;
  waitForSelector(sel: string, o?: { timeout?: number; state?: string }): Promise<unknown>;
  textContent(sel: string): Promise<string | null>;
  keyboard: { press(k: string): Promise<void>; type(t: string): Promise<void> };
  /** Click at a point of the window. */
  mouse: { click(x: number, y: number): Promise<void> };
  waitForTimeout(ms: number): Promise<void>;
  /** Emulate media features such as prefers-color-scheme. */
  emulateMedia(o: { colorScheme?: 'light' | 'dark' | null }): Promise<void>;
}
export interface ElectronApp { firstWindow(): Promise<Page>; close(): Promise<void> }
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { _electron: electron } = require('playwright') as { _electron: { launch(o: object): Promise<ElectronApp> } };

export const ROOT = path.resolve(__dirname, '..', '..', '..', '..');
export const SAMPLE = path.join(ROOT, 'examples', 'sample-project');
const shotsArg = process.argv.indexOf('--shots');
export const SHOTS = shotsArg > 0 ? path.resolve(process.argv[shotsArg + 1]) : path.join(ROOT, 'tests', 'e2e', 'screenshots');
export const MOD = process.platform === 'darwin' ? 'Meta' : 'Control';

export interface Ctx {
  win: Page;
  repo: string;
  userData: string;
  errors: string[];
  step(name: string): void;
  shot(name: string): Promise<unknown>;
  findId(suffix: string): Promise<string>;
  palette(query: string): Promise<void>;
  waitIndexed(): Promise<void>;
  git(...args: string[]): string;
}

export interface Spec { name: string; phase?: 'empty' | 'repo' | 'relaunch'; run(c: Ctx): Promise<void> }

interface Result { spec: string; steps: string[]; ok: boolean; error?: string; ms: number }

/** A git repository copied from the sample project (so specs can edit files freely), with a local git identity for commits from the app. */
export function makeRepo(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-qa-repo-'));
  fs.cpSync(SAMPLE, dir, { recursive: true, filter: (p) => !/__pycache__|\.pytest_cache/.test(p) });
  const g = (...a: string[]) => execFileSync('git', a, { cwd: dir, stdio: 'pipe' }).toString();
  g('init', '-q');
  g('config', 'user.email', 'qa@example.com'); // commits from the Source Control view (CI has no global identity)
  g('config', 'user.name', 'qa');
  // A file committed before it was ignored must still be hidden.
  fs.mkdirSync(path.join(dir, 'dist'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'dist', 'old-bundle.js'), '// built\n');
  g('add', '-A');
  g('-c', 'user.email=qa@example.com', '-c', 'user.name=qa', 'commit', '-qm', 'fixture');
  fs.appendFileSync(path.join(dir, '.gitignore'), '\ndist/\n');
  // An OpenWiki page citing pricing.ts (for the inspector's Wiki section).
  fs.mkdirSync(path.join(dir, 'openwiki'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'openwiki', 'pricing.md'), '---\ntitle: Pricing\nsources:\n  - id: s1\n    resource: repo://web/lib/pricing.ts\n---\n# Pricing\n\nHow quotes are computed.\n');
  return dir;
}

/** Run the specs phase by phase (empty, repo, relaunch) on one copy of the sample project and write the report. The setup flow's offer is turned off; specs open it themselves. Settings start with the AI context files and Flow-on-chat off. `c.git` retries while the app's own git holds the index lock. */
export async function runSuite(specs: Spec[]): Promise<boolean> {
  fs.mkdirSync(SHOTS, { recursive: true });
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'codeatlas-qa-'));
  // the setup flow opens once per new repository; the specs open it themselves
  fs.writeFileSync(path.join(userData, 'settings.json'), JSON.stringify({ setupPrompt: false, aiContextAuto: false, flowOnChat: false }));
  const repo = makeRepo();
  const results: Result[] = [];
  const executablePath = require(path.join(ROOT, 'node_modules', 'electron')) as string;
  const env = { ...process.env, CODEATLAS_USER_DATA: userData, OPENWIKI_CONFIG_DIR: path.join(userData, 'openwiki'), CODEATLAS_CACHE_DIR: path.join(userData, 'cache'), CODEATLAS_HOME: path.join(userData, 'home'), ELECTRON_DISABLE_SECURITY_WARNINGS: '1' };
  const launch = (args: string[]) => electron.launch({ executablePath, args: [ROOT, '--no-sandbox', ...args], env });

  for (const phase of ['empty', 'repo', 'relaunch'] as const) {
    const list = specs.filter((s) => (s.phase || 'repo') === phase);
    if (!list.length) continue;
    const app = await launch(phase === 'empty' ? [] : ['--repo', repo]);
    const win = await app.firstWindow();
    const errors: string[] = [];
    win.on('console', (m: Any) => { if (m.type() === 'error') errors.push(m.text()); });
    win.on('pageerror', (e: Any) => errors.push(String(e)));
    win.on('dialog', (d: Any) => { void d.accept(); });
    let steps: string[] = [];
    const ctx: Ctx = {
      win, repo, userData, errors,
      step: (n) => { steps.push(n); console.log('  ✓', n); },
      shot: (n) => win.screenshot({ path: path.join(SHOTS, n) }),
      findId: (sfx) => win.evaluate((x: string) => [...window.CA.app.state.model.nodes.keys()].find((k: string) => k.endsWith(x)) as string, sfx),
      palette: async (q) => {
        await win.keyboard.press(`${MOD}+Shift+P`);
        await win.waitForSelector('#palette input');
        await win.keyboard.type(q);
        await win.waitForTimeout(150);
        await win.keyboard.press('Enter');
      },
      waitIndexed: async () => {
        await win.waitForFunction(() => window.CA && window.CA.app.state.model && document.querySelector('#progress').hidden, undefined, { timeout: 180000 });
      },
      git: (...a) => gitRetry(repo, a),
    };
    if (phase !== 'empty') await ctx.waitIndexed();
    else await win.waitForFunction(() => !!window.CA, undefined, { timeout: 60000 });
    for (const spec of list) {
      steps = [];
      const t0 = Date.now();
      console.log(`▶ ${spec.name}`);
      try {
        await spec.run(ctx);
        results.push({ spec: spec.name, steps, ok: true, ms: Date.now() - t0 });
      } catch (e) {
        const msg = (e as Error).message.split('\n').slice(0, 6).join(' ');
        console.log(`  ✗ ${msg}`);
        await ctx.shot(`FAIL-${spec.name.replace(/\W+/g, '-')}.png`).catch(() => undefined);
        results.push({ spec: spec.name, steps, ok: false, error: msg, ms: Date.now() - t0 });
        // Leave a clean slate for the next spec.
        await win.evaluate(() => { document.querySelectorAll('dialog[open]').forEach((d: Any) => d.close()); const p = document.getElementById('paletteBack'); if (p) p.remove(); }).catch(() => undefined);
      }
    }
    const real = errors.filter((e) => !/Autofill|Electron Security Warning|DevTools|ERR_FILE_NOT_FOUND/.test(e));
    results.push({ spec: `no console errors (${phase})`, steps: [], ok: real.length === 0, error: real.slice(0, 3).join(' | '), ms: 0 });
    await app.close();
  }

  const lines = ['# Code Atlas — QA end-to-end report', '', `Run: ${new Date().toISOString()} · ${process.platform} · Electron (Playwright)`, '',
    '| Feature | Result | Checks | Time |', '| --- | --- | --- | --- |',
    ...results.map((r) => `| ${r.spec} | ${r.ok ? '✅ pass' : '❌ fail'} | ${r.ok ? r.steps.length + ' checks' : (r.error || '').replace(/\|/g, '/')} | ${(r.ms / 1000).toFixed(1)}s |`),
    '', '## Checks', '', ...results.flatMap((r) => [`### ${r.spec}`, ...r.steps.map((s) => `- ${s}`), ...(r.ok ? [] : [`- **FAILED:** ${r.error}`]), '']),
  ];
  fs.writeFileSync(path.join(ROOT, 'tests', 'e2e', 'report.md'), lines.join('\n'));
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} passed · report: tests/e2e/report.md · screenshots: ${SHOTS}`);
  return failed.length === 0;
}

declare global { interface Window { CA: Any } }
