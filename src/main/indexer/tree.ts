/*
 * The full file tree of a project: every file and directory except what
 * .gitignore (and git's other exclude sources) ignores — no extension filter
 * and no hard-coded skip list besides `.git` itself.
 *
 *   git repos   `git check-ignore --stdin -z` per directory level (nested
 *               .gitignore, .git/info/exclude, core.excludesFile; tracked
 *               files are never hidden, exactly like `git status`)
 *   otherwise   the `ignore` package with every .gitignore found on the way
 *
 * Whatever .gitignore matches is hidden, tracked or not (`--no-index`).
 * Dotfiles and dot-folders are hidden too unless `showHidden` is set.
 *
 * The app shows everything by default and lets the user hide git-ignored files,
 * files listed in other tools' ignore files (.ignore, .dockerignore …) and
 * dotfiles. Ignored entries that stay visible are reported in `ignored`: their
 * files are listed but not parsed, and ignored folders are listed without their
 * contents (node_modules, build output) so the graph stays fast.
 */
import * as fs from 'fs';
import * as path from 'path';
import { spawn, execFile } from 'child_process';
import ignore, { type Ignore } from 'ignore';

/** The files and folders of a project after ignore rules. */
export interface Tree { files: string[]; dirs: string[]; truncated: boolean; /** listed although ignored (not parsed; folders not expanded) */ ignored: Set<string> }
/** Options for listing the tree. Without options: git-ignored files and dotfiles are hidden (CLI default). `indexIgnore`: shown but not indexed. */
export interface TreeOptions {
  /** include dotfiles / dot-folders (default false) */
  showHidden?: boolean;
  /** hide what .gitignore ignores (default true) */
  hideGitIgnored?: boolean;
  /** hide what other ignore files list (default false) */
  hideOtherIgnored?: boolean;
  /** names of the other ignore files (default .ignore, .dockerignore) */
  ignoreFiles?: string[];
  /** gitignore-style patterns of what is shown but not indexed (vendored, generated, minified code): listed, not parsed, folders not expanded */
  indexIgnore?: string[];
}
export const DEFAULT_IGNORE_FILES = ['.ignore', '.dockerignore'];
/** What is listed but not indexed by default: vendored and generated code, minified files, lockfiles. */
export const DEFAULT_INDEX_IGNORE = ['node_modules/', 'vendor/', 'third_party/', 'bower_components/', 'dist/', 'build/', 'out/', 'target/', 'coverage/', '.next/', '__generated__/',
  '*.min.js', '*.min.css', '*.map', '*.bundle.js', '*.lock', 'package-lock.json', 'pnpm-lock.yaml', 'go.sum', '*_pb2.py', '*_pb2_grpc.py', '*.pb.go', '*.generated.*'];

/** A short key of the visibility options (part of the index sync key). Includes the index-ignore patterns. */
export function visibilityKey(o?: TreeOptions): string {
  return `${o && o.showHidden ? 'h' : '-'}${!o || o.hideGitIgnored !== false ? 'g' : '-'}${o && o.hideOtherIgnored ? 'o:' + (o.ignoreFiles || DEFAULT_IGNORE_FILES).join(',') : '-'}${o && o.indexIgnore && o.indexIgnore.length ? 'x:' + o.indexIgnore.join(',') : ''}`;
}

/** Rules of other ignore files (per directory, like .gitignore without git). */
export class OtherIgnores {
  private rules = new Map<string, Ignore | null>();
  constructor(private readonly abs: string, private readonly names: string[]) {}
  /** Rules defined in one directory (cached). */
  private at(relDir: string): Ignore | null {
    if (this.rules.has(relDir)) return this.rules.get(relDir)!;
    let ig: Ignore | null = null;
    for (const n of this.names) {
      try { const text = fs.readFileSync(path.join(this.abs, relDir, n), 'utf8'); ig = (ig || ignore()).add(text); } catch { /* none */ }
    }
    this.rules.set(relDir, ig);
    return ig;
  }
  /** Is `rel` ignored by an ignore file in one of its ancestor directories? */
  ignores(rel: string, isDir: boolean): boolean {
    const parts = rel.split('/');
    for (let i = 0; i < parts.length; i++) {
      const dir = parts.slice(0, i).join('/');
      const ig = this.at(dir);
      const sub = parts.slice(i).join('/');
      if (ig && sub && ig.ignores(isDir ? sub + '/' : sub)) return true;
    }
    return false;
  }
}

/** Is a path component hidden (dotfile)? */
export const isHiddenName = (name: string): boolean => name.startsWith('.');

/** Real path, so it compares with git's (symlinks, /private/var, case on macOS). */
function real(p: string): string { try { return fs.realpathSync.native(p); } catch { return path.resolve(p); } }

const MAX_ENTRIES = 200000;

/** Top-level folder of the git repository containing a path, or null. */
function gitTopLevel(root: string): Promise<string | null> {
  return new Promise((resolve) => execFile('git', ['rev-parse', '--show-toplevel'], { cwd: root, windowsHide: true }, (err, out) => resolve(err ? null : real(String(out).trim()))));
}

