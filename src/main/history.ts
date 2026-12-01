/*
 * Health signals from version control (one `git log` over the last months, cached per HEAD):
 *
 *   churn            commits and lines added / deleted per file; relative churn = churned lines / file size
 *                    (Nagappan & Ball, ICSE 2005: relative churn predicts defect density, absolute churn does not)
 *   hotspots         change frequency × complexity (Tornhill, "Your Code as a Crime Scene"): the few files where
 *                    effort and defects concentrate
 *   change coupling  files that change together in the same commits (temporal coupling): degree = shared
 *                    commits / average commits of the two
 *   knowledge        authorship per file by Degree of Authorship (Fritz et al.; used by Avelino et al., ICPC 2016)
 *                    and the truck factor: how many top authors leaving orphans more than half of the files
 *
 * Nothing is written into the repository; git runs without a shell.
 */
import * as fs from 'fs';
import * as path from 'path';
import * as crypto from 'crypto';
import { execFile } from 'child_process';

/** Per-file history. */
export interface FileHistory { commits: number; added: number; deleted: number; authors: number; lastMs: number; owner?: string; ownerShare?: number }
/** Files changing together. */
export interface CoupledPair { a: string; b: string; shared: number; degree: number }
/** The history of a repository over a window. */
export interface RepoHistory {
  months: number; commits: number; authors: number; rev: string | null;
  files: Record<string, FileHistory>;
  coupling: CoupledPair[];
  /** top authors whose leaving orphans most files (Avelino et al.) */
  truckFactor: number; truckAuthors: string[];
}

/** Run git (no shell); null on failure. */
function git(cwd: string, args: string[]): Promise<string | null> {
  return new Promise((resolve) => execFile('git', args, { cwd, maxBuffer: 512 * 1024 * 1024, windowsHide: true }, (err, out) => resolve(err ? null : String(out))));
}

/** One commit as logged. */
interface Commit { author: string; at: number; files: { path: string; added: number; deleted: number }[] }

/** Parse `git log --numstat` output written with the separators below. */
export function parseLog(out: string): Commit[] {
  const commits: Commit[] = [];
  for (const block of out.split('\u001e')) {
    const lines = block.split('\n');
    const head = lines[0];
    if (!head || !head.includes('\u001f')) continue;
    const [, name, email, at] = head.split('\u001f');
    const files: Commit['files'] = [];
    for (const l of lines.slice(1)) {
      const m = /^(\d+|-)\t(\d+|-)\t(.+)$/.exec(l);
      if (m) files.push({ path: m[3], added: m[1] === '-' ? 0 : Number(m[1]), deleted: m[2] === '-' ? 0 : Number(m[2]) });
    }
    commits.push({ author: (email || name || '?').toLowerCase(), at: Number(at) * 1000, files });
  }
  return commits;
}

/** Degree of Authorship of an author for a file (Fritz et al. 2014): first authorship, own deliveries, others' changes. */
const doa = (first: boolean, own: number, others: number) => 3.293 + 1.098 * (first ? 1 : 0) + 0.164 * own - 0.321 * Math.log(1 + others);

