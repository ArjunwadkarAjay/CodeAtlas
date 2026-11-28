/*
 * Per-repository index store and incremental sync.
 *
 * Nothing is written into the repository. The code graph and the sync state
 * live in the user cache, next to the ast-grep fact cache:
 *
 *   ~/.cache/codeatlas/<hash of repo path>/index.json.gz   codeatlas.index/v1 (gzip; plain index.json from older versions is still read)
 *   ~/.cache/codeatlas/<hash of repo path>/state.json   fingerprint of the last indexed tree
 *
 * (CODEATLAS_CACHE_DIR overrides the base.) `sync` is a no-op when the git
 * HEAD + working tree status (or, without git, file mtimes/sizes) are
 * unchanged. Documentation wikis come from the OpenWiki CLI (openwiki.ts).
 */
import { visibilityKey, DEFAULT_INDEX_IGNORE } from './indexer/tree.js';
import { findCoverage } from './coverage.js';
import { sarifStamp } from './sarif.js';
import { baselineStamp } from './baseline.js';
import { splitOutline, mergeChunks, type IndexChunk, type ChunkRef } from '../shared/chunks.js';
import ignore from 'ignore';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as crypto from 'crypto';
import * as zlib from 'zlib';
import { execFile } from 'child_process';
import { indexFolder, rescanFolder, type WorkspaceMode } from './indexer/workspace.js';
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

/** Paths of a repository's stored index and sync state. `extra`: findings and design report, stored apart. */
export interface StorePaths { dir: string; index: string; extra: string; state: string }

/** Resolve the store paths for a repository. The index is stored gzip-compressed in two parts: the graph (index.json.gz) and its findings and design report (index.extra.json.gz). */
export function paths(root: string): StorePaths {
  const dir = repoCacheDir(root);
  return { dir, index: path.join(dir, 'index.json.gz'), extra: path.join(dir, 'index.extra.json.gz'), state: path.join(dir, 'state.json') };
}

/** The parts the window loads one after the other: the outline (folders, files), symbol chunks per folder (`chunk:<n>`), then findings and the design report. */
export type IndexPart = 'outline' | 'extra' | `chunk:${number}`;
/** The file of the n-th symbol chunk. */
const chunkFile = (p: StorePaths, n: number) => path.join(p.dir, `index.chunk-${n}.json.gz`);
/** Split an index into the graph (meta.split marks it) and its findings and design report. The health report goes into the extra part. */
export function splitIndex(index: CodeAtlasIndex): { core: CodeAtlasIndex; extra: { findings: CodeAtlasIndex['findings']; design: CodeAtlasIndex['design']; health?: CodeAtlasIndex['health'] } } {
  const { findings, design, health, ...rest } = index;
  return { core: { ...rest, findings: [], meta: { ...index.meta, split: true } } as CodeAtlasIndex, extra: { findings: findings || [], design, health } };
}
/** Write an index per folder (gzip): the outline, one file per symbol chunk, and the findings + design report. */
export function writeStored(p: StorePaths, index: CodeAtlasIndex): void {
  const { core, extra } = splitIndex(index);
  const { outline, chunks } = splitOutline(core);
  fs.mkdirSync(p.dir, { recursive: true });
  /** Compress a part as gzip JSON (level 1: fast). */
  const gz = (v: unknown) => zlib.gzipSync(Buffer.from(JSON.stringify(v)), { level: 1 });
  fs.writeFileSync(p.index, gz(outline));
  chunks.forEach((c, i) => fs.writeFileSync(chunkFile(p, i), gz(c)));
  for (const f of fs.readdirSync(p.dir)) { const m = /^index\.chunk-(\d+)\.json\.gz$/.exec(f); if (m && Number(m[1]) >= chunks.length) fs.rmSync(path.join(p.dir, f), { force: true }); }
  fs.writeFileSync(p.extra, gz(extra));
}
/** The stored bytes (gzip) of one part of a repository's index, for the window to decompress itself; null when none. Parts: outline, chunk:<n>, extra. */
export function storedPart(root: string, part: IndexPart | 'core'): Buffer | null {
  const p = paths(root);
  const m = /^chunk:(\d+)$/.exec(part);
  const f = m ? chunkFile(p, Number(m[1])) : part === 'extra' ? p.extra : p.index; // 'core' (older windows) = the outline file
  try { return fs.readFileSync(f); } catch { return null; }
}

