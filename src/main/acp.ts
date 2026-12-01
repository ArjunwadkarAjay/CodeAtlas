/*
 * External coding agents as the AI engine: Claude Code, Gemini CLI and OpenCode,
 * driven over the Agent Client Protocol (ACP: JSON-RPC 2.0, one JSON object per
 * line on stdin/stdout). Each engine uses its own login on this computer (a
 * Claude plan, a Google account, OpenCode's providers), so the app needs no key.
 *
 *   tools        the Code Atlas tools (src/pi/extension.ts) are given to the agent
 *                as an MCP server (src/cli/agent-mcp.ts) in session/new
 *   modes        plan / query: read-only (edit and shell permissions are refused,
 *                fs writes rejected); auto: edits allowed, shell refused
 *   snapshots    writes through fs/write_text_file are snapshotted first, and a
 *                git checkpoint around every auto turn catches all other changes,
 *                so the diff / revert view works as with the built-in agent
 *   events       session/update notifications become the same AiEvents the
 *                AI tab already renders
 */
import * as fs from 'fs';
import * as path from 'path';
import { spawn, execFile, type ChildProcessWithoutNullStreams } from 'child_process';
import { findNode, childEnv } from './openwiki.js';
import { which, lineSplitter, readProposals, readLinks, listChanges, revertChanges, type AgentSession, type AiEvent, type FileChange, type ModelList, type PiMode } from './pi.js';
import { APP_ROOT } from './paths.js';
import { snapshotFile } from './snapshots.js';
import { beginTurn, endTurn, type Turn } from './checkpoint.js';

/** The AI engines: the built-in agent (API key) or a local coding-agent CLI with its own login. */
export type EngineId = 'pi' | 'pi-cli' | 'claude' | 'gemini' | 'opencode';
export const CLAUDE_ADAPTER = '@agentclientprotocol/claude-agent-acp';
export const CLAUDE_ADAPTER_VERSION = '0.109.1';

/** How to start one engine. */
export interface EngineLaunch { file: string; args: string[]; env: Record<string, string>; via: string }
/** What the Settings page shows about an engine. */
export interface EngineInfo { id: EngineId; label: string; installed: boolean; version?: string; detail: string; login: string }

export const ENGINE_LABELS: Record<EngineId, string> = { pi: 'Built-in assistant (API key)', 'pi-cli': 'pi CLI', claude: 'Claude Code', gemini: 'Gemini CLI', opencode: 'OpenCode' };
const LOGIN: Record<EngineId, string> = {
  pi: 'Uses the provider and token below.',
  'pi-cli': 'Uses the login and models you set up in pi itself (`pi`, then /login). No key in Code Atlas.',
  claude: 'Uses your Claude Code login (Claude plan or API key). Run `claude` once in a terminal to sign in.',
  gemini: 'Uses your Gemini CLI login (Google account or API key). Run `gemini` once in a terminal to sign in.',
  opencode: 'Uses the providers you signed in to in OpenCode. Run `opencode auth login` once in a terminal.',
};
const CLI: Record<Exclude<EngineId, 'pi' | 'pi-cli'>, string> = { claude: 'claude', gemini: 'gemini', opencode: 'opencode' };
/** Path of a file outside the asar archive (child processes cannot read inside it). */
const unpacked = (p: string) => p.replace(`app.asar${path.sep}`, `app.asar.unpacked${path.sep}`);
const AGENT_MCP = unpacked(path.join(APP_ROOT, 'dist', 'node', 'cli', 'agent-mcp.js'));

/** First line of `<cli> --version`, or null when it does not run. */
function version(file: string, args: string[]): Promise<string | null> {
  return new Promise((resolve) => execFile(file, args, { timeout: 10000, windowsHide: true, env: childEnv({}) }, (err, out) => resolve(err ? null : String(out).trim().split('\n')[0] || null)));
}

