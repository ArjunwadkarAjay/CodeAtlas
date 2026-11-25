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
import { execFile } from 'child_process';
import { buildIndex } from './build.js';
import { isDirDocFile } from '../../shared/dirdoc.js';
import { extract, loadPacks, packForLang, ruleErrors, type FileFacts, type Pack } from './astgrep.js';
import { isSourceFile, langForPath, languageLabel, languageStatus } from './langs.js';
import { listTree, type TreeOptions } from './tree.js';
import { resolveFacts, type FileInput } from './resolve.js';
import { APP_ROOT } from '../paths.js';
import { scanProject, type DocsMode } from '../rules.js';
import { attachScan } from './attach.js';
import { attachDesign } from '../design.js';
import { applyRuleConfig } from '../ruleset.js';
import type { CodeAtlasIndex } from '../../shared/types.js';

/** A progress callback. */
export type Progress = (message: string) => void;

/** Options for indexing a project. */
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
}

export const MANIFESTS = ['package.json', 'pyproject.toml', 'setup.py', 'go.mod', 'Cargo.toml', 'pom.xml', 'build.gradle', 'build.gradle.kts',
  'Package.swift', 'Gemfile', 'mix.exs', 'composer.json', 'pubspec.yaml'];
const MAX_FILE = 2 * 1024 * 1024;
const CACHE_VERSION = 3;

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
/** The parse cache file: per-file facts keyed by content. */
interface CacheFile { version: number; packHash: string; files: Record<string, CacheEntry> }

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
 */
export async function indexProject(repo: string, opts?: IndexOptions): Promise<CodeAtlasIndex> {
  const o = opts || {};
  const progress: Progress = o.onProgress || (() => undefined);
  const root = path.resolve(repo);
  const status = languageStatus();
  progress(`ast-grep: ${status.available.length} languages`);

  const packs = loadPacks(packDirsFor(root, o.packDirs));
  const pHash = packsHash(packs);
  const cfile = cachePath(root);
  let cache: CacheFile = { version: CACHE_VERSION, packHash: pHash, files: {} };
  if (o.incremental !== false) {
    try {
      const c = JSON.parse(fs.readFileSync(cfile, 'utf8')) as CacheFile;
      if (c.version === CACHE_VERSION && c.packHash === pHash) cache = c;
    } catch { /* no cache yet */ }
  }

  const tree = await listTree(root, { showHidden: o.showHidden, hideGitIgnored: o.hideGitIgnored, hideOtherIgnored: o.hideOtherIgnored, ignoreFiles: o.ignoreFiles });
  const files = tree.files;
  if (tree.truncated) progress(`Large tree — listing capped at ${files.length + tree.dirs.length} entries`);
  progress(`Parsing ${files.length} files…`);
  const inputs: FileInput[] = [];
  const nextCache: CacheFile = { version: CACHE_VERSION, packHash: pHash, files: {} };
  const texts = new Map<string, string>();
  let parsed = 0, reused = 0, skipped = 0;
  for (const rel of files) {
    const abs = path.join(root, rel);
    let st: fs.Stats;
    try { st = fs.statSync(abs); } catch { continue; }
    if (!st.isFile()) continue;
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
    let text = '';
    if (st.size <= MAX_FILE) { try { text = fs.readFileSync(abs, 'utf8'); } catch { text = ''; } }
    const hash = crypto.createHash('sha1').update(text).digest('hex');
    if (prev && prev.hash === hash) {
      nextCache.files[rel] = { ...prev, size: st.size, mtimeMs: st.mtimeMs };
      inputs.push({ path: rel, facts: prev.facts });
      reused++;
      continue;
    }
    const pack = lang ? packForLang(packs, lang) : null;
    let facts: FileFacts = { lang: lang || 'text', symbols: [], refs: [], imports: [], bases: [], typeHints: [] };
    if (lang && pack && text && !/\u0000/.test(text.slice(0, 4000))) {
      facts = extract(lang, text, pack);
      parsed++;
    } else skipped++;
    texts.set(rel, text);
    nextCache.files[rel] = { hash, size: st.size, mtimeMs: st.mtimeMs, facts };
    inputs.push({ path: rel, facts });
    if ((parsed + reused) % 500 === 0) progress(`Parsed ${parsed + reused}/${files.length} files…`);
  }
  progress(`Parsed ${parsed} files (${reused} unchanged${skipped ? `, ${skipped} without a grammar` : ''})`);
  try {
    fs.mkdirSync(path.dirname(cfile), { recursive: true });
    fs.writeFileSync(cfile, JSON.stringify(nextCache));
  } catch { /* cache is best effort */ }

  progress('Resolving references…');
  const { raw, stats } = resolveFacts(inputs);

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
  const readSource = (rel: string): string | null => {
    if (texts.has(rel)) return texts.get(rel)!;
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
  if (!o.noScan) {
    const scan = await scanProject(root, { extraDirs: o.rulesDirs, docs: o.docs, onProgress: progress });
    attachScan(index, scan, { docs: o.docs });
    if (scan.errors.length) progress(`Rule problems: ${scan.errors[0]}`);
  }
  progress('Analysing design…');
  attachDesign(index, root);
  applyRuleConfig(index, root); // codeatlas/rules.yml: disabled rules and severity overrides (built-in checks too)
  index.meta.engine = { name: 'ast-grep', parsed, reused, skipped, languages: [...langs.keys()], ruleErrors: Object.keys(ruleErrors()).length };
  const c = index.meta.counts!;
  progress(`Indexed ${c.files} files, ${c.symbols} symbols, ${c.edges} links`);
  return index;
}
