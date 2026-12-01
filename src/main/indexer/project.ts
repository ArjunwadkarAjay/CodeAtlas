/*
 * Index one project with ast-grep.
 *
 *   files      git ls-files (or a walk honouring common ignores)
 *   facts      per-file ast-grep extraction with the language packs,
 *              cached by content hash so re-indexing only re-parses changes
 *   resolve    cross-file resolution (resolve.ts)
 *   build      normalized codeatlas.index/v1 (build.ts: nesting, kinds,
 *              docstrings, imports, tests, overrides, packages)
 */
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as crypto from 'crypto';
import * as zlib from 'zlib';
import { execFile } from 'child_process';
import { buildIndex } from './build.js';
import { isDirDocFile } from '../../shared/dirdoc.js';
import { loadPacks, ruleErrors, type FileFacts, type Pack } from './astgrep.js';
import { parseAll, poolSize, lastRun, POOL_MIN_FILES, type ParseJob } from './parse-pool.js';
import { isSourceFile, langForPath, languageLabel, languageStatus } from './langs.js';
import { listTree, ignoredPaths, isHiddenName, DEFAULT_INDEX_IGNORE, type TreeOptions } from './tree.js';
import ignore from 'ignore';
import { readCache, writeCache } from '../cachefile.js';
import { resolveFacts, type FileInput } from './resolve.js';
import { APP_ROOT } from '../paths.js';
import { scanProject, resolveDocs, type DocsMode } from '../rules.js';
import { attachScan } from './attach.js';
import { attachDesign, loadDesignConfig } from '../design.js';
import { attachHealth } from '../health.js';
import { repoHistory } from '../history.js';
import { attachSarif } from '../sarif.js';
import { applyRuleConfig } from '../ruleset.js';
import { applyBaseline } from '../baseline.js';
import type { CodeAtlasIndex } from '../../shared/types.js';

/** A progress callback. */
export type Progress = (message: string) => void;

/** Options for indexing a project. Includes index-ignore patterns and an early folders-and-files callback. Also the watcher's changed paths and staged early views. `coverageFile` and `sarifFiles` name a coverage report and SARIF reports (else the usual places). */
export interface IndexOptions {
  /** reuse cached facts for unchanged files (default true) */
  incremental?: boolean;
  onProgress?: Progress;
  /** extra language-pack directories (in addition to bundled + <repo>/codeatlas/languages) */
  packDirs?: string[];
  /** extra scan-rule directories (findings / relations / links) */
  rulesDirs?: string[];
  /** skip the ast-grep scan (rules) step */
  noScan?: boolean;
  /** missing-docs findings: all symbols, public ones only, or none */
  docs?: DocsMode;
  /** include dotfiles / dot-folders (default: hidden) */
  showHidden?: boolean;
  /** hide git-ignored files (default true); shown ignored files are listed, not parsed */
  hideGitIgnored?: boolean;
  /** hide files listed in other ignore files (default false) */
  hideOtherIgnored?: boolean;
  /** names of the other ignore files */
  ignoreFiles?: string[];
  /** shown but not indexed (gitignore syntax); default DEFAULT_INDEX_IGNORE. design.yml `ignore` is added. */
  indexIgnore?: string[];
  /** coverage report to use (relative to the repository); default: the newest in the usual places */
  coverageFile?: string;
  /** SARIF reports of other analyzers (comma separated, relative); default: every *.sarif in the usual folders */
  sarifFiles?: string;
  /** files the watcher saw change: when all of them are known files, the last listing is reused and only they are checked */
  changed?: string[];
  /** early views: right after the files are listed (folders and files), then once the graph is built (before findings and design) */
  onPartial?: (index: CodeAtlasIndex, stage: 'files' | 'graph') => void;
}

export const MANIFESTS = ['package.json', 'pyproject.toml', 'setup.py', 'go.mod', 'Cargo.toml', 'pom.xml', 'build.gradle', 'build.gradle.kts',
  'Package.swift', 'Gemfile', 'mix.exs', 'composer.json', 'pubspec.yaml'];
