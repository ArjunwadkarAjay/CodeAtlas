/*
 * Git for the Source Control view: status, stage / unstage, discard, commit,
 * branches, fetch / pull / push, file contents at a revision, history and the
 * changed lines of a file. Runs the system `git` with an argument array (no
 * shell), paths always after `--`, prompts disabled (credentials come from the
 * user's own credential helper or SSH agent). Every path is checked to stay
 * inside the opened folder, which may be a sub-folder of the repository.
 */
import * as fs from 'fs';
import * as path from 'path';
import { spawn } from 'child_process';

/** One changed file. `index` / `work` are the porcelain status letters (M, A, D, R, C, U, ?, .). */
export interface GitFile { path: string; index: string; work: string; staged: boolean; unstaged: boolean; untracked: boolean; conflict: boolean; from?: string }
/** The state of the working tree. */
export interface GitStatus { repo: boolean; branch: string; detached: boolean; upstream?: string; ahead: number; behind: number; files: GitFile[]; hasCommits: boolean; root: string }
/** A branch. */
export interface GitBranch { name: string; current: boolean; remote: boolean; upstream?: string }
/** One commit. */
export interface GitCommit { sha: string; short: string; author: string; date: string; subject: string }
/** Changed lines of a file against HEAD (for editor gutter marks). */
export interface LineMark { line: number; end: number; kind: 'added' | 'modified' | 'deleted' }

/** Run git in `cwd`; resolves with stdout or rejects with git's message. */
export function git(cwd: string, args: string[], opts?: { input?: string; timeoutMs?: number; okCodes?: number[] }): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn('git', args, {
      cwd, windowsHide: true,
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_ASKPASS: '', SSH_ASKPASS: '', GCM_INTERACTIVE: 'never', LC_ALL: 'C' },
    });
    let out = '', err = '';
    const timer = setTimeout(() => { child.kill(); reject(new Error(`git ${args[0]} took too long`)); }, (opts && opts.timeoutMs) || 60000);
    child.stdout.on('data', (d: Buffer) => { out += d.toString(); });
    child.stderr.on('data', (d: Buffer) => { err += d.toString(); });
    child.on('error', (e) => { clearTimeout(timer); reject(new Error(/ENOENT/.test(e.message) ? 'git is not installed (or not on PATH).' : e.message)); });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0 || (opts && opts.okCodes && opts.okCodes.includes(code || 0))) resolve(out);
      else reject(new Error(friendly((err || out).trim() || `git ${args[0]} failed (${code})`)));
    });
    if (opts && opts.input != null) child.stdin.end(opts.input); else child.stdin.end();
  });
}

/** Clearer messages for common git failures. */
function friendly(msg: string): string {
  if (/terminal prompts disabled|could not read Username|Authentication failed|Permission denied \(publickey\)/i.test(msg)) return `${msg}\n\nGit needs credentials. Set up a credential helper or SSH key, or run the command once in the terminal.`;
  if (/Please tell me who you are/i.test(msg)) return `${msg}\n\nSet your name and email: git config --global user.name "…" and user.email "…".`;
  return msg;
}

/** The opened folder relative to the repository's top level ('' at the top), or null outside a repository. */
async function prefixOf(root: string): Promise<string | null> {
  try { return (await git(root, ['rev-parse', '--show-prefix'])).trim(); } catch { return null; }
}

/** Check repo-relative paths (relative to the opened folder): no absolute paths, no "..", no .git. */
export function checkPaths(root: string, paths: unknown): string[] {
  if (!Array.isArray(paths) || !paths.length) throw new Error('No files given.');
  return paths.map((p) => {
    const rel = String(p).replace(/\\/g, '/');
    if (!rel || path.isAbsolute(rel) || rel.split('/').includes('..') || rel.split('/').includes('.git')) throw new Error(`Not a file of this repository: ${rel}`);
    const abs = path.resolve(root, rel);
    if (abs !== path.resolve(root) && !abs.startsWith(path.resolve(root) + path.sep)) throw new Error(`Outside the repository: ${rel}`);
    return rel;
  });
}

