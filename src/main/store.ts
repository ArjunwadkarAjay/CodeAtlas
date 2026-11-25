/*
 * Per-repository index store and incremental sync.
 *
 * Nothing is written into the repository. The code graph and the sync state
 * live in the user cache, next to the ast-grep fact cache:
 *
 *   ~/.cache/codeatlas/<hash of repo path>/index.json   codeatlas.index/v1
 *   ~/.cache/codeatlas/<hash of repo path>/state.json   fingerprint of the last indexed tree
 *
 * (CODEATLAS_CACHE_DIR overrides the base.) `sync` is a no-op when the git
 * HEAD + working tree status (or, without git, file mtimes/sizes) are
 * unchanged. Documentation wikis come from the OpenWiki CLI (openwiki.ts).
 */
import { visibilityKey } from './indexer/tree.js';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as crypto from 'crypto';
import { execFile } from 'child_process';
import { indexFolder, type WorkspaceMode } from './indexer/workspace.js';
import type { Progress } from './indexer/project.js';
import type { DocsMode } from './rules.js';
import { appVersion, APP_ROOT } from './paths.js';
import type { CodeAtlasIndex } from '../shared/types.js';

export const GENERATOR = `code-atlas/${appVersion()}`;
/** Bump when the index format or what goes into it changes in a way the code hash below would not catch. */
export const INDEX_SCHEMA = 3;
const SKIP = new Set(['node_modules', '.git', 'dist', 'build', 'out', 'target', '.venv', 'venv', '__pycache__', '.next', 'coverage', 'vendor', '.gradle', 'DerivedData', 'Pods']);

/** Base folder for cached indexes (CODEATLAS_CACHE_DIR or ~/.cache/codeatlas). */
export function cacheBase(): string { return process.env.CODEATLAS_CACHE_DIR || path.join(os.homedir(), '.cache', 'codeatlas'); }
/** Cache folder of one repository. */
export function repoCacheDir(root: string): string {
  return path.join(cacheBase(), crypto.createHash('sha1').update(path.resolve(root)).digest('hex').slice(0, 16));
}

/** Paths of a repository's stored index and sync state. */
export interface StorePaths { dir: string; index: string; state: string }

/** Resolve the store paths for a repository. */
export function paths(root: string): StorePaths {
  const dir = repoCacheDir(root);
  return { dir, index: path.join(dir, 'index.json'), state: path.join(dir, 'state.json') };
}

/** Read a JSON file, or return the fallback when it is missing or invalid. */
export function readJSON<T>(f: string, fallback: T): T {
  try { return JSON.parse(fs.readFileSync(f, 'utf8')) as T; } catch { return fallback; }
}
/** Write a JSON file, creating its folder. */
export function writeJSON(f: string, data: unknown, pretty?: boolean): void {
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, JSON.stringify(data, null, pretty ? 2 : 0) + (pretty ? '\n' : ''));
}

/** Run git in a folder and return stdout, or null on failure. */
function git(cwd: string, args: string[]): Promise<string | null> {
  return new Promise((resolve) => execFile('git', args, { cwd, maxBuffer: 64 * 1024 * 1024, windowsHide: true }, (err, out) => resolve(err ? null : String(out))));
}

/** A cheap fingerprint of a working tree (git revision and status, or file stats) used to decide whether to re-index. */
export interface Fingerprint { value: string; rev: string | null; vcs: 'git' | 'files' }

/** Content fingerprint of the working tree. */
export async function fingerprint(root: string): Promise<Fingerprint> {
  const head = await git(root, ['rev-parse', 'HEAD']);
  const h = crypto.createHash('sha1');
  if (head) {
    h.update(head);
    const status = (await git(root, ['status', '--porcelain', '--untracked-files=all', '--', '.'])) || '';
    h.update(status);
    // Porcelain paths are relative to the repository top level, which may be above `root`.
    const top = ((await git(root, ['rev-parse', '--show-toplevel'])) || root).trim();
    // Modified files: include their mtimes so repeated edits re-trigger.
    for (const line of status.split('\n')) {
      const f = line.slice(3).trim().replace(/^"|"$/g, '').split(' -> ').pop();
      if (!f) continue;
      try { const st = fs.statSync(path.join(top, f)); h.update(`${f}:${st.mtimeMs}:${st.size}`); } catch { h.update(`${f}:gone`); }
    }
    return { value: h.digest('hex'), rev: head.trim().slice(0, 7), vcs: 'git' };
  }
  let count = 0;
  const walk = (dir: string) => {
    let entries: fs.Dirent[] = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const e of entries) {
      if (SKIP.has(e.name) || (e.name.startsWith('.') && e.isDirectory())) continue;
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.isFile() && count++ < 200000) { const st = fs.statSync(p); h.update(`${path.relative(root, p)}:${st.mtimeMs}:${st.size}\n`); }
    }
  };
  walk(root);
  return { value: h.digest('hex'), rev: null, vcs: 'files' };
}