const MAX_FILE = 1024 * 1024;
const CACHE_VERSION = 4;

/** Run git in a folder and return stdout, or null on failure. */
function git(cwd: string, args: string[]): Promise<string | null> {
  return new Promise((resolve) => execFile('git', args, { cwd, maxBuffer: 256 * 1024 * 1024, windowsHide: true }, (err, out) => resolve(err ? null : String(out))));
}

/** Every non-ignored file of a project, relative to `root` (posix separators). */
export async function listFiles(root: string, opts?: TreeOptions): Promise<string[]> {
  return (await listTree(root, opts)).files;
}

// ------------------------------------------------------------ fact cache

interface CacheEntry { hash: string; size: number; mtimeMs: number; facts: FileFacts }
/** The parse cache file: per-file facts keyed by content. Also the last tree listing for watcher-hinted runs. */
interface CacheFile { version: number; packHash: string; files: Record<string, CacheEntry>; /** the last tree listing and listing options, reused when the watcher names the changed files */ tree?: { files: string[]; dirs: string[]; ignored: string[]; key: string; stat: Record<string, string> } }

/** Base folder of parse caches. */
function cacheDir(): string { return process.env.CODEATLAS_CACHE_DIR || path.join(os.homedir(), '.cache', 'codeatlas'); }
/** Cache file path of a repository. */
function cachePath(root: string): string {
  return path.join(cacheDir(), crypto.createHash('sha1').update(path.resolve(root)).digest('hex').slice(0, 16), 'facts.json');
}
/** Hash of the language packs, so a pack change invalidates the cache. */
function packsHash(packs: Map<string, Pack>): string {
  const h = crypto.createHash('sha1');
  for (const p of [...packs.values()].sort((a, b) => a.name.localeCompare(b.name))) h.update(p.name + JSON.stringify(p.rules));
  return h.digest('hex').slice(0, 16);
}

/** Folders searched for language packs: bundled plus extras. */
export function packDirsFor(root: string, extra?: string[]): string[] {
  return [path.join(APP_ROOT, 'rules', 'lang'), path.join(root, 'codeatlas', 'languages'), ...(extra || [])];
}

/** Read the git revision, status and branch of a folder. */
function git3(root: string) {
  return Promise.all([
    git(root, ['rev-parse', '--short', 'HEAD']),
    git(root, ['status', '--porcelain']),
    git(root, ['rev-parse', '--abbrev-ref', 'HEAD']),
  ]);
}

/**
 * Index a project directory and return a normalized Code Atlas index.
 * How: parses files with the language packs (reusing the per-file cache), resolves references, runs the rules, attaches the
 * design analysis, then applies `codeatlas/rules.yml` (disabled rules, severity overrides).
 * Large repositories: parsing on worker threads, the rules scan in parallel and incremental, index-ignore, auto docs mode, phase timings in meta.timings.
 * Early views ('files', then 'graph' before findings); with `changed`, the last listing is reused.
 * The parse cache comes from memory between syncs and is written in the background; watcher paths patch the listing.
 * Adds the code-health report (coverage, CRAP, clones, git history) and imported SARIF findings.
 * Marks findings in codeatlas/baseline.json.
 */
