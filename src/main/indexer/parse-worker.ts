/*
 * A parse worker (see parse-pool.ts): loads the language packs once, then reads, hashes and
 * parses each chunk of files it is sent and posts the results back.
 */
import { parentPort, workerData } from 'worker_threads';
import { parseOne, workerPacks, type ParseJob } from './parse-pool.js';

const packs = workerPacks((workerData as { packDirs: string[] }).packDirs);
if (parentPort) {
  const port = parentPort;
  port.on('message', (m: { start: number; jobs: ParseJob[] }) => {
    port.postMessage({ start: m.start, results: m.jobs.map((j) => parseOne(j, packs)) });
  });
}
