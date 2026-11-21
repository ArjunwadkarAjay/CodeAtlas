/*
 * Terminal backends: each one forced via CODEATLAS_TERM_BACKEND runs a shell,
 * accepts typed input and reports exit. Node gives the child a socket/pipe as
 * stdin — the condition under which macOS script(1) fails — so the python
 * backend test covers that case.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as os from 'os';
import { spawnSync } from 'child_process';
import { createSession, backendOrder, type TerminalBackend } from '../../src/main/terminal.js';

const has = (cmd: string, args: string[]) => { try { return spawnSync(cmd, args, { timeout: 5000 }).status === 0; } catch { return false; } };
const available: Record<TerminalBackend, boolean> = {
  pty: (() => { try { require.resolve('node-pty'); return true; } catch { return false; } })(),
  python: has('python3', ['-c', 'import pty']),
  script: process.platform === 'linux' && has('script', ['--version']),
  pipe: process.platform !== 'win32',
};

function run(backend: TerminalBackend, input: string, expect: RegExp): Promise<{ out: string; backend: string }> {
  const prev = process.env.CODEATLAS_TERM_BACKEND;
  process.env.CODEATLAS_TERM_BACKEND = backend;
  return new Promise((resolve, reject) => {
    let out = '';
    const timer = setTimeout(() => { t.kill(); reject(new Error(`${backend}: timeout, output:\n${out}`)); }, 15000);
    const t = createSession({
      cwd: os.tmpdir(), shell: '/bin/sh', cols: 90, rows: 20,
      onData: (d) => { out += d; if (expect.test(out)) { clearTimeout(timer); t.kill(); resolve({ out, backend: t.backend }); } },
      onExit: () => undefined,
    });
    setTimeout(() => t.write(input), 300);
    if (prev === undefined) delete process.env.CODEATLAS_TERM_BACKEND; else process.env.CODEATLAS_TERM_BACKEND = prev;
  });
}

for (const b of ['pty', 'python', 'script', 'pipe'] as TerminalBackend[]) {
  test(`terminal backend ${b}: shell runs typed commands`, { skip: (!available[b] || process.platform === 'win32') && `${b} not available here` }, async () => {
    const r = await run(b, 'echo CA_$((6*7)); tty\r', /CA_42[\s\S]*(\/dev\/|not a tty)/);
    assert.equal(r.backend, b);
    if (b !== 'pipe') assert.match(r.out, /\/dev\/(pts|ttys)/, `${b} gives the shell a real tty`);
  });
}

test('backend order prefers node-pty, then python', () => {
  delete process.env.CODEATLAS_TERM_BACKEND;
  const order = backendOrder();
  assert.equal(order[0], 'pty');
  if (process.platform !== 'win32') assert.equal(order[1], 'python');
  if (process.platform === 'darwin') assert.ok(!order.includes('script'), 'macOS script(1) rejects socket stdin');
});

test('commands run once and keep their exit code (no backend retry)', { skip: process.platform === 'win32' }, async () => {
  let out = '';
  const code = await new Promise<number | null>((resolve) => {
    createSession({ cwd: os.tmpdir(), command: { file: '/bin/sh', args: ['-c', 'echo RAN; exit 3'] }, onData: (d) => { out += d; }, onExit: resolve });
  });
  assert.equal(code, 3);
  assert.equal((out.match(/RAN/g) || []).length, 1);
});
