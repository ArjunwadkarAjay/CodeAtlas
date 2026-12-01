/*
 * A scripted ACP agent for tests: it speaks the Agent Client Protocol on stdio,
 * starts the MCP server the client passes in session/new (Code Atlas's tools)
 * and, for each session/prompt, plays the next turn of FAKE_ACP_SCRIPT (a JSON
 * file): say text, call an MCP tool, write a file through the client, write a
 * file directly (for git checkpoints), ask for a permission or wait (sleep).
 */
import * as fs from 'fs';
import * as path from 'path';
import * as readline from 'readline';
import { spawn, type ChildProcessWithoutNullStreams } from 'child_process';

/* eslint-disable @typescript-eslint/no-explicit-any `sleep` waits (ms) so a test can switch chats mid-turn. */
type Action = { say: string } | { mcp: { name: string; arguments: Record<string, unknown> } } | { write: { path: string; content: string } }
  | { direct: { path: string; content: string } } | { permission: { kind: string; title: string } } | { echo: true } | { sleep: number };

const script: Action[][] = JSON.parse(fs.readFileSync(String(process.env.FAKE_ACP_SCRIPT), 'utf8'));
let turn = 0, seq = 0, cwd = process.cwd(), sessionId = 'fake-1', mode = 'default', lastPrompt = '', model = 'fake-small';
const pending = new Map<number, (r: any) => void>();
const send = (m: unknown) => process.stdout.write(JSON.stringify(m) + '\n');
const request = (method: string, params: unknown) => new Promise<any>((resolve) => { const id = ++seq + 1000; pending.set(id, resolve); send({ jsonrpc: '2.0', id, method, params }); });
const update = (u: unknown) => send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId, update: u } });
const say = (text: string) => update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } });

// ---- MCP client for the server the client gave us
let mcp: ChildProcessWithoutNullStreams | null = null;
const mcpPending = new Map<number, (r: any) => void>();
let mcpSeq = 0;
function mcpCall(method: string, params: unknown): Promise<any> {
  return new Promise((resolve) => { const id = ++mcpSeq; mcpPending.set(id, resolve); mcp!.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n'); });
}
async function startMcp(s: { command: string; args: string[]; env: { name: string; value: string }[] }): Promise<void> {
  mcp = spawn(s.command, s.args, { cwd, env: { ...process.env, ...Object.fromEntries(s.env.map((e) => [e.name, e.value])) } });
  readline.createInterface({ input: mcp.stdout }).on('line', (l) => { try { const m = JSON.parse(l); const r = mcpPending.get(m.id); if (r) { mcpPending.delete(m.id); r(m.result || { content: [{ type: 'text', text: m.error && m.error.message }], isError: true }); } } catch { /* ignore */ } });
  await mcpCall('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'fake', version: '1' } });
}

/** Ids from earlier tool results, for "$runId" / "$jobId" in later arguments. */
const ids: Record<string, string> = {};

/** Play one scripted turn: say, echo, call a tool (ids from earlier results filled in), write, permission, sleep (ms). */
async function play(actions: Action[]): Promise<void> {
  let n = 0;
  for (const a of actions) {
    const id = `t${turn}-${n++}`;
    if ('sleep' in a) await new Promise((r) => setTimeout(r, a.sleep));
    else if ('say' in a) say(a.say);
    else if ('echo' in a) say(`[prompt] ${lastPrompt.slice(-1500)}`);
    else if ('mcp' in a) {
      // "$runId" / "$jobId" in arguments: the ids an earlier tool result gave (OpenWiki's page-job lifecycle).
      const args = JSON.parse(JSON.stringify(a.mcp.arguments || {}), (_k, v) => (typeof v === 'string' && /^\$\w+$/.test(v) && ids[v.slice(1)] ? ids[v.slice(1)] : v));
      update({ sessionUpdate: 'tool_call', toolCallId: id, title: `mcp__codeatlas__${a.mcp.name}`, kind: 'other', status: 'in_progress', rawInput: args });
      const r = await mcpCall('tools/call', { name: a.mcp.name, arguments: args });
      for (const c of r.content || []) { try { const j = JSON.parse(c.text); if (j.runId) ids.runId = j.runId; if (j.job && j.job.id) ids.jobId = j.job.id; } catch { /* not JSON */ } }
      update({ sessionUpdate: 'tool_call_update', toolCallId: id, status: r.isError ? 'failed' : 'completed', content: (r.content || []).map((c: any) => ({ type: 'content', content: c })) });
    } else if ('write' in a) {
      update({ sessionUpdate: 'tool_call', toolCallId: id, title: `Write ${a.write.path}`, kind: 'edit', status: 'in_progress' });
      const r = await request('fs/write_text_file', { sessionId, path: path.join(cwd, a.write.path), content: a.write.content });
      update({ sessionUpdate: 'tool_call_update', toolCallId: id, status: r && r.error ? 'failed' : 'completed', content: [{ type: 'content', content: { type: 'text', text: r && r.error ? `write refused: ${r.error.message}` : 'written' } }] });
      if (r && r.error) say(`[write refused] ${r.error.message}`);
    } else if ('direct' in a) {
      fs.mkdirSync(path.dirname(path.join(cwd, a.direct.path)), { recursive: true });
      fs.writeFileSync(path.join(cwd, a.direct.path), a.direct.content);
    } else if ('permission' in a) {
      const r = await request('session/request_permission', { sessionId, toolCall: { toolCallId: id, title: a.permission.title, kind: a.permission.kind },
        options: [{ optionId: 'yes', name: 'Allow', kind: 'allow_once' }, { optionId: 'no', name: 'Reject', kind: 'reject_once' }] });
      say(`[permission ${a.permission.kind}] ${r && r.outcome && r.outcome.optionId}`);
    }
  }
}

const rl = readline.createInterface({ input: process.stdin });
rl.on('close', () => { if (mcp) mcp.kill(); process.exit(0); });
rl.on('line', (line) => {
  let m: any;
  try { m = JSON.parse(line); } catch { return; }
  if (!m.method) { const r = pending.get(m.id); if (r) { pending.delete(m.id); r(m.error ? { error: m.error } : m.result); } return; }
  const reply = (result: unknown) => send({ jsonrpc: '2.0', id: m.id, result });
  switch (m.method) {
    case 'initialize': reply({ protocolVersion: 1, agentCapabilities: { loadSession: false }, authMethods: [] }); return;
    case 'session/new':
      cwd = m.params.cwd;
      void startMcp(m.params.mcpServers[0]).then(() => reply({ sessionId, modes: { currentModeId: 'default', availableModes: [{ id: 'default', name: 'Default' }, { id: 'acceptEdits', name: 'Accept edits' }, { id: 'plan', name: 'Plan' }] }, models: { currentModelId: 'fake-small', availableModels: [{ modelId: 'fake-small', name: 'Fake Small' }, { modelId: 'fake-large', name: 'Fake Large' }] } }));
      return;
    case 'session/set_mode': mode = m.params.modeId; reply(null); return;
    case 'session/set_model': model = m.params.modelId; reply(null); return;
    case 'session/prompt': {
      lastPrompt = ((m.params.prompt || []) as { text?: string }[]).map((p) => p.text || '').join('\n');
      const actions = script[turn++] || [{ say: 'Done.' }];
      say(`[mode ${mode}] [model ${model}] `);
      void play(actions).then(() => reply({ stopReason: 'end_turn' }));
      return;
    }
    default: if (m.id !== undefined) send({ jsonrpc: '2.0', id: m.id, error: { code: -32601, message: 'nope' } });
  }
});