/** A test or power-user override: CODEATLAS_ACP_CLAUDE=/path/agent(.js) replaces an engine's command. */
async function override(id: EngineId): Promise<EngineLaunch | null> {
  const o = process.env[`CODEATLAS_ACP_${id.toUpperCase()}`];
  if (!o) return null;
  if (/\.[cm]?js$/.test(o)) { const node = await findNode(); return { file: node ? node.path : process.execPath, args: [o], env: node ? {} : { ELECTRON_RUN_AS_NODE: '1' }, via: 'override' }; }
  return { file: o, args: [], env: {}, via: 'override' };
}

/** How to start an engine's ACP agent, or why it cannot start. */
export async function resolveEngine(id: Exclude<EngineId, 'pi' | 'pi-cli'>, model?: string): Promise<EngineLaunch | { error: string }> {
  const o = await override(id);
  if (o) return o;
  if (id === 'claude') {
    const claude = await which('claude');
    const env: Record<string, string> = { ...(claude ? { CLAUDE_CODE_EXECUTABLE: claude } : {}), ...(model ? { ANTHROPIC_MODEL: model } : {}) };
    const onPath = await which('claude-agent-acp');
    if (onPath) return { file: onPath, args: [], env, via: 'path' };
    const node = await findNode();
    for (let d = APP_ROOT; ; d = path.dirname(d)) {
      const f = path.join(d.replace(/app\.asar$/, 'app.asar.unpacked'), 'node_modules', ...CLAUDE_ADAPTER.split('/'), 'dist', 'index.js');
      if (node && fs.existsSync(f)) return { file: node.path, args: [f], env, via: 'local' };
      if (path.dirname(d) === d) break;
    }
    if (!node) return { error: 'Claude Code needs Node.js 22.19 or newer on PATH (for its ACP adapter).' };
    if (!claude) return { error: 'Claude Code is not installed. Install it (npm i -g @anthropic-ai/claude-code) and run `claude` once to sign in.' };
    return { file: process.platform === 'win32' ? 'npx.cmd' : 'npx', args: ['-y', `${CLAUDE_ADAPTER}@${CLAUDE_ADAPTER_VERSION}`], env, via: 'npx' };
  }
  const bin = await which(CLI[id]);
  if (!bin) return { error: id === 'gemini' ? 'Gemini CLI is not installed. Install it (npm i -g @google/gemini-cli) and run `gemini` once to sign in.' : 'OpenCode is not installed. Install it (npm i -g opencode-ai) and run `opencode auth login` once.' };
  if (id === 'gemini') return { file: bin, args: ['--acp', ...(model ? ['-m', model] : [])], env: {}, via: 'path' };
  return { file: bin, args: ['acp'], env: {}, via: 'path' };
}

/** Which engines are installed on this computer (for Settings). */
export async function detectEngines(): Promise<EngineInfo[]> {
  const out: EngineInfo[] = [{ id: 'pi', label: ENGINE_LABELS.pi, installed: true, detail: 'Bundled agent; needs an AI provider and token.', login: LOGIN.pi }];
  const pi = await which('pi');
  out.push({ id: 'pi-cli', label: ENGINE_LABELS['pi-cli'], installed: true, version: pi ? (await version(pi, ['--version'])) || undefined : undefined, login: LOGIN['pi-cli'],
    detail: pi ? `Found pi on PATH.` : 'Uses the bundled pi with its own configuration (~/.pi).' });
  for (const id of ['claude', 'gemini', 'opencode'] as const) {
    const o = process.env[`CODEATLAS_ACP_${id.toUpperCase()}`];
    const bin = o ? o : await which(CLI[id]);
    const v = !bin ? null : o ? 'override' : await version(bin, ['--version']);
    out.push({ id, label: ENGINE_LABELS[id], installed: !!bin, version: v || undefined, login: LOGIN[id],
      detail: bin ? `Found ${o ? o : CLI[id]}${v && v !== 'override' ? ` ${v}` : ''}.` : `Not found on PATH.` });
  }
  return out;
}

// ------------------------------------------------------------------ session