/** Load a repo's stored index (meta.root re-anchored to the repo). */
export function loadIndex(root: string): CodeAtlasIndex | null {
  const idx = readJSON<CodeAtlasIndex | null>(paths(root).index, null);
  if (!idx) return null;
  idx.meta = idx.meta || {};
  idx.meta.root = path.resolve(root);
  return idx;
}

// ------------------------------------------------------------ sync

export interface SyncOptions {
  force?: boolean;
  workspaceMode?: WorkspaceMode;
  /** extra language-pack directories */
  packDirs?: string[];
  /** extra scan-rule directories */
  rulesDirs?: string[];
  docs?: DocsMode;
  showHidden?: boolean;
  hideGitIgnored?: boolean;
  hideOtherIgnored?: boolean;
  ignoreFiles?: string[];
  onProgress?: Progress;
}
/** Outcome of a sync: whether the index changed, how, why (first, files, rules, app, options, forced) and the index itself. */
export interface SyncResult { changed: boolean; reason: 'clean' | 'incremental' | 'full'; index: CodeAtlasIndex | null; /** why the index was rebuilt: files, rules, app, options or first */ why?: 'first' | 'files' | 'rules' | 'app' | 'options' | 'forced' }

/** Hash every file under the given folders (paths and contents, sorted). Missing folders count as empty. */
function hashTree(h: crypto.Hash, dirs: string[], filter: (f: string) => boolean): void {
  const files: string[] = [];
  /** Collect the matching files below `d`. */
  const walk = (d: string) => {
    let entries: fs.Dirent[] = [];
    try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p); else if (filter(e.name)) files.push(p);
    }
  };
  for (const d of dirs) walk(d);
  for (const f of files.sort()) { h.update(f); h.update('\0'); try { h.update(fs.readFileSync(f)); } catch { h.update('gone'); } }
}

let engineKeyCache: string | null = null;
/** Hash of the compiled indexing code (indexer, rules, design, shared model): a rebuilt app re-indexes. */
export function engineKey(): string {
  if (engineKeyCache) return engineKeyCache;
  const h = crypto.createHash('sha1').update(`schema:${INDEX_SCHEMA}:${appVersion()}`);
  hashTree(h, [path.join(__dirname, 'indexer'), path.join(__dirname, '..', 'shared')], (f) => f.endsWith('.js'));
  for (const f of ['rules.js', 'design.js', 'store.js']) { try { h.update(fs.readFileSync(path.join(__dirname, f))); } catch { /* not built */ } }
  return (engineKeyCache = h.digest('hex').slice(0, 16));
}

/** Hash of every rule and config that shapes findings: bundled rules, the project's codeatlas/ folder, extra rule folders and sgconfig. */
export function rulesKey(root: string, extraDirs?: string[]): string {
  const h = crypto.createHash('sha1');
  /** Is this a YAML file name? */
  const yaml = (f: string) => /\.ya?ml$/.test(f);
  hashTree(h, [path.join(APP_ROOT, 'rules')], yaml);
  hashTree(h, [path.join(root, 'codeatlas'), ...(extraDirs || []).filter(Boolean)], yaml);
  for (const f of ['sgconfig.yml', 'sgconfig.yaml']) { try { h.update(fs.readFileSync(path.join(root, f))); } catch { /* none */ } }
  return h.digest('hex').slice(0, 16);
}

/** Persisted sync state: fingerprint, revision, the options and the engine / rules hashes the index was built with. */
interface SyncState { root?: string; fingerprint?: string; rev?: string | null; vcs?: string; indexedAt?: string; generatorVersion?: string; workspaceMode?: string; docs?: string; showHidden?: boolean; visibility?: string; engine?: string; rules?: string }

/**
 * Bring a repository's stored index up to date.
 * How: compares the working-tree fingerprint, the options, the indexing-code hash (`engineKey`) and the rule hash (`rulesKey`) with
 * the stored state; a change in rules or files re-indexes incrementally, new code or visibility options rebuild everything.
 */