export async function indexProject(repo: string, opts?: IndexOptions): Promise<CodeAtlasIndex> {
  const o = opts || {};
  const progress: Progress = o.onProgress || (() => undefined);
  const root = path.resolve(repo);
  // Timings per phase (index.meta.timings), to see which phase dominates on a large repository.
  const timings: Record<string, number> = {};
  let mark = Date.now();
  /** Close a phase: add the time since the last mark. */
  const lap = (phase: string) => { const now = Date.now(); timings[phase] = (timings[phase] || 0) + now - mark; mark = now; };
  const status = languageStatus();
  progress(`ast-grep: ${status.available.length} languages`);

  const packs = loadPacks(packDirsFor(root, o.packDirs));
  const pHash = packsHash(packs);
  const cfile = cachePath(root);
  let cache: CacheFile = { version: CACHE_VERSION, packHash: pHash, files: {} };
  if (o.incremental !== false) {
    const c = readCache<CacheFile>(cfile);
    if (c && c.version === CACHE_VERSION && c.packHash === pHash) cache = c;
  }

  // Vendored / generated code (setting, default list) and design.yml `ignore`: listed, not parsed or scanned.
  const indexIgnore = [...(o.indexIgnore || DEFAULT_INDEX_IGNORE), ...(loadDesignConfig(root).ignore || [])];
  const treeOpts = { showHidden: o.showHidden, hideGitIgnored: o.hideGitIgnored, hideOtherIgnored: o.hideOtherIgnored, ignoreFiles: o.ignoreFiles, indexIgnore };
  const treeKey = JSON.stringify(treeOpts);
  // The watcher named the changed paths: patch the last listing with them (edits, new and deleted files and folders) — no re-walk.
  const last = cache.tree && cache.tree.key === treeKey ? cache.tree : null;
  const patched = o.changed && o.changed.length && last ? await patchListing(root, last, o.changed, treeOpts) : null;
  const hinted = !!patched;
  const tree = patched || await listTree(root, treeOpts);
  const changedSet = new Set(hinted ? o.changed : []);
  if (hinted) progress(`${o.changed!.length} changed path(s) — patched the file listing`);
  const files = tree.files;
  lap('tree');
  // Git history for the health analysis runs alongside parsing.
  const history = o.noScan ? null : repoHistory(root, files.filter((f) => !tree.ignored.has(f)), path.dirname(cfile)).catch(() => null);
  // "auto" documentation rules: every symbol, or the public API only in a large repository.
  const docs = resolveDocs(o.docs, files.length);
  if (o.docs === 'auto' && docs === 'public') progress(`Large repository (${files.length} files): documentation rules cover the public API only (Settings ▸ Indexing to change)`);
  if (o.onPartial) {
    // Something to look at while symbols, links and findings are worked out.
    try { o.onPartial(buildIndex({ files: files.map((p, i) => ({ id: i + 1, path: p })), symbols: [], edges: [], inheritance: [], dirs: tree.dirs, meta: { root, name: path.basename(root), partial: true, stage: 'files' } }), 'files'); } catch { /* optional */ }
  }
  if (tree.truncated) progress(`Large tree — listing capped at ${files.length + tree.dirs.length} entries`);
  progress(`Parsing ${files.length} files…`);
  const inputs: FileInput[] = [];
  const nextCache: CacheFile = { version: CACHE_VERSION, packHash: pHash, files: {} };
  let parsed = 0, reused = 0, skipped = 0;
  // Pass 1: cached files (same size and mtime) and files without a grammar are settled here; the rest are parse jobs.
  const jobs: ParseJob[] = [];
  const jobSlot: number[] = [];
  const statOf = new Map<string, fs.Stats>();
  /** Per file, a key that changes when the file does (size and mtime): the scan cache compares them. Ignored files are not scanned. */
  const scanKeys: Record<string, string> = {};
  /** Size and mtime per file as listed now (kept for the next hinted run). */
  const statKeys: Record<string, string> = {};
  for (const rel of files) {
    const abs = path.join(root, rel);
    let st: fs.Stats;
    const prevKey = hinted && !changedSet.has(rel) && last!.stat[rel];
    if (prevKey) {
      // Unchanged per the watcher: no stat; size and mtime as last time.
      const [size, mtime] = prevKey.split(':');
      st = { size: Number(size), mtimeMs: Number(mtime), isFile: () => true } as unknown as fs.Stats;
    } else {
      try { st = fs.statSync(abs); } catch { continue; }
      if (!st.isFile()) continue;
    }
    statKeys[rel] = `${st.size}:${st.mtimeMs}`;
    if (!tree.ignored.has(rel)) scanKeys[rel] = statKeys[rel];
    const lang = tree.ignored.has(rel) ? null : langForPath(rel); // ignored files are shown, not parsed
    if (!lang) {
      // Shown in the graph, not parsed (no grammar: docs, images, configs…).
      inputs.push({ path: rel, facts: { lang: 'text', symbols: [], refs: [], imports: [], bases: [], typeHints: [] } });
      skipped++;
      continue;
    }
    const prev = cache.files[rel];
    if (prev && prev.size === st.size && prev.mtimeMs === st.mtimeMs) {
      nextCache.files[rel] = prev;
      inputs.push({ path: rel, facts: prev.facts });
      reused++;
      continue;
    }
    statOf.set(rel, st);
    jobSlot.push(inputs.length);
    inputs.push({ path: rel, facts: { lang, symbols: [], refs: [], imports: [], bases: [], typeHints: [] } });
    jobs.push({ rel, abs, lang, prevHash: prev ? prev.hash : undefined });
  }
  // The rules scan does not need the parse: start it now so it runs while files are parsed.
  let scanMs = 0;
  const scanStart = Date.now();
  const scanning = o.noScan ? null : scanProject(root, { extraDirs: o.rulesDirs, docs, onProgress: progress, files: o.incremental === false ? undefined : scanKeys, cacheFile: o.incremental === false ? undefined : cfile.replace(/\.json$/, '') + '.scan.json' })
    .then((r) => { scanMs = Date.now() - scanStart; return r; });
  // Pass 2: read, hash and parse the rest (in parallel worker threads for a large repository).
  if (jobs.length) progress(`Parsing ${jobs.length} files${jobs.length >= POOL_MIN_FILES ? ` on ${poolSize()} threads` : ''}…`);
  const results = await parseAll(jobs, packDirsFor(root, o.packDirs), packs, (n) => progress(`Parsed ${reused + n}/${files.length} files…`));
  if (lastRun.mode === 'fallback') progress(`Parsing on one thread (workers unavailable: ${lastRun.error || 'unknown'})`);
  for (let i = 0; i < results.length; i++) {
    const r = results[i], st = statOf.get(r.rel)!, prev = cache.files[r.rel];
    let facts: FileFacts;
    if (!r.facts && prev) { facts = prev.facts; reused++; } else { facts = r.facts!; if (r.parsed) parsed++; else skipped++; }
    nextCache.files[r.rel] = { hash: r.hash, size: st.size, mtimeMs: st.mtimeMs, facts };
    inputs[jobSlot[i]] = { path: r.rel, facts };
  }
  progress(`Parsed ${parsed} files (${reused} unchanged${skipped ? `, ${skipped} without a grammar` : ''})`);
  try {
    fs.mkdirSync(path.dirname(cfile), { recursive: true });
    nextCache.tree = { files, dirs: tree.dirs, ignored: [...tree.ignored], key: treeKey, stat: statKeys };
    writeCache(cfile, nextCache);
  } catch { /* cache is best effort */ }
  lap('parse');

  progress('Resolving references…');
  const { raw, stats } = resolveFacts(inputs);
  lap('resolve');

  // Directories holding a package manifest become "package" nodes.
  const manifests: Record<string, string> = {};
  const dirs = new Set<string>();
  for (const d of tree.dirs) dirs.add(d);
  for (const d of dirs) { const m = MANIFESTS.find((n) => fs.existsSync(path.join(root, d, n))); if (m) manifests[d] = m; }

  const [rev, gitStatus, branch] = await git3(root);
  const langs = new Map<string, number>();
  for (const f of files) { const l = languageLabel(f); langs.set(l, (langs.get(l) || 0) + 1); }
  const label = [...langs].sort((a, b) => b[1] - a[1]).slice(0, 4).map(([l]) => l).join(' + ');
  progress('Building graph…');
  /** A file's text for docstrings and folder READMEs (read from disk; files over the parse limit are skipped). */
  const readSource = (rel: string): string | null => {
    if (!langForPath(rel) && !isSourceFile(rel) && !isDirDocFile(rel)) return null; // source files carry docstrings; READMEs describe folders
    try { const abs = path.join(root, rel); return fs.statSync(abs).size > MAX_FILE ? null : fs.readFileSync(abs, 'utf8'); } catch { return null; }
  };
  const index = buildIndex({
    ...raw,
    dirs: tree.dirs,
    packageDirs: Object.keys(manifests), manifests,
    meta: {
      root,
      name: path.basename(root),
      projectLabel: label || undefined,
      rev: rev ? rev.trim() : undefined,
      branch: branch ? branch.trim() : undefined,
      dirty: gitStatus ? gitStatus.trim().length > 0 : false,
      graph: {
        nodes: raw.symbols.length, edges: raw.edges.length, resolvedEdges: raw.edges.length,
        referencesSeen: stats.referencesSeen, referencesLinked: stats.referencesLinked, byConfidence: stats.byConfidence,
      },
    },
  }, readSource);
  lap('build');
  if (o.onPartial) {
    // The graph is ready: show it while the rules scan and the design analysis finish.
    try { o.onPartial({ ...index, findings: [], meta: { ...index.meta, partial: true, stage: 'graph' } }, 'graph'); } catch { /* optional */ }
  }
  if (scanning) {
    const scan = await scanning;
    attachScan(index, scan, { docs });
    if (scan.errors.length) progress(`Rule problems: ${scan.errors[0]}`);
  }
  lap('scan-wait'); // time spent waiting for the scan after the graph was built (the scan itself ran alongside parsing)
  timings.scan = scanMs;
  progress('Analysing design…');
  attachDesign(index, root);
  lap('design');
  // Code health: coverage and CRAP, duplication, classes, git hotspots; its findings follow rules.yml too.
  try { await attachHealth(index, root, { fps: new Map(inputs.map((i) => [i.path, i.facts.fp])), coverageFile: o.coverageFile, cacheDir: path.dirname(cfile), history }); } catch (e) { progress(`Code health: ${(e as Error).message}`); }
  if (!o.noScan) { const n = attachSarif(index, root, o.sarifFiles); if (n) progress(`Read ${n} SARIF report${n === 1 ? '' : 's'} of other analyzers`); }
  applyRuleConfig(index, root); // codeatlas/rules.yml: disabled rules and severity overrides (built-in checks too)
  applyBaseline(index, root); // codeatlas/baseline.json: findings that predate a rule adopted for new code only
  lap('health');
  index.meta.timings = timings;
  index.meta.listingKey = treeKey;
  index.meta.engine = { name: 'ast-grep', parsed, reused, skipped, languages: [...langs.keys()], ruleErrors: Object.keys(ruleErrors()).length };
  const c = index.meta.counts!;
  progress(`Indexed ${c.files} files, ${c.symbols} symbols, ${c.edges} links`);
  return index;
}