/* eslint-disable @typescript-eslint/no-explicit-any */
export interface AcpOptions {
  engine: Exclude<EngineId, 'pi' | 'pi-cli'>;
  cwd: string;
  mode: PiMode;
  outDir: string;
  workspace?: string;
  model?: string;
  /** replaces resolveEngine (tests) */
  launch?: EngineLaunch;
  onEvent: (e: AiEvent) => void;
  redact?: (s: string) => string;
  /** extra environment for the Code Atlas tool server (e.g. the OpenWiki tools) */
  extraEnv?: Record<string, string>;
}

const READ_KINDS = new Set(['read', 'search', 'fetch', 'think', 'switch_mode']);
const PREAMBLE = [
  '[Code Atlas] You are working inside Code Atlas, a code-graph IDE. Its tools are on the MCP server "codeatlas" (atlas_*).',
  'Call atlas_guide with name "codeatlas" before your first other tool; use atlas_search / atlas_read / atlas_impact / atlas_design before reading whole files.',
  'For documentation work read atlas_guide "docs" and the matching "lang:<language>" reference. Never run shell commands; run tests with atlas_run_tests.',
].join('\n');

/** Text of ACP content blocks. */
function contentText(c: unknown): string {
  if (!c) return '';
  const list = Array.isArray(c) ? c : [c];
  return list.map((x: any) => (x && x.type === 'content' ? contentText(x.content) : x && x.type === 'text' ? String(x.text || '') : x && x.type === 'diff' ? `edited ${x.path}` : '')).filter(Boolean).join('\n');
}

/** The Code Atlas tool name in a tool call title ("mcp__codeatlas__atlas_read", "atlas_read (codeatlas)"), else the title. */
export function toolName(title: string | undefined, kind: string | undefined): string {
  const m = /(?<![a-z])atlas_[a-z_]+/.exec(title || '');
  return m ? m[0] : (title || kind || 'tool').slice(0, 80);
}

/** May a tool call run in this mode? Code Atlas tools always; edits only in auto; shell never. */
export function allowed(mode: PiMode, kind: string | undefined, title: string | undefined): boolean {
  if (/(?<![a-z])atlas_|codeatlas/i.test(title || '')) return true;
  const k = kind || 'other';
  if (k === 'execute') return false;
  if (mode !== 'auto') return READ_KINDS.has(k);
  return true;
}

