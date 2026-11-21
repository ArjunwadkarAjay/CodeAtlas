/*
 * IPC handlers. Each channel validates its input; file access is limited to
 * repositories the user opened, and test commands are planned here (from
 * test file paths) rather than accepted from the renderer.
 */
import * as fs from 'fs';
import * as path from 'path';
import * as crypto from 'crypto';
import { execFile } from 'child_process';
import { ipcMain, dialog, app, shell, type BrowserWindow, type IpcMainInvokeEvent } from 'electron';
import { graphImpact, locateBinary } from './indexer/astindex.js';
import { indexFolder } from './indexer/workspace.js';
import { planTests, runJobs, type TestFile } from './tests/runner.js';
import * as store from './store.js';
import * as registry from './registry.js';
import type { Settings } from './settings.js';
import { SAMPLE_REPO } from './paths.js';
import { createSession, type TerminalSession } from './terminal.js';
import { CHANNELS, EVENTS, type AppState, type DirEntry, type IndexRequest, type PlannedJob, type TestEvent } from '../shared/ipc.js';
import type { CodeAtlasIndex } from '../shared/types.js';

function cacheFile(root: string): string {
  const h = crypto.createHash('sha1').update(path.resolve(root)).digest('hex').slice(0, 16);
  return path.join(app.getPath('userData'), 'indexes', `${h}.json`);
}

/** Absolute path of `rel` inside `root`, or null if it escapes. */
function within(root: string, rel: string): string | null {
  const abs = path.resolve(root, rel);
  const r = path.resolve(root);
  return abs === r || abs.startsWith(r + path.sep) ? abs : null;
}

/**
 * Maps the renderer's `root` key to real folders. A plain index has one
 * root; a registry workspace ("workspace:<name>") has one root per repo
 * prefix (meta.roots).
 */
class Roots {
  private readonly single = new Set<string>();
  private readonly multi = new Map<string, Record<string, string>>();

  remember(index: CodeAtlasIndex, key?: string): string | null {
    if (index.meta.roots && key) { this.multi.set(key, index.meta.roots); return key; }
    const r = index.meta.root;
    if (r && path.isAbsolute(r) && fs.existsSync(r)) { this.single.add(path.resolve(r)); return path.resolve(r); }
    return null;
  }
  add(root: string): void { this.single.add(path.resolve(root)); }

  /** Resolve to { repoRoot, rel within that repo, abs }. Throws if unknown / outside. */
  resolve(key: string, rel: string): { repoRoot: string; rel: string; abs: string } {
    const roots = this.multi.get(key);
    if (roots) {
      const pre = Object.keys(roots).sort((a, b) => b.length - a.length).find((p) => rel === p || rel.startsWith(p + '/'));
      if (!pre) throw new Error(`"${rel}" is not inside a workspace repository`);
      const inner = rel.slice(pre.length + 1);
      const abs = within(roots[pre], inner);
      if (!abs) throw new Error('Path outside repository');
      return { repoRoot: roots[pre], rel: inner, abs };
    }
    const r = key && path.resolve(key);
    if (!r || !this.single.has(r)) throw new Error('Unknown repository root — open or index the repository first.');
    const abs = within(r, String(rel || ''));
    if (!abs) throw new Error('Path outside repository');
    return { repoRoot: r, rel: String(rel || ''), abs };
  }

  /** Group repo-relative paths by their repository. */
  group(key: string, files: TestFile[]): Map<string, TestFile[]> {
    const out = new Map<string, TestFile[]>();
    for (const f of files) {
      if (!f || typeof f.path !== 'string') continue;
      try {
        const r = this.resolve(key, f.path);
        if (!out.has(r.repoRoot)) out.set(r.repoRoot, []);
        out.get(r.repoRoot)!.push({ path: r.rel, tests: Array.isArray(f.tests) ? f.tests.map(String) : [] });
      } catch { /* skip */ }
    }
    return out;
  }

  /** Directory listing; a multi-root workspace lists its repositories at ''. */
  list(key: string, rel: string): DirEntry[] {
    const roots = this.multi.get(key);
    if (roots && !rel) return Object.keys(roots).sort().map((p) => ({ name: p, path: p, dir: true }));
    const { abs } = this.resolve(key, rel || '.');
    const base = rel ? rel.replace(/\/+$/, '') + '/' : '';
    return fs.readdirSync(abs, { withFileTypes: true })
      .filter((e) => e.name !== '.git' && e.name !== '.DS_Store')
      .map((e) => {
        let size: number | undefined;
        if (e.isFile()) { try { size = fs.statSync(path.join(abs, e.name)).size; } catch { size = undefined; } }
        return { name: e.name, path: base + e.name, dir: e.isDirectory(), size };
      })
      .sort((a, b) => (a.dir === b.dir ? a.name.localeCompare(b.name) : a.dir ? -1 : 1));
  }