/** Write an index gzip-compressed (a 10k-file index is ~10× smaller; level 1 keeps it fast). */
export function writeIndex(f: string, index: CodeAtlasIndex): void {
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, zlib.gzipSync(Buffer.from(JSON.stringify(index)), { level: 1 }));
}
/** Read an index file: gzip (by its magic bytes) or plain JSON (older caches, exported files); null when missing or invalid. */
export function readIndexFile(f: string): CodeAtlasIndex | null {
  try {
    const buf = fs.readFileSync(f);
    const text = buf[0] === 0x1f && buf[1] === 0x8b ? zlib.gunzipSync(buf).toString('utf8') : buf.toString('utf8');
    return JSON.parse(text) as CodeAtlasIndex;
  } catch { return null; }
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

/** Load a repo's stored index (meta.root re-anchored to the repo). Reads gzip or older plain JSON and restores the timings of the run that built it. Merges the separately stored findings and design report. Puts the per-folder outline and chunks back together. Merges the health report back. */
export function loadIndex(root: string): CodeAtlasIndex | null {
  const p = paths(root);
  const idx = readIndexFile(p.index) || readIndexFile(p.index.replace(/\.gz$/, '')); // older caches were plain JSON
  if (!idx) return null;
  if (idx.meta && idx.meta.outline) {
    // Stored per folder: put the outline and every chunk back together.
    const loaded = new Map<string, IndexChunk>();
    ((idx.meta.chunks || []) as ChunkRef[]).forEach((r, i) => { const c = readIndexFile(chunkFile(p, i)) as unknown as IndexChunk | null; if (c) loaded.set(r.key, c); });
    const full = mergeChunks(idx, loaded);
    Object.assign(idx, { nodes: full.nodes, edges: full.edges, meta: full.meta });
  }
  if (idx.meta && idx.meta.split) {
    // The findings and design report are stored apart (the window loads them after drawing the graph).
    const extra = readIndexFile(p.extra) as unknown as { findings?: CodeAtlasIndex['findings']; design?: CodeAtlasIndex['design']; health?: CodeAtlasIndex['health'] } | null;
    if (extra) { idx.findings = extra.findings || []; idx.design = extra.design; idx.health = extra.health; }
    delete idx.meta.split;
  }
  idx.meta = idx.meta || {};
  idx.meta.root = path.resolve(root);
  // The timings of the run that built it (save and total are known only after the index file is written).
  const st = readJSON<SyncState>(paths(root).state, {});
  if (st.timings) idx.meta.timings = st.timings;
  return idx;
}

// ------------------------------------------------------------ sync

/** Options of a sync: workspace mode, rule and pack folders, docs mode, visibility, index-ignore, the early skeleton callback and progress. Also changed-path hints, forced incremental re-index and lazy loading. `coverageFile` / `sarifFiles` pick the reports read for health and external findings. */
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
  /** shown but not indexed (gitignore syntax) */
  indexIgnore?: string[];
  /** reuse the parse cache on a forced re-index (ignored when the indexing code changed) */
  incremental?: boolean;
  /** files the watcher saw change (lets indexing skip the re-walk) */
  changed?: string[];
  /** coverage report (relative); default: the newest in the usual places */
  coverageFile?: string;
  /** SARIF reports of other analyzers (comma separated); default: the usual folders */
  sarifFiles?: string;
  /** when up to date, do not load the index (the result carries its metadata; the window loads the stored parts itself) */
  lazy?: boolean;
  /** early views while indexing: folders and files, then the graph before findings */
  onPartial?: (index: CodeAtlasIndex, stage: 'files' | 'graph') => void;
  onProgress?: Progress;
}
/** Outcome of a sync: whether the index changed, how, why (first, files, rules, app, options, forced) and the index itself. `meta` is set also when `lazy` left the index unloaded. */
export interface SyncResult { /** the stored index's metadata (also when `lazy` left the index unloaded) */ meta?: CodeAtlasIndex['meta']; changed: boolean; reason: 'clean' | 'incremental' | 'full'; index: CodeAtlasIndex | null; /** why the index was rebuilt: files, rules, app, options or first */ why?: 'first' | 'files' | 'rules' | 'app' | 'options' | 'forced' }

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