/** Working-tree status (paths relative to the opened folder). */
export async function status(root: string): Promise<GitStatus> {
  const prefix = await prefixOf(root);
  if (prefix === null) return { repo: false, branch: '', detached: false, ahead: 0, behind: 0, files: [], hasCommits: false, root };
  const out = await git(root, ['status', '--porcelain=v2', '--branch', '-z', '--untracked-files=all', '--', '.']);
  const st: GitStatus = { repo: true, branch: '', detached: false, ahead: 0, behind: 0, files: [], hasCommits: true, root };
  const parts = out.split('\0');
  /** A porcelain path relative to the opened folder. */
  const strip = (p: string) => (prefix && p.startsWith(prefix) ? p.slice(prefix.length) : p);
  for (let i = 0; i < parts.length; i++) {
    const line = parts[i];
    if (!line) continue;
    if (line.startsWith('# branch.head ')) { st.branch = line.slice(14); st.detached = st.branch === '(detached)'; }
    else if (line.startsWith('# branch.oid ')) st.hasCommits = line.slice(13) !== '(initial)';
    else if (line.startsWith('# branch.upstream ')) st.upstream = line.slice(18);
    else if (line.startsWith('# branch.ab ')) { const m = /\+(\d+) -(\d+)/.exec(line); if (m) { st.ahead = +m[1]; st.behind = +m[2]; } }
    else if (line[0] === '1' || line[0] === '2') {
      const f = line.split(' ');
      const xy = f[1];
      const p = line[0] === '1' ? f.slice(8).join(' ') : f.slice(9).join(' ');
      const file: GitFile = { path: strip(p), index: xy[0], work: xy[1], staged: xy[0] !== '.', unstaged: xy[1] !== '.', untracked: false, conflict: false };
      if (line[0] === '2') file.from = strip(parts[++i] || '');
      st.files.push(file);
    } else if (line[0] === 'u') {
      const f = line.split(' ');
      st.files.push({ path: strip(f.slice(10).join(' ')), index: 'U', work: 'U', staged: false, unstaged: true, untracked: false, conflict: true });
    } else if (line[0] === '?') st.files.push({ path: strip(line.slice(2)), index: '?', work: '?', staged: false, unstaged: true, untracked: true, conflict: false });
  }
  st.files.sort((a, b) => a.path.localeCompare(b.path));
  return st;
}

/** Stage files (`git add`). */
export async function stage(root: string, paths: unknown): Promise<void> { await git(root, ['add', '--', ...checkPaths(root, paths)]); }
/** Stage everything in the opened folder. */
export async function stageAll(root: string): Promise<void> { await git(root, ['add', '-A', '--', '.']); }

/** Unstage files (keep the edits). */
export async function unstage(root: string, paths: unknown): Promise<void> {
  const ps = checkPaths(root, paths);
  const st = await status(root);
  if (!st.hasCommits) await git(root, ['rm', '--cached', '-r', '-q', '--', ...ps]);
  else await git(root, ['restore', '--staged', '--', ...ps]);
}
/** Unstage everything. */
export async function unstageAll(root: string): Promise<void> {
  const st = await status(root);
  if (!st.hasCommits) { const staged = st.files.filter((f) => f.staged).map((f) => f.path); if (staged.length) await git(root, ['rm', '--cached', '-r', '-q', '--', ...staged]); }
  else await git(root, ['restore', '--staged', '--', '.']);
}

/** Discard working-tree changes of files; untracked files are deleted. Cannot be undone. */
export async function discard(root: string, paths: unknown): Promise<void> {
  const ps = checkPaths(root, paths);
  const st = await status(root);
  const byPath = new Map(st.files.map((f) => [f.path, f]));
  const untracked = ps.filter((p) => byPath.get(p)?.untracked);
  const tracked = ps.filter((p) => !byPath.get(p)?.untracked);
  for (const p of untracked) fs.rmSync(path.join(root, p), { force: true });
  if (tracked.length) {
    // A file added to the index only (never committed) is unstaged and removed, like VS Code.
    const added = tracked.filter((p) => byPath.get(p)?.index === 'A');
    const rest = tracked.filter((p) => byPath.get(p)?.index !== 'A');
    if (added.length) { await git(root, ['rm', '--cached', '-q', '--', ...added]); for (const p of added) fs.rmSync(path.join(root, p), { force: true }); }
    if (rest.length) await git(root, ['restore', '--worktree', '--', ...rest]);
  }
}