/**
 * A portable copy of a repository's parse cache (gzip JSON), e.g. built in CI for `main`. Machine-specific
 * size / mtime are dropped, so on another machine each file is matched by its content hash: unchanged files
 * are not parsed again, changed ones are.
 * Reads the in-memory copy when a background write is pending.
 */
export function exportParseCache(repo: string): Buffer {
  const c = readCache<CacheFile>(cachePath(path.resolve(repo)));
  if (!c) throw new Error('no parse cache for this repository yet — index it first');
  const files: Record<string, CacheEntry> = {};
  for (const [rel, e] of Object.entries(c.files)) files[rel] = { ...e, size: -1, mtimeMs: -1 };
  return zlib.gzipSync(Buffer.from(JSON.stringify({ ...c, files })), { level: 6 });
}

/** Install a portable parse cache for a repository (the language packs must match); returns how many files it covers. */
export function importParseCache(repo: string, data: Buffer, packDirs?: string[]): number {
  const root = path.resolve(repo);
  const c = JSON.parse((data[0] === 0x1f && data[1] === 0x8b ? zlib.gunzipSync(data) : data).toString('utf8')) as CacheFile;
  if (c.version !== CACHE_VERSION) throw new Error(`cache format ${c.version}, this version reads ${CACHE_VERSION}`);
  const pHash = packsHash(loadPacks(packDirsFor(root, packDirs)));
  if (c.packHash !== pHash) throw new Error('the cache was built with other language packs (another Code Atlas version or rules folder)');
  const f = cachePath(root);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, JSON.stringify(c));
  return Object.keys(c.files).length;
}

