/*
 * Integrated terminal sessions (like VS Code's terminal panel).
 *
 * Backends, tried in order (CODEATLAS_TERM_BACKEND=pty|python|script|pipe forces one):
 *   pty     node-pty (N-API; prebuilt for macOS / Windows, built on Linux) — full PTY + resize
 *   python  `python3 -c "import pty…"` — a real pseudo-terminal from Python's pty module;
 *           unlike script(1) it accepts a pipe/socket as stdin (macOS `script` does not)
 *   script  util-linux `script(1)` (Linux only)
 *   pipe    plain pipes (line based; Windows fallback)
 * A backend that dies within a moment with an error is replaced by the next one,
 * and the reason is shown in the tab.
 */
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { spawn, spawnSync, type ChildProcessWithoutNullStreams } from 'child_process';

/** How a terminal gets its pseudo-terminal: node-pty, python, script(1) or plain pipes. */
export type TerminalBackend = 'pty' | 'python' | 'script' | 'pipe';

/** A running terminal: write, resize, kill and receive output. */
export interface TerminalSession {
  id: number;
  backend: TerminalBackend;
  shell: string;
  cwd: string;
  title?: string;
  write(data: string): void;
  resize(cols: number, rows: number): void;
  kill(): void;
}

/** The subset of a node-pty process the terminal uses. */
interface PtyProcess {
  onData(cb: (d: string) => void): void;
  onExit(cb: (e: { exitCode: number }) => void): void;
  write(d: string): void;
  resize(c: number, r: number): void;
  kill(): void;
}
/** The subset of the node-pty module the terminal uses. */
interface PtyModule { spawn(file: string, args: string[], opts: Record<string, unknown>): PtyProcess }

let ptyModule: PtyModule | null | undefined;
let ptyError = '';

/** The node-pty native binary for this platform, if present (build/ or prebuilds/). */
function ptyBinary(dir: string): string | null {
  const cands = [path.join(dir, 'build', 'Release', 'pty.node'), path.join(dir, 'build', 'Debug', 'pty.node'), path.join(dir, 'prebuilds', `${process.platform}-${process.arch}`, 'pty.node')];
  return cands.find((f) => fs.existsSync(f)) || null;
}

/** Load node-pty (a built or prebuilt binary) or return null when it is unavailable. */
function loadPty(): PtyModule | null {
  if (ptyModule !== undefined) return ptyModule;
  try {
    const dir = path.dirname(require.resolve('node-pty/package.json')).replace(/app\.asar([\\/])/, 'app.asar.unpacked$1');
    if (!ptyBinary(dir)) throw new Error('node-pty has no native binary for this platform');
    // macOS: npm can drop the exec bit of the prebuilt spawn-helper (posix_spawnp failed).
    const helper = path.join(dir, 'prebuilds', `${process.platform}-${process.arch}`, 'spawn-helper');
    try { if (fs.existsSync(helper)) fs.chmodSync(helper, 0o755); } catch { /* read-only install */ }
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    ptyModule = require('node-pty') as PtyModule;
    const probe = ptyModule.spawn(process.platform === 'win32' ? 'cmd.exe' : '/bin/sh', process.platform === 'win32' ? ['/c', 'exit'] : ['-c', 'exit 0'], { cols: 10, rows: 2 });
    probe.kill();
  } catch (e) {
    ptyError = (e as Error).message;
    ptyModule = null;
  }
  return ptyModule;
}

let python: string | null | undefined;
/** Find a python3 executable for the pty fallback, or null. */
function findPython(): string | null {
  if (python !== undefined) return python;
  python = null;
  for (const c of ['python3', '/usr/bin/python3', '/opt/homebrew/bin/python3', '/usr/local/bin/python3']) {
    try { if (spawnSync(c, ['-c', 'import pty, termios'], { timeout: 4000 }).status === 0) { python = c; break; } } catch { /* next */ }
  }
  return python;
}

/** The shell to run: the user's setting, else $SHELL, else the platform default. */
export function defaultShell(setting?: string): string {
  if (setting) return setting;
  if (process.platform === 'win32') return process.env.COMSPEC && /powershell|pwsh/i.test(process.env.COMSPEC) ? process.env.COMSPEC : 'powershell.exe';
  return process.env.SHELL || (process.platform === 'darwin' ? '/bin/zsh' : '/bin/bash');
}