/** Commit the staged changes (or, with `all`, every tracked change) with a message. Returns the new short sha. */
export async function commit(root: string, message: string, opts?: { all?: boolean }): Promise<string> {
  const msg = String(message || '').trim();
  if (!msg) throw new Error('Write a commit message first.');
  await git(root, ['commit', ...(opts && opts.all ? ['-a'] : []), '-F', '-'], { input: msg + '\n' });
  return (await git(root, ['rev-parse', '--short', 'HEAD'])).trim();
}

/** Local and remote branches. */
export async function branches(root: string): Promise<GitBranch[]> {
  const out = await git(root, ['for-each-ref', '--format=%(refname)%00%(HEAD)%00%(upstream:short)', 'refs/heads', 'refs/remotes']);
  return out.split('\n').filter(Boolean).map((l) => {
    const [ref, head, up] = l.split('\0');
    const remote = ref.startsWith('refs/remotes/');
    return { name: ref.replace(/^refs\/(heads|remotes)\//, ''), current: head === '*', remote, upstream: up || undefined };
  }).filter((b) => !/\/HEAD$/.test(b.name));
}

/** Check a branch name with git's own rules. */
async function checkBranch(root: string, name: string): Promise<string> {
  const n = String(name || '').trim();
  if (!n || n.startsWith('-')) throw new Error('Not a valid branch name.');
  try { await git(root, ['check-ref-format', '--branch', n]); } catch { throw new Error(`"${n}" is not a valid branch name.`); }
  return n;
}

/** Switch to a branch (a remote branch makes a local tracking branch). Refuses when local changes would be overwritten. */
export async function checkout(root: string, name: string): Promise<void> {
  const n = await checkBranch(root, name);
  const all = await branches(root);
  const local = all.find((b) => !b.remote && b.name === n);
  const remote = all.find((b) => b.remote && b.name === n);
  if (local) await git(root, ['switch', n]);
  else if (remote) await git(root, ['switch', '--track', n]);
  else throw new Error(`No branch "${n}".`);
}

/** Create a branch from HEAD and switch to it. */
export async function createBranch(root: string, name: string): Promise<void> {
  const n = await checkBranch(root, name);
  await git(root, ['switch', '-c', n]);
}

/** Fetch from all remotes. */
export async function fetchAll(root: string): Promise<void> { await git(root, ['fetch', '--all', '--prune'], { timeoutMs: 120000 }); }
/** Pull (fast-forward only, so it never creates a merge on its own). */
export async function pull(root: string): Promise<void> { await git(root, ['pull', '--ff-only'], { timeoutMs: 120000 }); }
/** Push the current branch; sets the upstream on the first push. */
export async function push(root: string): Promise<void> {
  const st = await status(root);
  if (st.detached) throw new Error('Not on a branch (detached HEAD).');
  if (st.upstream) await git(root, ['push'], { timeoutMs: 120000 });
  else {
    const remotes = (await git(root, ['remote'])).split('\n').filter(Boolean);
    if (!remotes.length) throw new Error('This repository has no remote to push to.');
    await git(root, ['push', '--set-upstream', remotes.includes('origin') ? 'origin' : remotes[0], st.branch], { timeoutMs: 120000 });
  }
}

/** A file's text at a revision ('HEAD', a sha, or ':' for the staged version); '' when it does not exist there. */
export async function show(root: string, rel: string, rev = 'HEAD'): Promise<string> {
  const [p] = checkPaths(root, [rel]);
  if (rev !== ':' && !/^[0-9a-zA-Z_./~^-]+$/.test(rev)) throw new Error('Not a revision.');
  try { return await git(root, ['show', `${rev === ':' ? '' : rev}:./${p}`]); } catch { return ''; }
}

/** Commits, newest first; for one file, following renames. */
export async function log(root: string, opts?: { file?: string; limit?: number }): Promise<GitCommit[]> {
  const limit = Math.min(500, Math.max(1, (opts && opts.limit) || 50));
  const args = ['log', `-n${limit}`, '--format=%H%x1f%h%x1f%an%x1f%aI%x1f%s%x1e'];
  if (opts && opts.file) args.push('--follow', '--', checkPaths(root, [opts.file])[0]);
  let out = '';
  try { out = await git(root, args); } catch (e) { if (/does not have any commits/.test((e as Error).message)) return []; throw e; }
  return out.split('\x1e').map((r) => r.trim()).filter(Boolean).map((r) => { const [sha, short, author, date, subject] = r.split('\x1f'); return { sha, short, author, date, subject }; });
}

/** A file before and after a commit (for the history diff). */
export async function commitFile(root: string, sha: string, rel: string): Promise<{ before: string; after: string }> {
  if (!/^[0-9a-f]{4,40}$/.test(sha)) throw new Error('Not a commit.');
  return { before: await show(root, rel, `${sha}^`), after: await show(root, rel, sha) };
}

/** Changed line ranges of a file's working copy against HEAD (from a zero-context diff). */
export async function lineMarks(root: string, rel: string): Promise<LineMark[]> {
  const [p] = checkPaths(root, [rel]);
  let out = '';
  try { out = await git(root, ['diff', '--no-color', '--no-ext-diff', '-U0', 'HEAD', '--', p]); } catch { return []; }
  const marks: LineMark[] = [];
  for (const m of out.matchAll(/^@@ -\d+(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/gm)) {
    const del = m[1] === undefined ? 1 : +m[1];
    const start = +m[2];
    const add = m[3] === undefined ? 1 : +m[3];
    if (add === 0) marks.push({ line: Math.max(1, start), end: Math.max(1, start), kind: 'deleted' });
    else marks.push({ line: start, end: start + add - 1, kind: del === 0 ? 'added' : 'modified' });
  }
  return marks;
}

/** A full commit id. */
const SHA = /^[0-9a-f]{40}$/;

/** The commit HEAD points at. */
export async function headSha(root: string): Promise<string> {
  return (await git(root, ['rev-parse', 'HEAD'])).trim();
}

/** Add a detached worktree of the repository at `dir` (outside the repository), checked out at `base` (default HEAD); returns the base commit. Used for remote tasks: an agent works there, never in the developer's checkout. */
export async function worktreeAdd(root: string, dir: string, base = 'HEAD'): Promise<string> {
  if (base !== 'HEAD' && !SHA.test(base)) throw new Error('Not a commit.');
  const top = (await git(root, ['rev-parse', '--show-toplevel'])).trim();
  const abs = path.resolve(dir);
  if (abs === top || abs.startsWith(top + path.sep)) throw new Error('A worktree must be outside the repository.');
  const sha = (await git(root, ['rev-parse', base])).trim();
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  await git(root, ['worktree', 'add', '--detach', '--', abs, sha], { timeoutMs: 120000 });
  return sha;
}

/** Remove a worktree added by worktreeAdd (and its files, even with changes), then prune the repository's worktree list. */
export async function worktreeRemove(root: string, dir: string): Promise<void> {
  try { await git(root, ['worktree', 'remove', '--force', '--', path.resolve(dir)]); } catch { fs.rmSync(dir, { recursive: true, force: true }); }
  await git(root, ['worktree', 'prune']).catch(() => '');
}

/** Everything a worktree changed since `base` (committed or not, new files included) as one binary-safe patch with repository-relative paths; '' when nothing changed. Stages the worktree's own index (never the developer's). */
export async function diffBetween(worktree: string, base: string): Promise<string> {
  if (!SHA.test(base)) throw new Error('Not a commit.');
  await git(worktree, ['add', '-A', '--', '.']);
  return git(worktree, ['diff', '--cached', '--binary', '--no-color', '--no-ext-diff', base, '--'], { timeoutMs: 120000 });
}

/** The repository-relative files a patch touches. */
export function patchFiles(patch: string): string[] {
  const files = new Set<string>();
  for (const m of patch.matchAll(/^diff --git a\/(.+?) b\/(.+)$/gm)) files.add(m[2]);
  return [...files];
}

/** Apply a patch (from diffBetween) to a checkout, or take it back out (`reverse`). Checks first and changes nothing when any part does not apply (or, with `threeWay`, merges like `git apply --3way`); every touched path must stay inside the checkout. */
export async function applyPatch(root: string, patch: string, opts: { reverse?: boolean; threeWay?: boolean; check?: boolean } = {}): Promise<string[]> {
  const files = patchFiles(patch);
  if (!files.length) return [];
  checkPaths(root, files);
  const args = ['apply', '--whitespace=nowarn', ...(opts.reverse ? ['-R'] : []), ...(opts.threeWay ? ['--3way'] : [])];
  await git(root, [...args, '--check', '-'], { input: patch });
  if (!opts.check) await git(root, [...args, '-'], { input: patch });
  return files;
}
