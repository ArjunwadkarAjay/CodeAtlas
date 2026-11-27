/*
 * Parse files in parallel. Parsing with the ast-grep napi bindings is CPU-bound, so a large
 * repository is split over a pool of worker threads (cores − 1). Each worker loads the language
 * packs once, then reads, hashes and parses the files it is given; a file whose hash matches the
 * cached one comes back as "same" (its cached facts are reused). Small jobs run in this thread
 * (a pool costs more than it saves), and so does everything if a worker cannot start.
 */
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as crypto from 'crypto';
import { Worker } from 'worker_threads';
import { extract, loadPacks, packForLang, type FileFacts, type Pack } from './astgrep.js';

/** One file to parse: where it is, its language, the hash it had last time (if cached). */
export interface ParseJob { rel: string; abs: string; lang: string; prevHash?: string }
/** A parsed file: its content hash and facts (null facts: the hash matched `prevHash`, reuse the cache). `parsed`: a grammar ran on it. */
export interface ParseResult { rel: string; hash: string; facts: FileFacts | null; parsed: boolean }

/** Files over this size are listed but not parsed. */
export const MAX_PARSE_BYTES = 1024 * 1024;
/** Below this many files, parsing stays in this thread. */
export const POOL_MIN_FILES = 400;

/** Read, hash and parse one file (shared by the workers and the in-thread path). */
export function parseOne(job: ParseJob, packs: Map<string, Pack>): ParseResult {
  let text = '';
  try { if (fs.statSync(job.abs).size <= MAX_PARSE_BYTES) text = fs.readFileSync(job.abs, 'utf8'); } catch { text = ''; }
  const hash = crypto.createHash('sha1').update(text).digest('hex');
  if (job.prevHash && job.prevHash === hash) return { rel: job.rel, hash, facts: null, parsed: false };
  const pack = packForLang(packs, job.lang);
  if (pack && text && !/\u0000/.test(text.slice(0, 4000))) return { rel: job.rel, hash, facts: extract(job.lang, text, pack), parsed: true };
  return { rel: job.rel, hash, facts: { lang: job.lang || 'text', symbols: [], refs: [], imports: [], bases: [], typeHints: [] }, parsed: false };
}

/** How the last parseAll ran (in this thread, in the pool, or fell back after a worker failed), for the log and tests. */
export const lastRun: { mode: 'thread' | 'pool' | 'fallback'; error?: string } = { mode: 'thread' };

/** How many worker threads to use (cores − 1, at least 1; CODEATLAS_PARSE_THREADS overrides; 0 = none). */
export function poolSize(): number {
  const env = process.env.CODEATLAS_PARSE_THREADS;
  if (env != null && env !== '') return Math.max(0, parseInt(env, 10) || 0);
  const cores = typeof os.availableParallelism === 'function' ? os.availableParallelism() : os.cpus().length;
  return Math.max(1, Math.min(8, cores - 1));
}

/**
 * Parse many files: in a worker pool when there are enough of them, else in this thread.
 * Results come back in the jobs' order; `onDone` reports progress.
 */
export async function parseAll(jobs: ParseJob[], packDirs: string[], packs: Map<string, Pack>, onDone?: (n: number) => void): Promise<ParseResult[]> {
  const threads = poolSize();
  const min = process.env.CODEATLAS_POOL_MIN ? parseInt(process.env.CODEATLAS_POOL_MIN, 10) || POOL_MIN_FILES : POOL_MIN_FILES;
  if (jobs.length < min || threads === 0) { lastRun.mode = 'thread'; return inThread(jobs, packs, onDone); }
  try {
    const r = await inPool(jobs, packDirs, threads, onDone);
    lastRun.mode = 'pool';
    return r;
  } catch (e) {
    lastRun.mode = 'fallback'; lastRun.error = (e as Error).message;
    return inThread(jobs, packs, onDone); // workers unavailable (e.g. a packaging problem): still index
  }
}

/** Parse in this thread. */
function inThread(jobs: ParseJob[], packs: Map<string, Pack>, onDone?: (n: number) => void): ParseResult[] {
  const out: ParseResult[] = [];
  for (const j of jobs) { out.push(parseOne(j, packs)); if (onDone && out.length % 500 === 0) onDone(out.length); }
  return out;
}

/** Parse in `threads` workers, handing out chunks so fast workers take more. */
function inPool(jobs: ParseJob[], packDirs: string[], threads: number, onDone?: (n: number) => void): Promise<ParseResult[]> {
  const CHUNK = 64;
  const results: ParseResult[] = new Array(jobs.length);
  let next = 0, done = 0, failed = false;
  const workers: Worker[] = [];
  return new Promise((resolve, reject) => {
    /** Stop every worker and settle the promise. */
    const finish = (err?: Error) => {
      for (const w of workers) void w.terminate();
      if (err) reject(err); else resolve(results);
    };
    /** Give a worker the next chunk, or let it go. */
    const feed = (w: Worker) => {
      if (next >= jobs.length) { void w.terminate(); return; }
      const start = next;
      next = Math.min(jobs.length, next + CHUNK);
      w.postMessage({ start, jobs: jobs.slice(start, next) });
    };
    for (let i = 0; i < Math.min(threads, Math.ceil(jobs.length / CHUNK)); i++) {
      const w = new Worker(workerFile(), { workerData: { packDirs } });
      workers.push(w);
      w.on('message', (m: { start: number; results: ParseResult[] }) => {
        for (let k = 0; k < m.results.length; k++) results[m.start + k] = m.results[k];
        done += m.results.length;
        if (onDone) onDone(done);
        if (done >= jobs.length) finish(); else feed(w);
      });
      w.on('error', (e) => { if (!failed) { failed = true; finish(e); } });
      feed(w);
    }
  });
}

/** The worker script; in a packaged app, its unpacked copy (dist/node is unpacked from the asar archive). */
function workerFile(): string {
  const f = path.join(__dirname, 'parse-worker.js');
  const unpacked = f.replace(/app\.asar([\\/])/, 'app.asar.unpacked$1');
  return unpacked !== f && fs.existsSync(unpacked) ? unpacked : f;
}

/** Load the packs for a worker (exported for the worker module). */
export const workerPacks = (packDirs: string[]) => loadPacks(packDirs);
