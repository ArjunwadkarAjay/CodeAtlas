/*
 * Git checkpoints around an agent turn: whatever tool the agent used to change
 * files (its own edit tool, a shell, a formatter), the files that differ after
 * the turn get their "before" content saved as a snapshot, so the app can show
 * the diff and revert — for any agent engine. Needs a git repository; outside
 * one, only writes that go through the app (ACP fs/write) are snapshotted.
 */
import * as fs from 'fs';
import * as path from 'path';
import { execFile } from 'child_process';
import { snapshotFile } from './snapshots.js';

/** The working tree before a turn: content of every file that was already dirty. */
export interface Turn { top: string; dirty: Map<string, string | null> }

/** Run git in a folder; ok and stdout (never throws). */
function git(cwd: string, args: string[]): Promise<{ ok: boolean; out: string }> {
  return new Promise((resolve) => execFile('git', args, { cwd, maxBuffer: 256 * 1024 * 1024, windowsHide: true, encoding: 'utf8' }, (err, out) => resolve({ ok: !err, out: String(out || '') })));
}

/** Paths (relative to the repository top) that git status reports as changed or untracked. */
async function statusPaths(top: string): Promise<string[]> {
  const r = await git(top, ['status', '--porcelain=v1', '-z', '-uall']);
  if (!r.ok) return [];
  const parts = r.out.split('\0');
  const out: string[] = [];
  for (let i = 0; i < parts.length; i++) {
    const e = parts[i];
    if (e.length < 4) continue;
    out.push(e.slice(3));
    if (e[0] === 'R' || e[0] === 'C') { out.push(parts[i + 1]); i++; } // renames: new, then old
  }
  return out;
}

/** A folder's real path (symlinks and Windows short names resolved), or the path as given. git reports the real one, so both sides of a comparison must use it (macOS /var → /private/var, Windows RUNNER~1). */
const real = (p: string): string => { try { return fs.realpathSync.native(p); } catch { return p; } };

/** Read a file as text, or null when it does not exist. */
const read = (abs: string): string | null => { try { return fs.readFileSync(abs, 'utf8'); } catch { return null; } };

/** Record the dirty files before a turn (null when the folder is not in a git repository). The repository top is kept as its real path. */
export async function beginTurn(root: string): Promise<Turn | null> {
  const t = await git(root, ['rev-parse', '--show-toplevel']);
  if (!t.ok) return null;
  const top = real(t.out.trim());
  const dirty = new Map<string, string | null>();
  for (const p of await statusPaths(top)) dirty.set(p, read(path.join(top, p)));
  return { top, dirty };
}

/** After a turn: snapshot the "before" of every file that changed during it; returns them (relative to root, compared by real path so a symlinked or short root still matches). */
export async function endTurn(root: string, outDir: string, turn: Turn): Promise<string[]> {
  const now = new Set(await statusPaths(turn.top));
  const base = real(root); // the same spelling as turn.top, so a symlinked or short root path still matches
  const changed: string[] = [];
  for (const p of new Set([...now, ...turn.dirty.keys()])) {
    const abs = path.join(turn.top, p);
    const rel = path.relative(base, abs).split(path.sep).join('/');
    if (rel.startsWith('..')) continue;
    const after = read(abs);
    let before: string | null;
    if (turn.dirty.has(p)) before = turn.dirty.get(p)!;
    else { const h = await git(turn.top, ['show', `HEAD:${p}`]); before = h.ok ? h.out : null; }
    if (before === after) continue;
    if ((before && before.includes('\u0000')) || (after && after.includes('\u0000'))) continue; // binary: not revertible as text
    snapshotFile(root, outDir, rel, { existed: before !== null, content: before });
    changed.push(rel);
  }
  return changed;
}
