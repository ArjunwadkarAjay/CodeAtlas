/*
 * Shared helpers for the Code OSS shell scripts: paths, the pinned upstream,
 * the Node 24 toolchain Code OSS needs, and running commands without a shell.
 */
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

/** The ide/ folder. */
export const IDE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
/** The Code Atlas repository root. */
export const ROOT = path.resolve(IDE, '..');
/** The fetched Code OSS checkout (gitignored). */
export const UP = process.env.CODEATLAS_UPSTREAM_DIR || path.join(IDE, '.upstream');
/** The pinned upstream: repo, tag, commit, node and pnpm versions. */
export const PIN = JSON.parse(fs.readFileSync(path.join(IDE, 'upstream.json'), 'utf8'));

/** Print a step. */
export function log(msg) { process.stdout.write(`[ide] ${msg}\n`); }

/** Run a command (no shell); throw with its output on failure. Returns stdout. */
export function run(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { encoding: 'utf8', stdio: opts.quiet ? 'pipe' : ['ignore', 'inherit', 'inherit'], maxBuffer: 1 << 28, ...opts });
  if (r.error) throw r.error;
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(' ')} failed (${r.status})${opts.quiet ? `\n${r.stdout}\n${r.stderr}` : ''}`);
  return r.stdout || '';
}

/** The folder of the pinned Node toolchain (downloaded once into ~/.cache/codeatlas-ide), or the current Node when it already matches. */
export function nodeBin() {
  if (process.versions.node === PIN.node) return path.dirname(process.execPath);
  const platform = { linux: 'linux', darwin: 'darwin', win32: 'win' }[process.platform];
  const arch = process.arch === 'arm64' ? 'arm64' : 'x64';
  const name = `node-v${PIN.node}-${platform}-${arch}`;
  const base = path.join(process.env.CODEATLAS_IDE_CACHE || path.join(os.homedir(), '.cache', 'codeatlas-ide'), name);
  const bin = process.platform === 'win32' ? base : path.join(base, 'bin');
  if (!fs.existsSync(path.join(bin, process.platform === 'win32' ? 'node.exe' : 'node'))) {
    if (process.platform === 'win32') throw new Error(`Install Node ${PIN.node} and run the ide scripts with it.`);
    fs.mkdirSync(path.dirname(base), { recursive: true });
    log(`downloading Node ${PIN.node}`);
    const tar = path.join(path.dirname(base), `${name}.tar.xz`);
    run('curl', ['-sSfL', '-o', tar, `https://nodejs.org/dist/v${PIN.node}/${name}.tar.xz`]);
    run('tar', ['-xJf', tar, '-C', path.dirname(base)]);
    fs.rmSync(tar);
  }
  return bin;
}

/** Environment with the pinned Node (and pnpm installed into it) first on PATH. */
export function toolEnv(extra = {}) {
  const bin = nodeBin();
  const env = { ...process.env, PATH: `${bin}${path.delimiter}${process.env.PATH}`, ...extra };
  const pnpm = path.join(bin, process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm');
  if (!fs.existsSync(pnpm)) run(path.join(bin, 'npm'), ['i', '-g', `pnpm@${PIN.pnpm}`], { env, quiet: true });
  return env;
}

/** Copy a folder recursively, skipping names in `skip`. */
export function copyDir(from, to, skip = new Set()) {
  fs.mkdirSync(to, { recursive: true });
  for (const e of fs.readdirSync(from, { withFileTypes: true })) {
    if (skip.has(e.name)) continue;
    const a = path.join(from, e.name), b = path.join(to, e.name);
    if (e.isDirectory()) copyDir(a, b, skip); else fs.copyFileSync(a, b);
  }
}