/** Backends to try here, in order. */
export function backendOrder(): TerminalBackend[] {
  const forced = process.env.CODEATLAS_TERM_BACKEND as TerminalBackend | undefined;
  if (forced && ['pty', 'python', 'script', 'pipe'].includes(forced)) return [forced];
  if (process.platform === 'win32') return ['pty', 'pipe'];
  return process.platform === 'linux' ? ['pty', 'python', 'script', 'pipe'] : ['pty', 'python', 'pipe'];
}

/** Python pty bridge: runs argv in a pseudo-terminal, copying our stdin/stdout. Resize via TIOCSWINSZ on a control message is not supported, so the size is set once. */
const PY_BRIDGE = [
  'import os, pty, sys, struct, fcntl, termios',
  'cols, rows = int(sys.argv[1]), int(sys.argv[2])',
  'def setsize(fd):',
  '    try: fcntl.ioctl(fd, termios.TIOCSWINSZ, struct.pack("HHHH", rows, cols, 0, 0))',
  '    except Exception: pass',
  'pid, fd = pty.fork()',
  'if pid == 0:',
  '    os.execvp(sys.argv[3], sys.argv[3:])',
  'setsize(fd)',
  'import select',
  'code = 0',
  'while True:',
  '    try: r, _, _ = select.select([fd, 0], [], [])',
  '    except InterruptedError: continue',
  '    if fd in r:',
  '        try: data = os.read(fd, 65536)',
  '        except OSError: data = b""',
  '        if not data: break',
  '        os.write(1, data)',
  '    if 0 in r:',
  '        data = os.read(0, 65536)',
  '        if not data: break',
  '        os.write(fd, data)',
  '_, status = os.waitpid(pid, 0)',
  'sys.exit(os.waitstatus_to_exitcode(status) if hasattr(os, "waitstatus_to_exitcode") else (status >> 8))',
].join('\n');

let seq = 0;