/** Compute the history signals from commits (newest first, as git logs them). Pure, for tests. */
export function analyzeHistory(commits: Commit[], files: Set<string>, months: number, rev: string | null): RepoHistory {
  const per = new Map<string, { commits: number; added: number; deleted: number; byAuthor: Map<string, number>; first?: string; lastMs: number }>();
  const pair = new Map<string, number>();
  const authors = new Set<string>();
  for (const c of commits) {
    authors.add(c.author);
    const touched = c.files.map((f) => f.path).filter((p) => files.has(p));
    for (const f of c.files) {
      if (!files.has(f.path)) continue;
      let e = per.get(f.path);
      if (!e) { e = { commits: 0, added: 0, deleted: 0, byAuthor: new Map(), lastMs: c.at }; per.set(f.path, e); }
      e.commits++; e.added += f.added; e.deleted += f.deleted;
      e.byAuthor.set(c.author, (e.byAuthor.get(c.author) || 0) + 1);
      e.first = c.author; // commits are newest first: the last seen is the earliest in the window
      e.lastMs = Math.max(e.lastMs, c.at);
    }
    // Change coupling: skip sweeping commits (formatting, renames), they couple everything.
    if (touched.length >= 2 && touched.length <= 30) {
      const t = [...new Set(touched)].sort();
      for (let i = 0; i < t.length; i++) for (let j = i + 1; j < t.length; j++) { const k = `${t[i]}\u0000${t[j]}`; pair.set(k, (pair.get(k) || 0) + 1); }
    }
  }
  const out: Record<string, FileHistory> = {};
  const authorsOf = new Map<string, Set<string>>(); // file → its authors by DOA
  for (const [f, e] of per) {
    let owner = '', top = 0;
    for (const [a, n] of e.byAuthor) if (n > top) { top = n; owner = a; }
    out[f] = { commits: e.commits, added: e.added, deleted: e.deleted, authors: e.byAuthor.size, lastMs: e.lastMs, owner, ownerShare: Math.round((top / e.commits) * 100) };
    const scores = [...e.byAuthor].map(([a, n]) => [a, doa(a === e.first, n, e.commits - n)] as const);
    const max = Math.max(...scores.map(([, s]) => s));
    authorsOf.set(f, new Set(scores.filter(([, s]) => s >= 3.293 && s / max > 0.75).map(([a]) => a)));
  }
  const coupling: CoupledPair[] = [];
  for (const [k, shared] of pair) {
    if (shared < 3) continue;
    const [a, b] = k.split('\u0000');
    const degree = shared / ((per.get(a)!.commits + per.get(b)!.commits) / 2);
    if (degree >= 0.3) coupling.push({ a, b, shared, degree: Math.round(degree * 100) / 100 });
  }
  coupling.sort((x, y) => y.degree - x.degree || y.shared - x.shared);
  // Truck factor: remove the author of most files until more than half of the files have no author left.
  const tracked = [...authorsOf.keys()];
  const removed: string[] = [];
  /** Files whose authors are all gone after removing these authors. */
  const orphaned = () => tracked.filter((f) => [...authorsOf.get(f)!].every((a) => removed.includes(a))).length;
  while (tracked.length && orphaned() <= tracked.length / 2) {
    const count = new Map<string, number>();
    for (const f of tracked) for (const a of authorsOf.get(f)!) if (!removed.includes(a)) count.set(a, (count.get(a) || 0) + 1);
    const next = [...count].sort((x, y) => y[1] - x[1])[0];
    if (!next) break;
    removed.push(next[0]);
  }
  return { months, commits: commits.length, authors: authors.size, rev, files: out, coupling: coupling.slice(0, 50), truckFactor: removed.length, truckAuthors: removed.slice(0, 5) };
}

/** The history of a repository over the last `months` (null without git), cached per HEAD in `cacheDir`. */
export async function repoHistory(root: string, files: string[], cacheDir: string, months = 12): Promise<RepoHistory | null> {
  const rev = (await git(root, ['rev-parse', 'HEAD']))?.trim() || null;
  if (!rev) return null;
  const key = crypto.createHash('sha1').update(`${path.resolve(root)}:${rev}:${months}`).digest('hex').slice(0, 16);
  const cache = path.join(cacheDir, `history-${key}.json`);
  const set = new Set(files);
  try { const c = JSON.parse(fs.readFileSync(cache, 'utf8')) as RepoHistory; return { ...c, files: Object.fromEntries(Object.entries(c.files).filter(([f]) => set.has(f))) }; } catch { /* compute */ }
  const out = await git(root, ['log', `--since=${months} months ago`, '--no-merges', '--no-renames', '--relative', '--numstat', '--format=%x1e%H%x1f%an%x1f%ae%x1f%at', '--', '.']);
  if (out == null) return null;
  const h = analyzeHistory(parseLog(out), set, months, rev);
  try { fs.mkdirSync(cacheDir, { recursive: true }); fs.writeFileSync(cache, JSON.stringify(h)); } catch { /* best effort */ }
  return h;
}