  repoFor(key: string): string {
    const roots = this.multi.get(key);
    if (roots) return Object.values(roots)[0];
    return this.resolve(key, '.').repoRoot;
  }
}

export interface IpcContext {
  settings: Settings;
  getWin: () => BrowserWindow | null;
  startRepo: string | null;
  refreshMenu: () => void;
}

export function registerIpc({ settings, getWin, startRepo, refreshMenu }: IpcContext): void {
  const roots = new Roots();
  const runs = new Map<number, { cancel(): void }>();
  let runSeq = 0;
  let watcher: store.Watcher | null = null;

  const send = (ch: string, payload: unknown) => {
    const w = getWin();
    if (w && !w.isDestroyed()) w.webContents.send(ch, payload);
  };
  const handle = <A extends unknown[], R>(ch: string, fn: (...args: A) => R | Promise<R>) =>
    ipcMain.handle(ch, (_e: IpcMainInvokeEvent, ...args: unknown[]) => fn(...(args as A)));

  const writeCache = (repo: string, index: CodeAtlasIndex) => {
    try {
      const f = cacheFile(repo);
      fs.mkdirSync(path.dirname(f), { recursive: true });
      fs.writeFileSync(f, JSON.stringify(index));
    } catch { /* cache is best effort */ }
  };

  /** Keep the opened repository in sync while its files change (setting: autoSync). */
  const setWatch = (repo: string | null) => {
    if (watcher) { watcher.close(); watcher = null; }
    const s = settings.get();
    if (!repo || !s.autoSync) return;
    try {
      watcher = store.watch(repo, { workspaceMode: s.workspaceMode, binary: s.astIndexPath || undefined, wiki: s.writeWiki, agents: s.writeWiki ? 'auto' : 'never', onProgress: (m) => send(EVENTS.progress, { repo, message: m }) },
        (err, res) => {
          if (err) { send(EVENTS.progress, { repo, message: `Auto-sync failed: ${err.message}` }); return; }
          if (res && res.changed && res.index) {
            res.index.meta.openedAs = repo;
            roots.remember(res.index);
            writeCache(repo, res.index);
            send(EVENTS.indexUpdated, { repo, index: res.index, reason: res.reason });
          }
        });
    } catch (e) {
      send(EVENTS.progress, { repo, message: `Cannot watch ${repo}: ${(e as Error).message}` });
    }
  };

  handle(CHANNELS.getState, (): AppState => ({
    version: app.getVersion(),
    platform: process.platform,
    settings: settings.get(),
    startRepo,
    sampleRepo: !app.isPackaged && fs.existsSync(SAMPLE_REPO) ? SAMPLE_REPO : null,
    astIndexBinary: locateBinary(settings.get().astIndexPath),
    workspaces: registry.list(),
  }));

  handle(CHANNELS.setSettings, (patch: unknown) => {
    const s = settings.set((patch && typeof patch === 'object' ? patch : {}) as Record<string, never>);
    refreshMenu();
    return s;
  });

  handle(CHANNELS.chooseRepo, async () => {
    const w = getWin();
    const r = w ? await dialog.showOpenDialog(w, { title: 'Open repository or folder of projects', properties: ['openDirectory'] }) : null;
    return !r || r.canceled || !r.filePaths[0] ? null : r.filePaths[0];
  });

  handle(CHANNELS.chooseFolders, async () => {
    const w = getWin();
    const r = w ? await dialog.showOpenDialog(w, { title: 'Choose repositories to link', properties: ['openDirectory', 'multiSelections'] }) : null;
    return !r || r.canceled ? [] : r.filePaths;
  });

  handle(CHANNELS.indexRepo, async (repo: unknown, opts: unknown) => {
    if (typeof repo !== 'string' || !fs.existsSync(repo) || !fs.statSync(repo).isDirectory()) throw new Error(`Not a folder: ${String(repo)}`);
    const o = (opts || {}) as IndexRequest;
    const s = settings.get();
    const onProgress = (message: string) => send(EVENTS.progress, { repo, message });
    let index: CodeAtlasIndex;
    if (o.sync || s.writeWiki) {
      const res = await store.sync(repo, { force: !o.incremental && !o.sync, workspaceMode: s.workspaceMode, binary: s.astIndexPath || undefined, agents: 'auto', onProgress });
      index = res.index || await indexFolder(repo, { workspaceMode: s.workspaceMode, binary: s.astIndexPath || undefined, onProgress });
    } else {
      index = await indexFolder(repo, { incremental: !!o.incremental, workspaceMode: s.workspaceMode, binary: s.astIndexPath || undefined, onProgress });
    }
    index.meta.openedAs = path.resolve(repo);
    roots.remember(index);
    roots.add(repo);
    settings.addRecent(path.resolve(repo));
    refreshMenu();
    writeCache(repo, index);
    setWatch(path.resolve(repo));
    return index;
  });

  handle(CHANNELS.loadCachedIndex, (repo: unknown) => {
    if (typeof repo !== 'string') return null;
    const stored = store.loadIndex(repo);
    let index: CodeAtlasIndex | null = stored;
    if (!index) { try { index = JSON.parse(fs.readFileSync(cacheFile(repo), 'utf8')) as CodeAtlasIndex; } catch { index = null; } }
    if (index) { roots.remember(index); roots.add(repo); }
    return index;
  });

  handle(CHANNELS.openIndexFile, async () => {
    const w = getWin();
    const r = w ? await dialog.showOpenDialog(w, { title: 'Load index', properties: ['openFile'], filters: [{ name: 'Code Atlas index', extensions: ['json'] }] }) : null;
    if (!r || r.canceled || !r.filePaths[0]) return null;
    const file = r.filePaths[0];
    const index = JSON.parse(fs.readFileSync(file, 'utf8')) as CodeAtlasIndex;
    // Relative roots (portable indexes) are resolved against the index file.
    if (index.meta && index.meta.root && !path.isAbsolute(index.meta.root)) index.meta.root = path.resolve(path.dirname(file), index.meta.root);
    roots.remember(index);
    setWatch(null);
    return { path: file, index };
  });

  handle(CHANNELS.openProposalFiles, async () => {
    const w = getWin();
    const r = w ? await dialog.showOpenDialog(w, { title: 'Load proposal', properties: ['openFile', 'multiSelections'], filters: [{ name: 'Proposal', extensions: ['json'] }] }) : null;
    if (!r || r.canceled) return [];
    return r.filePaths.map((p) => {
      try { return { path: p, data: JSON.parse(fs.readFileSync(p, 'utf8')) as unknown }; } catch (err) { return { path: p, error: (err as Error).message }; }
    });
  });

  handle(CHANNELS.saveJSON, async (defaultName: unknown, data: unknown) => {
    const w = getWin();
    const r = w ? await dialog.showSaveDialog(w, { title: 'Save JSON', defaultPath: typeof defaultName === 'string' ? defaultName : 'export.json', filters: [{ name: 'JSON', extensions: ['json'] }] }) : null;
    if (!r || r.canceled || !r.filePath) return null;
    fs.writeFileSync(r.filePath, JSON.stringify(data, null, 2));
    return r.filePath;
  });

  handle(CHANNELS.readSource, (root: unknown, rel: unknown, range: unknown) => {
    const { abs } = roots.resolve(String(root), String(rel || ''));
    if (fs.statSync(abs).size > 4 * 1024 * 1024) return { text: null, tooLarge: true };
    const text = fs.readFileSync(abs, 'utf8');
    const rg = range as { from?: number; to?: number } | undefined;
    if (!rg) return { text };
    const lines = text.split(/\r?\n/);
    const a = Math.max(1, Number(rg.from) | 0), b = Math.min(lines.length, (Number(rg.to) | 0) || lines.length);
    return { text: lines.slice(a - 1, b).join('\n'), from: a, to: b, total: lines.length };
  });

  handle(CHANNELS.astImpact, async (root: unknown, name: unknown, opts: unknown) => {
    const o = (opts || {}) as { depth?: number; inFile?: string; includeAmbiguous?: boolean };
    let repoRoot: string;
    let inFile = o.inFile;
    try {
      const r = inFile ? roots.resolve(String(root), inFile) : null;
      repoRoot = r ? r.repoRoot : roots.repoFor(String(root));
      if (r) inFile = r.rel;
    } catch { return []; }
    return graphImpact(locateBinary(settings.get().astIndexPath), repoRoot, String(name), { ...o, inFile });
  });

  const planAll = (root: string, files: TestFile[]) => {
    const jobs: (PlannedJob & { _job: ReturnType<typeof planTests>[number]; _repo: string })[] = [];
    for (const [repoRoot, list] of roots.group(root, files)) {
      for (const j of planTests(repoRoot, list, settings.get())) {
        jobs.push({ cwd: path.relative(repoRoot, j.cwd) || '.', framework: j.framework, display: j.display, files: j.files, error: j.error, _job: j, _repo: repoRoot });
      }
    }
    return jobs;
  };

  handle(CHANNELS.planTests, (root: unknown, files: unknown) =>
    planAll(String(root), Array.isArray(files) ? files as TestFile[] : []).map(({ _job, _repo, ...rest }) => rest));

  handle(CHANNELS.runTests, (root: unknown, files: unknown) => {
    const planned = planAll(String(root), Array.isArray(files) ? files as TestFile[] : []);
    const runId = ++runSeq;
    const ev = (e: TestEvent) => send(EVENTS.testEvent, e);
    const ctl = runJobs(planned.map((p) => p._job), {
      onStart: (i, j) => ev({ runId, type: 'start', job: i, display: j.display, cwd: planned[i].cwd }),
      onOutput: (i, stream, chunk) => ev({ runId, type: 'output', job: i, stream, chunk }),
      onJobDone: (i, res) => ev({ runId, type: 'jobDone', job: i, exitCode: res.exitCode, durationMs: res.durationMs }),
    });
    runs.set(runId, ctl);
    void ctl.done.then((results) => {
      runs.delete(runId);
      ev({ runId, type: 'done', results: results.map((r) => ({ index: r.index, exitCode: r.exitCode })) });
    });
    return { runId, jobs: planned.map(({ _job, _repo, ...rest }) => rest) };
  });

  handle(CHANNELS.cancelTests, (runId: unknown) => {
    const ctl = runs.get(Number(runId));
    if (ctl) ctl.cancel();
    return !!ctl;
  });

  handle(CHANNELS.openInEditor, async (root: unknown, rel: unknown, line: unknown) => {
    const { abs } = roots.resolve(String(root), String(rel || ''));
    const editor = (settings.get().editorCommand || '').trim();
    if (editor) {
      const ok = await new Promise<boolean>((resolve) => {
        execFile(editor, ['-g', `${abs}:${Number(line) || 1}`], { windowsHide: true }, (err) => resolve(!err));
      });
      if (ok) return 'editor';
    }
    const err = await shell.openPath(abs);
    if (err) throw new Error(err);
    return 'system';
  });

  handle(CHANNELS.listWorkspaces, () => registry.list());

  handle(CHANNELS.openWorkspace, async (name: unknown, opts: unknown) => {
    const n = String(name);
    const o = (opts || {}) as { sync?: boolean };
    let index = o.sync ? null : registry.loadWorkspaceIndex(n);
    if (!index) {
      const res = await registry.buildWorkspace(n, { sync: !!o.sync, binary: settings.get().astIndexPath || undefined, onProgress: (m) => send(EVENTS.progress, { repo: n, message: m }) });
      index = res.index;
    }
    const key = `workspace:${n}`;
    index.meta.root = index.meta.roots ? key : index.meta.root;
    roots.remember(index, key);
    setWatch(null);
    return index;
  });

  handle(CHANNELS.linkWorkspace, (dirs: unknown, name: unknown) => {
    const list = Array.isArray(dirs) ? dirs.map(String) : [];
    const res = registry.link(list, { name: typeof name === 'string' && name ? name : undefined });
    refreshMenu();
    return { name: res.name, repos: res.repos };
  });

  handle(CHANNELS.listDir, (root: unknown, rel: unknown) => roots.list(String(root), typeof rel === 'string' ? rel : ''));

  // ---- integrated terminal
  const terms = new Map<number, TerminalSession>();
  handle(CHANNELS.termCreate, (root: unknown, opts: unknown) => {
    const o = (opts || {}) as { cols?: number; rows?: number; rel?: string };
    let cwd: string | undefined;
    if (typeof root === 'string' && root) {
      try {
        const r = o.rel ? roots.resolve(root, o.rel) : null;
        cwd = r ? (fs.statSync(r.abs).isDirectory() ? r.abs : path.dirname(r.abs)) : roots.repoFor(root);
      } catch { cwd = undefined; }
    }
    const t = createSession({
      cwd, cols: Number(o.cols) || 100, rows: Number(o.rows) || 24, shell: settings.get().terminalShell || undefined,
      onData: (data) => send(EVENTS.termData, { id: t.id, data }),
      onExit: (code) => { terms.delete(t.id); send(EVENTS.termExit, { id: t.id, code }); },
    });
    terms.set(t.id, t);
    return { id: t.id, backend: t.backend, shell: t.shell, cwd: t.cwd };
  });
  handle(CHANNELS.termWrite, (id: unknown, data: unknown) => { const t = terms.get(Number(id)); if (t && typeof data === 'string') t.write(data); });
  handle(CHANNELS.termResize, (id: unknown, cols: unknown, rows: unknown) => { const t = terms.get(Number(id)); if (t) t.resize(Number(cols), Number(rows)); });
  handle(CHANNELS.termKill, (id: unknown) => { const t = terms.get(Number(id)); if (t) { t.kill(); terms.delete(t.id); } });
  app.on('before-quit', () => { for (const t of terms.values()) t.kill(); });
}
