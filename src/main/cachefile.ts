/*
 * Cache files kept in memory between indexing runs. The watcher syncs a repository many times;
 * re-reading and re-parsing its parse cache (tens of MB of JSON) each time would dominate a
 * one-file update. The most recent cache of each kind stays in memory and is trusted while the
 * file on disk is the one it came from; writes happen in the background.
 */
import * as fs from 'fs';
import * as path from 'path';

/** The last cache read or written, kept in memory so the watcher's syncs do not re-read and re-parse it (null mtime: a write is pending). */
const memo = new Map<string, { data: unknown; mtimeMs: number | null }>();
/** Read a JSON cache file (from memory when it has not changed on disk). */
export function readCache<T>(file: string): T | null {
  const m = memo.get(file);
  let mtime = -1;
  try { mtime = fs.statSync(file).mtimeMs; } catch { /* none on disk */ }
  if (m && (m.mtimeMs === null || m.mtimeMs === mtime)) return m.data as T;
  try { const data = JSON.parse(fs.readFileSync(file, 'utf8')) as T; remember(file, data, mtime); return data; } catch { return null; }
}
/** Write a JSON cache file in the background (the in-memory copy serves reads meanwhile). */
export function writeCache(file: string, data: unknown): void {
  remember(file, data, null);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.promises.writeFile(file, JSON.stringify(data))
    .then(() => { const m = memo.get(file); if (m && m.data === data) m.mtimeMs = fs.statSync(file).mtimeMs; })
    .catch(() => { memo.delete(file); });
}
/** Keep one cache per kind in memory (the most recent repository). */
function remember(file: string, data: unknown, mtimeMs: number | null): void {
  for (const k of [...memo.keys()]) if (path.basename(k) === path.basename(file) && k !== file) memo.delete(k);
  memo.set(file, { data, mtimeMs });
}