/** Persisted sync state: fingerprint, revision, the options and the engine / rules hashes the index was built with. Also the phase timings of that run. Also the index metadata (so an up-to-date open needs no index load). */
interface SyncState { meta?: CodeAtlasIndex['meta']; timings?: Record<string, number>; root?: string; fingerprint?: string; rev?: string | null; vcs?: string; indexedAt?: string; generatorVersion?: string; workspaceMode?: string; docs?: string; showHidden?: boolean; visibility?: string; engine?: string; rules?: string }

/**
 * Bring a repository's stored index up to date.
 * How: compares the working-tree fingerprint, the options, the indexing-code hash (`engineKey`) and the rule hash (`rulesKey`) with
 * the stored state; a change in rules or files re-indexes incrementally, new code or visibility options rebuild everything.
 * A first index reuses a parse cache that is present; the timings (with save and total) are logged and kept.
 * Writes the index in two parts (graph, findings + design); with `lazy`, an up-to-date index is not loaded.
 * When only rules or design config changed and the files are the same, the stored graph is reused (rules, links and design re-run).
 * Changed coverage or SARIF reports re-run the rules step.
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
  // Rules, design config and the coverage report: a change re-runs the rules and the health analysis on the stored graph.
  const rules = rulesKey(r, o.rulesDirs) + coverageStamp(r, o.coverageFile) + reportsStamp(r, o.sarifFiles);
  const oldVis = state.visibility || visibilityKey({ showHidden: !!state.showHidden });
  const sameOptions = state.workspaceMode === mode && (state.docs || 'on') === docs && oldVis === vis;
  const why: SyncResult['why'] = o.force ? 'forced' : !hasIndex ? 'first' : state.engine !== engine ? 'app' : !sameOptions ? 'options' : state.rules !== rules ? 'rules' : state.fingerprint !== fp.value ? 'files' : undefined;
  if (!why) {
    progress('Up to date — nothing to do.');
    if (o.lazy && state.meta) return { changed: false, reason: 'clean', index: null, meta: { ...state.meta, root: r, timings: state.timings } };
    const idx = loadIndex(r);
    return { changed: false, reason: 'clean', index: idx, meta: idx ? idx.meta : undefined };
  }

  // Changed files or rules reuse the per-file parse cache; new indexing code or visibility options rebuild everything.
  // A first index also uses a parse cache that is there (e.g. imported from CI): entries are checked by content hash.
  // `incremental` from the caller (an explicit re-index) applies unless the indexing code changed.
  const incremental = o.incremental != null && why !== 'app' ? o.incremental : why === 'first' || why === 'files' || why === 'rules' || (why === 'options' && state.workspaceMode === mode && oldVis === vis);
  progress({ first: 'Building index…', files: 'Changes detected — updating index…', rules: 'Rules or design config changed — re-running rules…', app: 'Code Atlas was updated — rebuilding index…', options: 'Settings changed — rebuilding index…', forced: 'Rebuilding index…' }[why]);
  const started = Date.now();
  // Only rules or design config changed: re-run the rules and the design analysis on the stored graph.
  let reused: CodeAtlasIndex | null = null;
  if (why === 'rules' && hasIndex && !o.changed) {
    const prev = loadIndex(r);
    if (prev) reused = await rescanFolder(r, prev, { workspaceMode: mode, packDirs: o.packDirs, rulesDirs: o.rulesDirs, docs, showHidden, hideGitIgnored: o.hideGitIgnored, hideOtherIgnored: o.hideOtherIgnored, ignoreFiles: o.ignoreFiles, indexIgnore: o.indexIgnore, coverageFile: o.coverageFile, sarifFiles: o.sarifFiles, onProgress: progress });
  }
  const index = reused || await indexFolder(r, { incremental, workspaceMode: mode, packDirs: o.packDirs, rulesDirs: o.rulesDirs, docs, showHidden, hideGitIgnored: o.hideGitIgnored, hideOtherIgnored: o.hideOtherIgnored, ignoreFiles: o.ignoreFiles, indexIgnore: o.indexIgnore, onPartial: o.onPartial, changed: o.changed, coverageFile: o.coverageFile, sarifFiles: o.sarifFiles, onProgress: progress });
  const t = Date.now();
  writeStored(p, index);
  const timings: Record<string, number> = { ...(index.meta.timings || {}), save: Date.now() - t };
  timings.total = Date.now() - started;
  index.meta.timings = timings;
  progress(`Phases: ${timingLine(timings)}`);
  writeJSON(p.state, { root: r, fingerprint: fp.value, rev: fp.rev, vcs: fp.vcs, indexedAt: new Date().toISOString(), generatorVersion: appVersion(), workspaceMode: mode, docs, showHidden, visibility: vis, engine, rules, timings, meta: index.meta }, true);
  const c = index.meta.counts;
  progress(`Synced${c ? `: ${c.files} files, ${c.symbols} symbols, ${c.edges} links` : ''}.`);
  return { changed: true, reason: incremental ? 'incremental' : 'full', index, why, meta: index.meta };
}

/** Phase timings as one line, slowest first ("scan 8.2s · parse 3.1s · …"). */
export function timingLine(t: Record<string, number>): string {
  /** Milliseconds as "820ms" or "11.9s". */
  const sec = (ms: number) => (ms >= 1000 ? `${(ms / 1000).toFixed(1)}s` : `${ms}ms`);
  return Object.entries(t).filter(([k]) => k !== 'total').sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${sec(v)}`).join(' · ') + (t.total != null ? ` (total ${sec(t.total)})` : '');
}

/** Which coverage report would be used, and when it was written ('' when none). */
export function coverageStamp(root: string, explicit?: string): string {
  const f = findCoverage(root, explicit);
  if (!f) return '';
  try { return ':' + crypto.createHash('sha1').update(`${f}:${fs.statSync(f).mtimeMs}`).digest('hex').slice(0, 8); } catch { return ''; }
}

/** A short key of the SARIF reports in use ('' when none). The baseline file is part of it. */
export function reportsStamp(root: string, explicit?: string): string {
  const s = sarifStamp(root, explicit) + baselineStamp(root);
  return s ? ':' + crypto.createHash('sha1').update(s).digest('hex').slice(0, 8) : '';
}

/** Is the stored index current: same working tree, rules and indexing code as when it was built? Coverage and SARIF report stamps are part of the key. */
export async function isCurrent(root: string, rulesDirs?: string[]): Promise<boolean> {
  const r = path.resolve(root);
  const state = readJSON<SyncState>(paths(r).state, {});
  if (!state.fingerprint) return false;
  const fp = await fingerprint(r);
  return state.fingerprint === fp.value && state.engine === engineKey() && (!state.rules || state.rules === rulesKey(r, rulesDirs) + coverageStamp(r) + reportsStamp(r));
}

/** A file watcher that can be closed or triggered manually. */
export interface Watcher { close(): void; trigger(): void }

/** Watch a repository and sync on changes (debounced). Changes in what is not indexed (index-ignore patterns) do not trigger a sync. Passes the changed paths it saw to the sync (a manual trigger lists everything). */
export function watch(root: string, opts: SyncOptions & { debounceMs?: number }, onResult?: (err: Error | null, res?: SyncResult) => void): Watcher {
  const r = path.resolve(root);
  let timer: NodeJS.Timeout | null = null;
  let running = false, again = false;
  /** The paths changed since the last sync (null: unknown, e.g. a manual trigger — list everything). */
  let pending: Set<string> | null = new Set();
  const schedule = () => { if (timer) clearTimeout(timer); timer = setTimeout(run, opts.debounceMs || 1500); };
  /** Sync once with the paths changed since the last run; re-run if more changes arrived meanwhile. */
  const run = async () => {
    if (running) { again = true; return; }
    running = true;
    const changed = pending && pending.size ? [...pending] : undefined;
    pending = new Set();
    try { const res = await sync(r, { ...opts, changed }); if (onResult) onResult(null, res); } catch (e) { if (onResult) onResult(e as Error); }
    running = false;
    if (again) { again = false; schedule(); }
  };
  // Changes in what is not indexed (vendored / generated code, the index-ignore patterns) do not trigger a sync.
  const skip = ignore().add(['.git/', '__pycache__/', '.venv/', ...(opts.indexIgnore || DEFAULT_INDEX_IGNORE)]);
  const watcher = fs.watch(r, { recursive: true }, (_ev, file) => {
    const f = String(file || '').split(path.sep).join('/');
    if (!f) return;
    try { if (skip.ignores(f)) return; } catch { /* not a relative path: sync anyway */ }
    if (pending) pending.add(f);
    schedule();
  });
  /** The watcher object returned to callers. Manual triggers re-list everything. */
  return { /** Stop watching. */ close() { if (timer) clearTimeout(timer); watcher.close(); }, trigger: () => { pending = null; schedule(); } };
}