// ------------------------------------------------------------ watcher support: patched listings, in-memory caches

/**
 * Apply the paths the watcher saw change to the last listing: edited files stay, deleted files and folders drop out,
 * new files in listed folders are added (git-ignored / index-ignored as the walk would mark them). Returns null when a
 * full walk is needed (a new folder, a file in a folder that was not expanded, other ignore files in use).
 */
export async function patchListing(root: string, last: { files: string[]; dirs: string[]; ignored: string[] }, changed: string[], opts: TreeOptions): Promise<{ files: string[]; dirs: string[]; ignored: Set<string>; truncated: false } | null> {
  const files = new Set(last.files), dirs = new Set(last.dirs), ignored = new Set(last.ignored);
  const skip = opts.indexIgnore && opts.indexIgnore.length ? ignore().add(opts.indexIgnore) : null;
  const added: string[] = [];
  for (const raw of changed) {
    const rel = raw.replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/$/, '');
    if (!rel || rel.startsWith('..')) return null;
    let st: fs.Stats | null = null;
    try { st = fs.statSync(path.join(root, rel)); } catch { st = null; }
    if (!st) {
      // Deleted: a file, or a folder with everything below it.
      files.delete(rel); ignored.delete(rel);
      if (dirs.delete(rel)) {
        for (const f of [...files]) if (f.startsWith(rel + '/')) { files.delete(f); ignored.delete(f); }
        for (const d of [...dirs]) if (d.startsWith(rel + '/')) { dirs.delete(d); ignored.delete(d); }
      }
      continue;
    }
    if (st.isDirectory()) { if (dirs.has(rel)) continue; return null; } // a new folder: walk it properly
    if (!st.isFile() || files.has(rel)) continue; // edited (or not a regular file)
    const parent = path.posix.dirname(rel);
    if (parent !== '.' && (!dirs.has(parent) || ignored.has(parent))) return null; // not in an expanded, listed folder
    if (!opts.showHidden && isHiddenName(path.posix.basename(rel))) continue;
    added.push(rel);
  }
  if (added.length) {
    if (opts.hideOtherIgnored) return null; // per-folder ignore files: let the walk decide
    const git = await ignoredPaths(root, added.map((rel) => ({ rel, dir: false })));
    for (const rel of added) {
      const gi = git.has(rel);
      if (gi && opts.hideGitIgnored !== false) continue;
      files.add(rel);
      if (gi || (skip && skip.ignores(rel))) ignored.add(rel);
    }
  }
  return { files: [...files].sort(), dirs: [...dirs].sort(), ignored, truncated: false };
}