/** One ACP agent process and session: prompts, permissions, file access and snapshots for the app. */
export class AcpSession implements AgentSession {
  readonly mode: PiMode;
  readonly outDir: string;
  readonly cwd: string;
  private child: ChildProcessWithoutNullStreams | null = null;
  private seq = 0;
  private pending = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void }>();
  private sessionId: string | null = null;
  private queue: string[] = [];
  private busy = false;
  private greeted = false;
  private text = '';
  private tools = new Map<string, { name: string; ended: boolean }>();
  private turn: Turn | null = null;
  private modelList: ModelList = { models: [] };

  constructor(private readonly o: AcpOptions) { this.mode = o.mode; this.outDir = o.outDir; this.cwd = path.resolve(o.cwd); }

  /** Is the agent process running? */
  get running(): boolean { return !!this.child; }

  /** Forward an event to the app, with secrets redacted from text. */
  private emit(e: AiEvent): void {
    const red = this.o.redact || ((s: string) => s);
    if (e.type === 'text' || e.type === 'thinking') this.o.onEvent({ ...e, delta: red(e.delta) });
    else if (e.type === 'tool_end') this.o.onEvent({ ...e, text: red(e.text) });
    else if (e.type === 'error') this.o.onEvent({ ...e, message: red(e.message) });
    else if (e.type === 'stderr') this.o.onEvent({ ...e, text: red(e.text) });
    else this.o.onEvent(e);
  }

  /** Write one JSON-RPC message to the agent. */
  private write(msg: unknown): void {
    if (!this.child || this.child.stdin.destroyed) throw new Error('The agent is not running.');
    this.child.stdin.write(JSON.stringify(msg) + '\n');
  }

  /** Send a JSON-RPC request and wait for its result. */
  private request(method: string, params: unknown): Promise<any> {
    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      try { this.write({ jsonrpc: '2.0', id, method, params }); } catch (e) { this.pending.delete(id); reject(e as Error); }
    });
  }

  /** Send a JSON-RPC notification (no reply). */
  private notify(method: string, params: unknown): void { try { this.write({ jsonrpc: '2.0', method, params }); } catch { /* gone */ } }

  /** Start the agent, open a session with the Code Atlas MCP server and pick the mode. */
  async start(): Promise<void> {
    const launch = this.o.launch || await resolveEngine(this.o.engine, this.o.model);
    if ('error' in launch) throw new Error(launch.error);
    fs.mkdirSync(this.outDir, { recursive: true });
    this.emit({ type: 'status', state: 'starting', detail: `${ENGINE_LABELS[this.o.engine]} · ${launch.via}` });
    const child = spawn(launch.file, launch.args, { cwd: this.cwd, env: childEnv(launch.env), windowsHide: true });
    this.child = child;
    child.stdout.on('data', lineSplitter((line) => { let m: any; try { m = JSON.parse(line); } catch { return; } this.onMessage(m); }));
    child.stderr.on('data', (d: Buffer) => this.emit({ type: 'stderr', text: d.toString().slice(0, 4000) }));
    child.on('error', (e) => this.emit({ type: 'error', message: e.message }));
    child.on('close', (code) => {
      this.child = null;
      for (const p of this.pending.values()) p.reject(new Error('The agent stopped.'));
      this.pending.clear();
      this.emit({ type: 'status', state: 'exited', detail: code == null ? undefined : `exit ${code}` });
    });

    const init = await this.request('initialize', {
      protocolVersion: 1,
      clientCapabilities: { fs: { readTextFile: true, writeTextFile: true }, terminal: false },
      clientInfo: { name: 'code-atlas', version: '1' },
    });
    void init;
    const node = await findNode();
    const env = { ...(this.o.extraEnv || {}), CODEATLAS_ROOT: this.cwd, CODEATLAS_MODE: this.mode, CODEATLAS_OUT: this.outDir, ...(this.o.workspace ? { CODEATLAS_WORKSPACE: this.o.workspace } : {}), ...(node ? {} : { ELECTRON_RUN_AS_NODE: '1' }) };
    let s: any;
    try {
      s = await this.request('session/new', {
        cwd: this.cwd,
        mcpServers: [{ name: 'codeatlas', command: node ? node.path : process.execPath, args: [AGENT_MCP], env: Object.entries(env).map(([name, value]) => ({ name, value })) }],
      });
    } catch (e) {
      const msg = (e as Error).message;
      throw new Error(/auth/i.test(msg) ? `${ENGINE_LABELS[this.o.engine]} needs you to sign in. ${LOGIN[this.o.engine]}` : msg);
    }
    this.sessionId = String(s.sessionId);
    // Mode: plan / query read-only, auto accepts edits (when the agent offers such modes).
    const modes: { id: string; name?: string }[] = (s.modes && s.modes.availableModes) || [];
    const want = this.mode === 'auto' ? /^(acceptEdits|auto_edit|autoEdit|accept[-_ ]?edits|auto)$/i : /^plan$/i;
    const pick = modes.find((m) => want.test(m.id) || want.test(m.name || ''));
    if (pick && (!s.modes.currentModeId || s.modes.currentModeId !== pick.id)) { try { await this.request('session/set_mode', { sessionId: this.sessionId, modeId: pick.id }); } catch { /* optional */ } }
    // Model: when the agent lists models and one matches the setting.
    const models: { modelId: string; name?: string }[] = (s.models && s.models.availableModels) || [];
    this.modelList = { models: models.map((x) => ({ id: x.modelId, label: x.name || x.modelId })), current: s.models && s.models.currentModelId };
    const m = this.o.model && models.find((x) => x.modelId === this.o.model || x.name === this.o.model);
    if (m) { try { await this.request('session/set_model', { sessionId: this.sessionId, modelId: m.modelId }); this.modelList.current = m.modelId; } catch { /* optional */ } }
    this.emit({ type: 'status', state: 'idle' });
  }

  /** Send a prompt (queued while a turn is running). */
  prompt(message: string): void {
    if (!this.child) throw new Error('The agent is not running.');
    this.queue.push(message);
    void this.next();
  }

  /** Run the next queued prompt as one turn: checkpoint, prompt, snapshot changes, settle. */
  private async next(): Promise<void> {
    if (this.busy || !this.sessionId || !this.queue.length) return;
    this.busy = true;
    const message = this.queue.shift()!;
    const text = this.greeted ? message : `${PREAMBLE}\n\n${message}`;
    this.greeted = true;
    this.text = '';
    this.emit({ type: 'status', state: 'running' });
    if (this.mode === 'auto') { try { this.turn = await beginTurn(this.cwd); } catch { this.turn = null; } }
    let aborted = false;
    try {
      const r = await this.request('session/prompt', { sessionId: this.sessionId, prompt: [{ type: 'text', text }] });
      aborted = !!r && r.stopReason === 'cancelled';
      if (r && r.stopReason === 'refusal') this.emit({ type: 'error', message: 'The model refused this request.' });
    } catch (e) {
      this.emit({ type: 'error', message: (e as Error).message });
    }
    if (this.turn) { try { await endTurn(this.cwd, this.outDir, this.turn); } catch { /* best effort */ } this.turn = null; }
    for (const [id, t] of this.tools) if (!t.ended) { t.ended = true; this.emit({ type: 'tool_end', id, name: t.name, isError: false, text: '' }); }
    this.emit({ type: 'message_end', text: this.text });
    this.emit({ type: 'settled', aborted });
    this.emit({ type: 'status', state: 'idle' });
    this.busy = false;
    void this.next();
  }

  /** Cancel the current turn. */
  abort(): void { if (this.sessionId) this.notify('session/cancel', { sessionId: this.sessionId }); }

  /** Close the agent, killing it after a short grace period. */
  stop(): void {
    const c = this.child;
    if (!c) return;
    try { c.stdin.end(); } catch { /* closed */ }
    setTimeout(() => { if (this.child === c) { try { c.kill(); } catch { /* gone */ } } }, 3000);
  }

  /** Proposals the agent submitted. */
  /** The models the agent listed when the session opened. */
  async models(): Promise<ModelList> { return this.modelList; }

  /** Switch the model (when the agent supports choosing one). */
  async setModel(id: string): Promise<void> {
    if (!this.sessionId) throw new Error('The agent is not running.');
    await this.request('session/set_model', { sessionId: this.sessionId, modelId: id });
    this.modelList.current = id;
  }

  /** Proposals the agent submitted. */
  proposals(): { file: string; data: unknown }[] { return readProposals(this.outDir); }
  /** Cross-repo links the agent suggested. */
  links(): unknown[] { return readLinks(this.outDir); }
  /** Files the agent changed (auto mode), as diffs against their snapshots. */
  changes(): FileChange[] { return listChanges(this.cwd, this.outDir); }
  /** Restore one file, or all, to their state before the agent changed them. */
  revert(file?: string): string[] { return revertChanges(this.cwd, this.outDir, file); }

  // ---- protocol

  private onMessage(m: any): void {
    if (m.method && m.id !== undefined && m.id !== null) { void this.onRequest(m); return; }
    if (m.method) { if (m.method === 'session/update') this.onUpdate(m.params && m.params.update); return; }
    const p = this.pending.get(m.id);
    if (!p) return;
    this.pending.delete(m.id);
    if (m.error) p.reject(new Error(m.error.message || 'agent error')); else p.resolve(m.result);
  }

  /** Answer a request from the agent. */
  private reply(id: unknown, result: unknown): void { try { this.write({ jsonrpc: '2.0', id, result }); } catch { /* gone */ } }
  /** Answer a request from the agent with an error. */
  private fail(id: unknown, message: string, code = -32000): void { try { this.write({ jsonrpc: '2.0', id, error: { code, message } }); } catch { /* gone */ } }

  /** Resolve a path the agent sent; null when it is outside the working folder. */
  private inside(p: unknown): string | null {
    const abs = path.resolve(this.cwd, String(p || ''));
    return abs === this.cwd || abs.startsWith(this.cwd + path.sep) ? abs : null;
  }

  /** Handle a request from the agent: permissions (by mode) and file reads / writes inside the repository. */
  private async onRequest(m: any): Promise<void> {
    const p = m.params || {};
    switch (m.method) {
      case 'session/request_permission': {
        const tc = p.toolCall || {};
        const ok = allowed(this.mode, tc.kind, tc.title);
        const opts: { optionId: string; kind: string }[] = p.options || [];
        const choice = opts.find((o) => o.kind === (ok ? 'allow_once' : 'reject_once')) || opts.find((o) => (ok ? /^allow/ : /^reject/).test(o.kind));
        if (!ok) this.emit({ type: 'stderr', text: `Refused in ${this.mode} mode: ${tc.title || tc.kind || 'tool'}` });
        this.reply(m.id, { outcome: choice ? { outcome: 'selected', optionId: choice.optionId } : { outcome: 'cancelled' } });
        return;
      }
      case 'fs/read_text_file': {
        const abs = this.inside(p.path);
        if (!abs) { this.fail(m.id, 'Code Atlas only shares files inside the repository.'); return; }
        try {
          let text = fs.readFileSync(abs, 'utf8');
          if (p.line || p.limit) { const lines = text.split('\n'); const from = Math.max(0, (Number(p.line) || 1) - 1); text = lines.slice(from, p.limit ? from + Number(p.limit) : undefined).join('\n'); }
          this.reply(m.id, { content: text });
        } catch (e) { this.fail(m.id, (e as Error).message); }
        return;
      }
      case 'fs/write_text_file': {
        if (this.mode !== 'auto') { this.fail(m.id, `Read-only: Code Atlas runs this session in ${this.mode} mode. Propose the change instead.`); return; }
        const abs = this.inside(p.path);
        if (!abs) { this.fail(m.id, 'Code Atlas only writes files inside the repository.'); return; }
        try {
          snapshotFile(this.cwd, this.outDir, abs);
          fs.mkdirSync(path.dirname(abs), { recursive: true });
          fs.writeFileSync(abs, String(p.content ?? ''));
          this.reply(m.id, null);
        } catch (e) { this.fail(m.id, (e as Error).message); }
        return;
      }
      default:
        this.fail(m.id, `Method not supported: ${m.method}`, -32601);
    }
  }

  /** Turn a session/update notification into app events (text, thinking, tool calls). */
  private onUpdate(u: any): void {
    if (!u) return;
    switch (u.sessionUpdate) {
      case 'agent_message_chunk': { const t = contentText(u.content); if (t) { this.text += t; this.emit({ type: 'text', delta: t }); } return; }
      case 'agent_thought_chunk': { const t = contentText(u.content); if (t) this.emit({ type: 'thinking', delta: t }); return; }
      case 'tool_call': {
        const id = String(u.toolCallId);
        const name = toolName(u.title, u.kind);
        this.tools.set(id, { name, ended: false });
        this.emit({ type: 'tool_start', id, name, args: u.rawInput || {} });
        if (u.status === 'completed' || u.status === 'failed') this.endTool(id, u);
        return;
      }
      case 'tool_call_update': {
        const id = String(u.toolCallId);
        if (!this.tools.has(id)) { this.tools.set(id, { name: toolName(u.title, u.kind), ended: false }); this.emit({ type: 'tool_start', id, name: this.tools.get(id)!.name, args: u.rawInput || {} }); }
        else if (u.title && /atlas_/.test(u.title)) this.tools.get(id)!.name = toolName(u.title, u.kind);
        if (u.status === 'completed' || u.status === 'failed') this.endTool(id, u);
        return;
      }
      default:
        return;
    }
  }

  /** Report a finished tool call once. */
  private endTool(id: string, u: any): void {
    const t = this.tools.get(id);
    if (!t || t.ended) return;
    t.ended = true;
    const text = contentText(u.content) || (u.rawOutput ? (typeof u.rawOutput === 'string' ? u.rawOutput : JSON.stringify(u.rawOutput)) : '');
    this.emit({ type: 'tool_end', id, name: t.name, isError: u.status === 'failed', text: text.slice(0, 20000) });
  }
}