/** POSIX single-quote an argument for `script -c` (no secrets ever go into argv). */
export function shQuote(a: string): string { return /^[\w@%+=:,./-]+$/.test(a) ? a : `'${a.replace(/'/g, `'\\''`)}'`; }

/**
 * Start a shell (or, with `command`, one program such as the OpenWiki CLI) in
 * `cwd`. `env` is added to the child's environment only. Output and exit are
 * reported through the callbacks.
 */
export function createSession(opts: {
  cwd?: string; cols?: number; rows?: number; shell?: string;
  command?: { file: string; args: string[] }; env?: Record<string, string>; title?: string;
  onData: (data: string) => void; onExit: (code: number | null) => void;
}): TerminalSession {
  const id = ++seq;
  const cwd = opts.cwd || os.homedir();
  const shell = defaultShell(opts.shell);
  const cols = Math.max(20, opts.cols || 100), rows = Math.max(5, opts.rows || 24);
  const env: Record<string, string> = { ...(process.env as Record<string, string>), ...(opts.env || {}), TERM: 'xterm-256color', COLORTERM: 'truecolor', TERM_PROGRAM: 'CodeAtlas' };
  delete env.ELECTRON_RUN_AS_NODE;
  const cmd = opts.command;
  const title = opts.title;

  const target = cmd ? [cmd.file, ...cmd.args] : (process.platform === 'win32' ? [shell] : [shell, '-i']);
  const order = backendOrder();
  let current: TerminalSession | null = null;
  let switched = false;
  const sizedEnv = { ...env, COLUMNS: String(cols), LINES: String(rows) };

  const start = (i: number, note?: string): TerminalSession => {
    const backend = order[i];
    const started = Date.now();
    let early = '';
    const next = (why: string): boolean => {
      // Died almost immediately with an error: try the next backend once.
      // Only for interactive shells: a one-off command's early failure is its real result.
      if (cmd || Date.now() - started > 1500 || i + 1 >= order.length) return false;
      switched = true;
      current = start(i + 1, `[${backend} backend failed: ${why.trim().split('\n').pop() || 'exited'} — using ${order[i + 1]}]`);
      return true;
    };
    if (note) setTimeout(() => opts.onData(`\x1b[2m${note}\x1b[0m\r\n`), 0);

    if (backend === 'pty') {
      const pty = loadPty();
      if (!pty) return i + 1 < order.length ? start(i + 1, note || (process.env.CODEATLAS_TERM_BACKEND ? `[node-pty unavailable: ${ptyError}]` : undefined)) : fail(ptyError);
      let p: PtyProcess;
      try { p = pty.spawn(target[0], target.slice(1), { name: 'xterm-256color', cols, rows, cwd, env }); } catch (e) {
        return i + 1 < order.length ? start(i + 1, `[node-pty failed: ${(e as Error).message} — using ${order[i + 1]}]`) : fail((e as Error).message);
      }
      p.onData((d) => { if (current && current.backend === 'pty') opts.onData(d); });
      p.onExit((e) => { if (!(e.exitCode && next(`exit ${e.exitCode}`))) opts.onExit(e.exitCode); });
      return {
        id, backend, shell: cmd ? cmd.file : shell, cwd, title,
        write: (d) => p.write(d),
        resize: (c, r) => { try { p.resize(Math.max(20, c), Math.max(5, r)); } catch { /* exited */ } },
        kill: () => { try { p.kill(); } catch { /* exited */ } },
      };
    }

    let child: ChildProcessWithoutNullStreams;
    if (backend === 'python') {
      const py = findPython();
      if (!py) return i + 1 < order.length ? start(i + 1, note) : fail('python3 not found');
      child = spawn(py, ['-c', PY_BRIDGE, String(cols), String(rows), ...target], { cwd, env: sizedEnv });
    } else if (backend === 'script') {
      // util-linux script: -q quiet, -f flush, -e return child's exit code, -c command
      child = spawn('script', ['-qfec', `stty cols ${cols} rows ${rows} 2>/dev/null; exec ${target.map(shQuote).join(' ')}`, '/dev/null'], { cwd, env: sizedEnv });
    } else {
      const sh = cmd ? cmd.file : shell;
      const args = cmd ? cmd.args : (shell.toLowerCase().includes('powershell') || shell.toLowerCase().includes('pwsh') ? ['-NoLogo'] : []);
      child = spawn(sh, args, { cwd, env: sizedEnv });
    }
    const mine = () => !switched || current === session;
    child.stdout.on('data', (d: Buffer) => { if (mine()) opts.onData(d.toString()); });
    child.stderr.on('data', (d: Buffer) => { early += d.toString(); if (mine()) opts.onData(d.toString()); });
    child.on('error', (e) => { if (!next(e.message)) { opts.onData(`\r\n[terminal error: ${e.message}]\r\n`); opts.onExit(null); } });
    child.on('close', (code) => { if (!(code && next(early || `exit ${code}`))) { if (mine()) opts.onExit(code); } });
    const session: TerminalSession = {
      id, backend, shell: cmd ? cmd.file : shell, cwd, title,
      // Pipes deliver typed text verbatim; a pty (python / script) handles echo and line editing.
      write: (d) => { if (!child.stdin.destroyed) child.stdin.write(backend === 'pipe' ? d.replace(/\r/g, process.platform === 'win32' ? '\r\n' : '\n') : d); },
      resize: () => { /* only node-pty supports live resize */ },
      kill: () => { try { child.kill(); } catch { /* exited */ } },
    };
    return session;
  };
  const fail = (why: string): TerminalSession => {
    setTimeout(() => { opts.onData(`[no terminal backend available: ${why}]\r\n`); opts.onExit(null); }, 0);
    return { id, backend: 'pipe', shell, cwd, title, write: () => undefined, resize: () => undefined, kill: () => undefined };
  };

  current = start(0);
  const first = current;
  // Delegate to whichever backend is live (a fast failure may have switched it).
  return {
    /** The terminal session object; its backend is whichever backend is currently running. */
    id, /** The backend currently running (it changes when a backend fails early). */ get backend() { return (current || first).backend; }, shell: first.shell, cwd, title,
    write: (d) => (current || first).write(d),
    resize: (c, r) => (current || first).resize(c, r),
    kill: () => (current || first).kill(),
  };
}