/** Edges the rules and the cross-project linker add on top of the parsed graph. */
const ADDED_EDGE = (r: string | undefined) => !!r && (r.startsWith('rule:') || r === 'http' || r === 'topic' || r === 'manifest' || r === 'package');

/**
 * Rules or design.yml changed, the code did not: reuse the built graph and run only the rules scan and the design
 * analysis again (no re-parse, re-resolve or rebuild). What the rules added before (relations, findings, link sites,
 * the design report) is dropped first. Returns null when the graph cannot be reused (another listing, e.g. design.yml
 * `ignore` changed): then index normally.
 * Re-computes code health and SARIF findings too.
 * Marks baselined findings.
 */
export async function rescanProject(repo: string, prev: CodeAtlasIndex, opts?: IndexOptions): Promise<CodeAtlasIndex | null> {
  const o = opts || {};
  const root = path.resolve(repo);
  const progress: Progress = o.onProgress || (() => undefined);
  const indexIgnore = [...(o.indexIgnore || DEFAULT_INDEX_IGNORE), ...(loadDesignConfig(root).ignore || [])];
  const treeOpts = { showHidden: o.showHidden, hideGitIgnored: o.hideGitIgnored, hideOtherIgnored: o.hideOtherIgnored, ignoreFiles: o.ignoreFiles, indexIgnore };
  const treeKey = JSON.stringify(treeOpts);
  if (!prev.meta || prev.meta.listingKey !== treeKey || (prev.meta.workspace && prev.meta.workspace.mode === 'multi')) return null;
  const started = Date.now();
  progress('Rules or design config changed — reusing the graph, re-running the rules and the design analysis…');
  // The graph can be reused only for the same files: a new or deleted file (e.g. a new rule file) needs the normal path.
  const tree = await listTree(root, treeOpts);
  const before = new Set(prev.nodes.filter((n) => n.kind === 'file').map((n) => n.id));
  if (tree.files.length !== before.size || tree.files.some((f) => !before.has(f))) return null;
  // Size and mtime per file for the scan cache (rules changed: the scan runs on every file anyway, this keeps the cache for next time).
  const scanKeys: Record<string, string> = {};
  for (const f of tree.files) { if (tree.ignored.has(f)) continue; try { const st = fs.statSync(path.join(root, f)); scanKeys[f] = `${st.size}:${st.mtimeMs}`; } catch { /* gone */ } }
  const docs = resolveDocs(o.docs, Object.keys(scanKeys).length);
  const index: CodeAtlasIndex = { ...prev, edges: prev.edges.filter((e) => !ADDED_EDGE(e.resolution)), findings: [], sites: [], rules: [], design: undefined, meta: { ...prev.meta, links: undefined, ruleErrors: undefined } };
  const t0 = Date.now();
  const scan = await scanProject(root, { extraDirs: o.rulesDirs, docs, onProgress: progress, files: scanKeys, cacheFile: cachePath(root).replace(/\.json$/, '') + '.scan.json' });
  attachScan(index, scan, { docs });
  if (scan.errors.length) progress(`Rule problems: ${scan.errors[0]}`);
  const t1 = Date.now();
  attachDesign(index, root);
  const t2 = Date.now();
  const pc = readCache<CacheFile>(cachePath(root));
  const fps = new Map<string, number[] | undefined>(tree.files.map((f) => [f, pc && pc.files[f] ? pc.files[f].facts.fp : undefined]));
  try { await attachHealth(index, root, { fps, coverageFile: o.coverageFile, cacheDir: path.dirname(cachePath(root)) }); } catch (e) { progress(`Code health: ${(e as Error).message}`); }
  attachSarif(index, root, o.sarifFiles);
  applyRuleConfig(index, root);
  applyBaseline(index, root);
  index.meta.timings = { scan: t1 - t0, design: t2 - t1, health: Date.now() - t2, reuse: t0 - started };
  return index;
}

/** Duplication fingerprints per file from a project's parse cache (for analyses that run after indexing, e.g. a workspace). */
export function cachedFingerprints(repo: string): Map<string, number[] | undefined> {
  const c = readCache<CacheFile>(cachePath(path.resolve(repo)));
  return new Map(c ? Object.entries(c.files).map(([f, e]) => [f, e.facts.fp]) : []);
}
/** The cache folder of a repository. */
export const cacheFolder = (repo: string): string => path.dirname(cachePath(path.resolve(repo)));
