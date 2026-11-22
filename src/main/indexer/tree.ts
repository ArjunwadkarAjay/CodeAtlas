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
 */
import * as fs from 'fs';
import * as path from 'path';
import { spawn, execFile } from 'child_process';
import ignore, { type Ignore } from 'ignore';

/** The files and folders of a project after ignore rules. */
export interface Tree { files: string[]; dirs: string[]; truncated: boolean }
/** Options for listing the tree. */
export interface TreeOptions { /** include dotfiles / dot-folders (default false) */ showHidden?: boolean }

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

/** List all non-ignored files and directories under `root` (posix, relative). */
export async function listTree(root: string, opts?: TreeOptions): Promise<Tree> {
  const abs = real(root);
  const showHidden = !!(opts && opts.showHidden);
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
      if (ignored.has(e.rel)) continue;
      if (e.dir) { dirs.push(e.rel); next.push(e.rel); loadRules(e.rel); }
      else files.push(e.rel);
      if (files.length + dirs.length >= MAX_ENTRIES) { truncated = true; break; }
    }
    frontier = next;
  }
  files.sort();
  dirs.sort();
  return { files, dirs, truncated };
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
