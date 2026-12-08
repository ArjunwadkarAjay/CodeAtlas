import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { execFileSync } from 'child_process';
import { AcpSession, allowed, resolveEngine, toolName } from '../../src/main/acp.js';
import type { AiEvent, PiMode } from '../../src/main/pi.js';

const FAKE = path.join(__dirname, '..', 'fixtures', 'fake-acp.js');

function repo(): string {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'ca-acp-'));
  fs.mkdirSync(path.join(d, 'lib'));
  fs.writeFileSync(path.join(d, 'lib', 'a.ts'), '/** Add numbers. */\nexport function add(a: number, b: number) { return a + b; }\n');
  const g = (...a: string[]) => execFileSync('git', a, { cwd: d, stdio: 'pipe' });
  g('init', '-q'); g('add', '-A'); g('-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'init');
  return d;
}


/** Sessions a test started; stopped after each test even when an assertion fails (a live agent would keep the run from exiting). */
const open: AcpSession[] = [];
afterEach(() => { for (const x of open.splice(0)) { try { x.stop(); } catch { /* already stopped */ } } });
/** Start a fake ACP agent session in a mode, play the scripted turns and wait for each to settle; the session is stopped after the test. */
async function run(mode: PiMode, turns: unknown[][], cwd = repo()): Promise<{ s: AcpSession; events: AiEvent[]; cwd: string }> {
  const script = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ca-acp-s-')), 'script.json');
  fs.writeFileSync(script, JSON.stringify(turns));
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'ca-acp-out-'));
  const events: AiEvent[] = [];
  let settled = 0;
  const s = new AcpSession({ engine: 'claude', cwd, mode, outDir: out, launch: { file: process.execPath, args: [FAKE], env: { FAKE_ACP_SCRIPT: script }, via: 'test' }, onEvent: (e) => { events.push(e); if (e.type === 'settled') settled++; } });
  open.push(s);
  await s.start();
  for (let i = 0; i < turns.length; i++) {
    s.prompt(`turn ${i}`);
    const want = i + 1;
    for (let k = 0; k < 400 && settled < want; k++) await new Promise((r) => setTimeout(r, 50));
  }
  return { s, events, cwd };
}
const said = (ev: AiEvent[]) => ev.filter((e) => e.type === 'text').map((e) => (e as { delta: string }).delta).join('');

test('permission policy and tool names', () => {
  assert.equal(allowed('plan', 'edit', 'Edit a.ts'), false);
  assert.equal(allowed('plan', 'read', 'Read a.ts'), true);
  assert.equal(allowed('plan', 'other', 'mcp__codeatlas__atlas_propose'), true);
  assert.equal(allowed('auto', 'edit', 'Edit a.ts'), true);
  assert.equal(allowed('auto', 'execute', 'Bash'), false);
  assert.equal(toolName('mcp__codeatlas__atlas_read', 'other'), 'atlas_read');
  assert.equal(toolName('atlas_search (codeatlas MCP Server)', 'other'), 'atlas_search');
});

test('plan mode: read-only, Code Atlas tools over MCP, proposal submitted', async () => {
  const proposal = { id: 'p1', title: 'Docs', plan: { summary: 's', steps: [{ id: 's1', title: 't', changes: ['c1'] }] }, changes: [{ id: 'c1', op: 'modify_node', step: 's1', target: 'lib/a.ts::add', patch: { doc: 'x' }, rationale: 'r' }] };
  const { s, events } = await run('plan', [[
    { mcp: { name: 'atlas_guide', arguments: { name: 'codeatlas' } } },
    { permission: { kind: 'edit', title: 'Edit lib/a.ts' } },
    { write: { path: 'lib/a.ts', content: 'changed' } },
    { mcp: { name: 'atlas_propose', arguments: { proposal: JSON.stringify(proposal) } } },
    { say: 'Proposed.' },
  ]]);
  const text = said(events);
  assert.match(text, /\[mode plan\]/, 'plan mode selected');
  assert.match(text, /\[permission edit\] no/, 'edit refused');
  assert.match(text, /\[write refused\] Read-only/);
  assert.equal(fs.readFileSync(path.join(s.cwd, 'lib', 'a.ts'), 'utf8').includes('changed'), false);
  const tools = events.filter((e) => e.type === 'tool_end') as { name: string; isError: boolean; text: string }[];
  assert.ok(tools.some((t) => t.name === 'atlas_guide' && /Code Atlas/.test(t.text) && !t.isError));
  assert.ok(tools.some((t) => t.name === 'atlas_propose' && !t.isError), JSON.stringify(tools.map((t) => [t.name, t.isError, t.text.slice(0, 80)])));
  assert.equal(s.proposals().length, 1);
  assert.ok(events.some((e) => e.type === 'message_end'));
  s.stop();
});

test('auto mode: writes through the client and direct writes are both snapshotted and revertible', async () => {
  const { s, events } = await run('auto', [[
    { permission: { kind: 'edit', title: 'Edit lib/a.ts' } },
    { permission: { kind: 'execute', title: 'Bash: rm -rf /' } },
    { write: { path: 'lib/a.ts', content: '// edited\n' } },
    { direct: { path: 'lib/new.ts', content: 'export const x = 1;\n' } },
  ]]);
  const text = said(events);
  assert.match(text, /\[mode acceptEdits\]/);
  assert.match(text, /\[permission edit\] yes/);
  assert.match(text, /\[permission execute\] no/, 'no shell');
  const files = s.changes().map((c) => c.file).sort();
  assert.deepEqual(files, ['lib/a.ts', 'lib/new.ts']);
  assert.deepEqual(s.revert().sort(), ['lib/a.ts', 'lib/new.ts']);
  assert.match(fs.readFileSync(path.join(s.cwd, 'lib', 'a.ts'), 'utf8'), /Add numbers/);
  assert.equal(fs.existsSync(path.join(s.cwd, 'lib', 'new.ts')), false);
  s.stop();
});

test('query mode: the agent submits a tested query through MCP', async () => {
  const { s } = await run('query', [[
    { mcp: { name: 'atlas_submit_query', arguments: { kind: 'pattern', lang: 'TypeScript', pattern: 'add($A, $B)', explanation: 'Calls to add.' } } },
  ]]);
  const q = JSON.parse(fs.readFileSync(path.join(s.outDir, 'query.json'), 'utf8'));
  assert.equal(q.pattern, 'add($A, $B)');
  s.stop();
});

test('a CLI that is not installed: the error says how to install it and sign in', async () => {
  const saved = { path: process.env.PATH, o: process.env.CODEATLAS_ACP_GEMINI };
  process.env.PATH = fs.mkdtempSync(path.join(os.tmpdir(), 'no-cli-')); delete process.env.CODEATLAS_ACP_GEMINI;
  try {
    const r = await resolveEngine('gemini');
    assert.ok('error' in r);
    assert.match((r as { error: string }).error, /not installed[^]*npm i -g @google\/gemini-cli[^]*sign in/);
  } finally { process.env.PATH = saved.path; if (saved.o) process.env.CODEATLAS_ACP_GEMINI = saved.o; }
});
