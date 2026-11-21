/*
 * Integrated terminal sessions (like VS Code's terminal panel).
 *
 * Preferred backend: node-pty (optional native dependency, rebuilt for
 * Electron on install). Fallbacks when it cannot be loaded:
 *   - Linux / macOS: `script(1)` allocates a real pseudo-terminal, so shells,
 *     prompts, colours and interactive programs work (no live resize).
 *   - Windows: PowerShell over plain pipes (line based).
 */
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { spawn, type ChildProcessWithoutNullStreams } from 'child_process';

export type TerminalBackend = 'pty' | 'script' | 'pipe';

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

interface PtyProcess {
  onData(cb: (d: string) => void): void;
  onExit(cb: (e: { exitCode: number }) => void): void;
  write(d: string): void;
  resize(c: number, r: number): void;
  kill(): void;
}
interface PtyModule { spawn(file: string, args: string[], opts: Record<string, unknown>): PtyProcess }

let ptyModule: PtyModule | null | undefined;
function loadPty(): PtyModule | null {
  if (ptyModule !== undefined) return ptyModule;
  try {
    // Only load node-pty when its native binary was built (it logs noisily otherwise).
    const dir = path.dirname(require.resolve('node-pty/package.json')).replace(/app\.asar([\\/])/, 'app.asar.unpacked$1');
    if (!['Release', 'Debug'].some((b) => fs.existsSync(path.join(dir, 'build', b, 'pty.node')))) throw new Error('node-pty not built');
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    ptyModule = require('node-pty') as PtyModule;
    // A module built for plain Node fails only when used, so probe it once.
    const probe = ptyModule.spawn(process.platform === 'win32' ? 'cmd.exe' : '/bin/sh', process.platform === 'win32' ? ['/c', 'exit'] : ['-c', 'exit 0'], { cols: 10, rows: 2 });
    probe.kill();
  } catch {
    ptyModule = null;
  }
  return ptyModule;
}

export function defaultShell(setting?: string): string {
  if (setting) return setting;
  if (process.platform === 'win32') return process.env.COMSPEC && /powershell|pwsh/i.test(process.env.COMSPEC) ? process.env.COMSPEC : 'powershell.exe';
  return process.env.SHELL || (process.platform === 'darwin' ? '/bin/zsh' : '/bin/bash');
}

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

  const pty = loadPty();
  if (pty) {
    const p = pty.spawn(cmd ? cmd.file : shell, cmd ? cmd.args : [], { name: 'xterm-256color', cols, rows, cwd, env });
    p.onData(opts.onData);
    p.onExit((e) => opts.onExit(e.exitCode));
    return {
      id, backend: 'pty', shell: cmd ? cmd.file : shell, cwd, title,
      write: (d) => p.write(d),
      resize: (c, r) => { try { p.resize(Math.max(20, c), Math.max(5, r)); } catch { /* exited */ } },
      kill: () => { try { p.kill(); } catch { /* exited */ } },
    };
  }

  let child: ChildProcessWithoutNullStreams;
  let backend: TerminalBackend;
  const sizedEnv = { ...env, COLUMNS: String(cols), LINES: String(rows) };
  const target = cmd ? [cmd.file, ...cmd.args].map(shQuote).join(' ') : `${shell} -i`;
  if (process.platform === 'linux') {
    // util-linux script: -q quiet, -f flush, -e return child's exit code, -c command
    child = spawn('script', ['-qfec', `stty cols ${cols} rows ${rows} 2>/dev/null; exec ${target}`, '/dev/null'], { cwd, env: sizedEnv });
    backend = 'script';
  } else if (process.platform === 'darwin') {
    child = spawn('script', ['-q', '/dev/null', ...(cmd ? [cmd.file, ...cmd.args] : [shell, '-i'])], { cwd, env: sizedEnv });
    backend = 'script';
  } else if (cmd) {
    child = spawn(cmd.file, cmd.args, { cwd, env: sizedEnv });
    backend = 'pipe';
  } else {
    child = spawn(shell, shell.toLowerCase().includes('powershell') || shell.toLowerCase().includes('pwsh') ? ['-NoLogo'] : [], { cwd, env: sizedEnv });
    backend = 'pipe';
  }
  child.stdout.on('data', (d: Buffer) => opts.onData(d.toString()));
  child.stderr.on('data', (d: Buffer) => opts.onData(d.toString()));
  child.on('error', (e) => { opts.onData(`\r\n[terminal error: ${e.message}]\r\n`); opts.onExit(null); });
  child.on('close', (code) => opts.onExit(code));
  return {
    id, backend, shell: cmd ? cmd.file : shell, cwd, title,
    // Pipes deliver typed text verbatim; the pty inside `script` handles echo / line editing.
    write: (d) => { if (!child.stdin.destroyed) child.stdin.write(backend === 'pipe' ? d.replace(/\r/g, '\r\n') : d); },
    resize: () => { /* not supported without node-pty */ },
    kill: () => { try { child.kill(); } catch { /* exited */ } },
  };
}