export async function sync(root: string, opts?: SyncOptions): Promise<SyncResult> {
  const o = opts || {};
  const r = path.resolve(root);
  const p = paths(r);
  const progress: Progress = o.onProgress || (() => undefined);
  const fp = await fingerprint(r);
  const state = readJSON<SyncState>(p.state, {});
  const hasIndex = fs.existsSync(p.index);
  const mode = o.workspaceMode || 'auto';
  const docs = o.docs || 'on';
  const showHidden = !!o.showHidden;
  const vis = visibilityKey(o);

  const engine = engineKey();
  const rules = rulesKey(r, o.rulesDirs);
  const oldVis = state.visibility || visibilityKey({ showHidden: !!state.showHidden });
  const sameOptions = state.workspaceMode === mode && (state.docs || 'on') === docs && oldVis === vis;
  const why: SyncResult['why'] = o.force ? 'forced' : !hasIndex ? 'first' : state.engine !== engine ? 'app' : !sameOptions ? 'options' : state.rules !== rules ? 'rules' : state.fingerprint !== fp.value ? 'files' : undefined;
  if (!why) {
    progress('Up to date — nothing to do.');
    return { changed: false, reason: 'clean', index: loadIndex(r) };
  }

  // Changed files or rules reuse the per-file parse cache; new indexing code or visibility options rebuild everything.
  const incremental = why === 'files' || why === 'rules' || (why === 'options' && state.workspaceMode === mode && oldVis === vis);
  progress({ first: 'Building index…', files: 'Changes detected — updating index…', rules: 'Rules or design config changed — re-running rules…', app: 'Code Atlas was updated — rebuilding index…', options: 'Settings changed — rebuilding index…', forced: 'Rebuilding index…' }[why]);
  const index = await indexFolder(r, { incremental, workspaceMode: mode, packDirs: o.packDirs, rulesDirs: o.rulesDirs, docs, showHidden, hideGitIgnored: o.hideGitIgnored, hideOtherIgnored: o.hideOtherIgnored, ignoreFiles: o.ignoreFiles, onProgress: progress });
  writeJSON(p.index, index);
  writeJSON(p.state, { root: r, fingerprint: fp.value, rev: fp.rev, vcs: fp.vcs, indexedAt: new Date().toISOString(), generatorVersion: appVersion(), workspaceMode: mode, docs, showHidden, visibility: vis, engine, rules }, true);
  const c = index.meta.counts;
  progress(`Synced${c ? `: ${c.files} files, ${c.symbols} symbols, ${c.edges} links` : ''}.`);
  return { changed: true, reason: incremental ? 'incremental' : 'full', index, why };
}

/** Is the stored index current: same working tree, rules and indexing code as when it was built? */
export async function isCurrent(root: string, rulesDirs?: string[]): Promise<boolean> {
  const r = path.resolve(root);
  const state = readJSON<SyncState>(paths(r).state, {});
  if (!state.fingerprint) return false;
  const fp = await fingerprint(r);
  return state.fingerprint === fp.value && state.engine === engineKey() && (!state.rules || state.rules === rulesKey(r, rulesDirs));
}

/** A file watcher that can be closed or triggered manually. */
export interface Watcher { close(): void; trigger(): void }

/** Watch a repository and sync on changes (debounced). */
export function watch(root: string, opts: SyncOptions & { debounceMs?: number }, onResult?: (err: Error | null, res?: SyncResult) => void): Watcher {
  const r = path.resolve(root);
  let timer: NodeJS.Timeout | null = null;
  let running = false, again = false;
  const schedule = () => { if (timer) clearTimeout(timer); timer = setTimeout(run, opts.debounceMs || 1500); };
  const run = async () => {
    if (running) { again = true; return; }
    running = true;
    try { const res = await sync(r, opts); if (onResult) onResult(null, res); } catch (e) { if (onResult) onResult(e as Error); }
    running = false;
    if (again) { again = false; schedule(); }
  };
  const watcher = fs.watch(r, { recursive: true }, (_ev, file) => {
    const f = String(file || '').split(path.sep).join('/');
    if (!f) return;
    if (/(^|\/)(\.git|node_modules|__pycache__|\.venv|dist|build|target|\.next)(\/|$)/.test(f)) return;
    schedule();
  });
  /** The watcher object returned to callers. */
  return { /** Stop watching. */ close() { if (timer) clearTimeout(timer); watcher.close(); }, trigger: schedule };
}
