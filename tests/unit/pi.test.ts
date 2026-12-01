/*
 * pi agent integration: the real `pi` CLI in RPC mode with the Code Atlas
 * extension, driven by a scripted fake OpenAI-compatible model.
 * Needs pi: set CODEATLAS_PI=/path/to/pi-coding-agent/dist/bundle/cli.js or
 * have `pi` on PATH; otherwise the pi tests are skipped.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { execFileSync } from 'child_process';
import { PiSession, resolvePi, mapRecord, lineSplitter, piLaunch, listChanges, revertChanges, type AiEvent, type AiMode } from '../../src/main/pi.js';
import { startFakeLlm, type Turn } from '../fixtures/fake-llm.js';

const SAMPLE = path.resolve(__dirname, '..', '..', '..', '..', 'examples', 'sample-project');
const hasPi = (() => {
  if (process.env.CODEATLAS_PI) return fs.existsSync(process.env.CODEATLAS_PI);
  try { execFileSync(process.platform === 'win32' ? 'where' : 'which', ['pi']); return true; } catch { return false; }
})();

function copyRepo(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pi-repo-'));
  fs.cpSync(path.join(SAMPLE, 'web'), path.join(dir, 'web'), { recursive: true });
  execFileSync('git', ['init', '-q'], { cwd: dir });
  return dir;
}

async function runAgent(mode: AiMode, cwd: string, script: Turn[], prompt: string): Promise<{ events: AiEvent[]; session: PiSession; requests: number; toolsOffered: string[] }> {
  const llm = await startFakeLlm(script);
  const events: AiEvent[] = [];
  const token = 'sk-fake-token-424242';
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'pi-out-'));
  const session = new PiSession({
    cwd, mode, ai: { provider: 'openai-compatible', model: 'fake-model', baseUrl: llm.url }, token,
    outDir: path.join(base, 'out'), agentDir: path.join(base, 'agent'),
    command: (await resolvePi())!,
    onEvent: (e) => events.push(e),
    redact: (s) => s.split(token).join('•••'),
  });
  await session.start();
  const settled = new Promise<void>((resolve, reject) => {
    const t = setInterval(() => {
      if (events.some((e) => e.type === 'settled')) { clearInterval(t); resolve(); }
      if (events.some((e) => e.type === 'status' && e.state === 'exited')) { clearInterval(t); reject(new Error('pi exited: ' + JSON.stringify(events.filter((e) => e.type === 'stderr' || e.type === 'error')))); }
    }, 50);
    setTimeout(() => { clearInterval(t); reject(new Error('timeout: ' + JSON.stringify(events.slice(-8)))); }, 90000);
  });
  session.prompt(prompt);
  await settled;
  session.stop();
  await llm.close();
  const toolsOffered = (llm.requests[0] && llm.requests[0].tools || []).map((t) => t.function.name);
  assert.ok(!JSON.stringify(events).includes(token), 'token never surfaces in events');
  return { events, session, requests: llm.requests.length, toolsOffered };
}

test('RPC record mapping and LF-only framing', () => {
  assert.deepEqual(mapRecord({ type: 'message_update', assistantMessageEvent: { type: 'text_delta', delta: 'hi' } }), [{ type: 'text', delta: 'hi' }]);
  assert.deepEqual(mapRecord({ type: 'agent_settled', aborted: true })[0], { type: 'settled', aborted: true });
  const end = mapRecord({ type: 'tool_execution_end', toolCallId: 'c1', toolName: 'atlas_read', isError: false, result: { content: [{ type: 'text', text: 'ok' }], details: { ids: ['a'] } } });
  assert.deepEqual(end, [{ type: 'tool_end', id: 'c1', name: 'atlas_read', isError: false, text: 'ok', details: { ids: ['a'] } }]);
  const lines: string[] = [];
  const split = lineSplitter((l) => lines.push(l));
  split('{"a":"x y"}\r\n{"b"'); split(':1}\n');
  assert.deepEqual(lines, ['{"a":"x y"}', '{"b":1}']);
});

test('pi launch: token only in env, compatible endpoints via a models.json', () => {
  const agentDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pi-agent-'));
  const a = piLaunch({ provider: 'anthropic', model: 'claude-sonnet-5' }, 'sk-ant-xyz', { agentDir });
  assert.equal(a.env.ANTHROPIC_API_KEY, 'sk-ant-xyz');
  assert.deepEqual(a.args, ['--provider', 'anthropic', '--model', 'claude-sonnet-5']);
  assert.ok(!a.args.join(' ').includes('sk-ant'), 'no token in argv');
  const c = piLaunch({ provider: 'openai-compatible', model: 'llama3.2', baseUrl: 'http://localhost:11434/v1' }, 'tok', { agentDir });
  const models = JSON.parse(fs.readFileSync(path.join(agentDir, 'models.json'), 'utf8')) as { providers: Record<string, { apiKey: string; baseUrl: string }> };
  assert.equal(models.providers['codeatlas-compat'].apiKey, '$OPENAI_COMPATIBLE_API_KEY', 'key read from env, not written to disk');
  assert.equal(c.env.PI_CODING_AGENT_DIR, agentDir);
  assert.throws(() => piLaunch({ provider: 'openai-compatible', model: 'm' }, null, { agentDir }), /base URL/);
});

test('snapshot diff and revert', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pi-snap-'));
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'pi-snapout-'));
  fs.writeFileSync(path.join(root, 'a.txt'), 'one\n');
  fs.mkdirSync(path.join(out, 'snapshots'));
  fs.writeFileSync(path.join(out, 'snapshots', '1.json'), JSON.stringify({ file: 'a.txt', existed: true, content: 'one\n' }));
  fs.writeFileSync(path.join(out, 'snapshots', '2.json'), JSON.stringify({ file: 'new.txt', existed: false, content: null }));
  fs.writeFileSync(path.join(root, 'a.txt'), 'two\n');
  fs.writeFileSync(path.join(root, 'new.txt'), 'created\n');
  const ch = listChanges(root, out);
  assert.deepEqual(ch.map((c) => [c.file, c.created]), [['a.txt', false], ['new.txt', true]]);
  assert.match(ch[0].diff, /-one\n\+two/);
  assert.deepEqual(revertChanges(root, out).sort(), ['a.txt', 'new.txt']);
  assert.equal(fs.readFileSync(path.join(root, 'a.txt'), 'utf8'), 'one\n');
  assert.ok(!fs.existsSync(path.join(root, 'new.txt')));
});

test('plan mode: graph tools, then a proposal; no edit tools offered', { skip: !hasPi && 'pi not installed (set CODEATLAS_PI)', timeout: 120000 }, async () => {
  const repo = copyRepo();
  const proposal = {
    id: 'doc-quote', title: 'Document quote()', plan: { summary: 'Add a docstring', steps: [{ id: 's1', title: 'doc', changes: ['c1'] }] },
    changes: [{ id: 'c1', op: 'modify_node', step: 's1', target: 'web/lib/pricing.ts::quote', patch: { doc: 'Totals a cart.' }, rationale: 'missing docs' }],
  };
  const r = await runAgent('plan', repo, [
    { tool: 'atlas_search', args: { query: 'quote' } },
    { tool: 'atlas_findings', args: { category: 'docs', path: 'web/lib' } },
    { tool: 'atlas_propose', args: { proposal: JSON.stringify(proposal) } },
    { text: 'Proposed: document quote().' },
  ], 'Plan documenting pricing');
  const starts = r.events.filter((e) => e.type === 'tool_start').map((e) => (e as { name: string }).name);
  assert.deepEqual(starts, ['atlas_search', 'atlas_findings', 'atlas_propose']);
  const ends = r.events.filter((e): e is Extract<AiEvent, { type: 'tool_end' }> => e.type === 'tool_end');
  assert.ok(ends.every((e) => !e.isError), JSON.stringify(ends.filter((e) => e.isError)));
  assert.ok((ends[0].details!.ids as string[]).includes('web/lib/pricing.ts::quote'), 'search returns graph ids');
  assert.ok(r.toolsOffered.includes('atlas_propose') && !r.toolsOffered.includes('edit') && !r.toolsOffered.includes('write') && !r.toolsOffered.includes('bash'));
  const props = r.session.proposals();
  assert.equal(props.length, 1);
  assert.equal((props[0].data as { format: string }).format, 'codeatlas.proposal/v1');
  assert.match(r.events.filter((e) => e.type === 'text').map((e) => (e as { delta: string }).delta).join(''), /Proposed: document quote/);
});

test('auto mode: edits are snapshotted, diffed and reverted', { skip: !hasPi && 'pi not installed (set CODEATLAS_PI)', timeout: 120000 }, async () => {
  const repo = copyRepo();
  const file = 'web/lib/money.ts';
  const before = fs.readFileSync(path.join(repo, file), 'utf8');
  const r = await runAgent('auto', repo, [
    { tool: 'edit', args: { path: file, edits: [{ oldText: 'export function roundCents', newText: '/** Rounds half-up. */\nexport function roundCents' }] } },
    { tool: 'write', args: { path: 'web/lib/NOTES.md', content: '# notes\n' } },
    { text: 'Documented roundCents.' },
  ], 'Document roundCents');
  assert.ok(r.toolsOffered.includes('edit') && r.toolsOffered.includes('atlas_rewrite') && !r.toolsOffered.includes('bash'), r.toolsOffered.join(','));
  const changes = r.session.changes();
  assert.deepEqual(changes.map((c) => c.file).sort(), ['web/lib/NOTES.md', file].sort());
  assert.match(changes.find((c) => c.file === file)!.diff, /\+\/\*\* Rounds half-up\. \*\//);
  assert.ok(changes.find((c) => c.file === 'web/lib/NOTES.md')!.created);
  r.session.revert();
  assert.equal(fs.readFileSync(path.join(repo, file), 'utf8'), before);
  assert.ok(!fs.existsSync(path.join(repo, 'web/lib/NOTES.md')));
});