/** Paths (relative to cwd) that git considers ignored, from a batch. */
function gitIgnored(cwd: string, rels: string[]): Promise<Set<string>> {
  return new Promise((resolve) => {
    if (!rels.length) { resolve(new Set()); return; }
    // --no-index: report matches for tracked files too (a file committed before it was ignored stays hidden).
    const child = spawn('git', ['check-ignore', '--no-index', '--stdin', '-z'], { cwd, windowsHide: true });
    let out = '';
    child.stdout.on('data', (d: Buffer) => { out += d.toString(); });
    child.on('error', () => resolve(new Set()));
    child.on('close', () => resolve(new Set(out.split('\0').filter(Boolean).map((p) => p.replace(/\/$/, '')))));
    child.stdin.on('error', () => undefined);
    child.stdin.end(rels.join('\0') + '\0');
  });
}

/** List all non-ignored files and directories under `root` (posix, relative). Entries matching `indexIgnore` are listed like ignored ones (not parsed, folders not expanded). */
export async function listTree(root: string, opts?: TreeOptions): Promise<Tree> {
  const abs = real(root);
  const showHidden = !!(opts && opts.showHidden);
  const hideGit = !opts || opts.hideGitIgnored !== false;
  const other = opts && opts.hideOtherIgnored ? new OtherIgnores(abs, opts.ignoreFiles && opts.ignoreFiles.length ? opts.ignoreFiles : DEFAULT_IGNORE_FILES) : null;
  const shownIgnored = new Set<string>();
  const skip = opts && opts.indexIgnore && opts.indexIgnore.length ? ignore().add(opts.indexIgnore) : null;
  const files: string[] = [], dirs: string[] = [];
  let truncated = false;
  const top = await gitTopLevel(abs);
  const useGit = !!top;

  // Non-git: ignore rules per directory (rules apply to paths relative to that directory).
  const rulesByDir = new Map<string, Ignore>();
  const loadRules = (relDir: string) => {
    if (useGit) return;
    try {
      const text = fs.readFileSync(path.join(abs, relDir, '.gitignore'), 'utf8');
      rulesByDir.set(relDir, ignore().add(text));
    } catch { /* no .gitignore here */ }
  };
  const ignoredByFiles = (rel: string, isDir: boolean): boolean => {
    for (const [dir, ig] of rulesByDir) {
      if (dir && !(rel === dir || rel.startsWith(dir + '/'))) continue;
      const sub = dir ? rel.slice(dir.length + 1) : rel;
      if (sub && ig.ignores(isDir ? sub + '/' : sub)) return true;
    }
    return false;
  };

  let frontier = [''];
  loadRules('');
  while (frontier.length && !truncated) {
    const entries: { rel: string; dir: boolean }[] = [];
    for (const d of frontier) {
      let list: fs.Dirent[] = [];
      try { list = fs.readdirSync(path.join(abs, d), { withFileTypes: true }); } catch { continue; }
      for (const e of list) {
        if (e.name === '.git' || (!showHidden && isHiddenName(e.name))) continue;
        const rel = d ? `${d}/${e.name}` : e.name;
        if (e.isSymbolicLink()) {
          // Symlinked files are listed; symlinked directories are not followed (no cycles).
          try { if (fs.statSync(path.join(abs, rel)).isFile()) entries.push({ rel, dir: false }); } catch { /* dangling */ }
          continue;
        }
        if (e.isDirectory()) entries.push({ rel, dir: true });
        else if (e.isFile()) entries.push({ rel, dir: false });
      }
    }
    let ignored: Set<string>;
    if (useGit) {
      const prefix = path.relative(top!, abs).split(path.sep).join('/');
      const P = (r: string) => (prefix ? `${prefix}/${r}` : r);
      const res = await gitIgnored(top!, entries.map((e) => (e.dir ? P(e.rel) + '/' : P(e.rel))));
      ignored = new Set([...res].map((p) => (prefix ? p.slice(prefix.length + 1) : p)));
    } else {
      ignored = new Set(entries.filter((e) => ignoredByFiles(e.rel, e.dir)).map((e) => e.rel));
    }
    const next: string[] = [];
    for (const e of entries) {
      if (other && other.ignores(e.rel, e.dir)) continue;
      const gitIgnored = ignored.has(e.rel);
      if (gitIgnored || (skip && skip.ignores(e.dir ? e.rel + '/' : e.rel))) {
        if (gitIgnored && hideGit) continue; // index-ignored entries stay listed
        // Shown but ignored: listed, not parsed; an ignored folder is not expanded.
        shownIgnored.add(e.rel);
        if (e.dir) dirs.push(e.rel); else files.push(e.rel);
        continue;
      }
      if (e.dir) { dirs.push(e.rel); next.push(e.rel); loadRules(e.rel); }
      else files.push(e.rel);
      if (files.length + dirs.length >= MAX_ENTRIES) { truncated = true; break; }
    }
    frontier = next;
  }
  files.sort();
  dirs.sort();
  return { files, dirs, truncated, ignored: shownIgnored };
}

/** Which of these paths (relative to `root`) are ignored? (git only; no git → none) */
export async function ignoredPaths(root: string, entries: { rel: string; dir: boolean }[]): Promise<Set<string>> {
  const top = await gitTopLevel(root);
  if (!top || !entries.length) return new Set();
  const prefix = path.relative(top, real(root)).split(path.sep).join('/');
  const P = (r: string) => (prefix ? `${prefix}/${r}` : r);
  const res = await gitIgnored(top, entries.map((e) => (e.dir ? P(e.rel) + '/' : P(e.rel))));
  return new Set([...res].map((p) => (prefix ? p.slice(prefix.length + 1) : p)));
}
