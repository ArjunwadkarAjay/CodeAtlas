/*
 * pi coding agent (@earendil-works/pi-coding-agent) in RPC mode.
 *
 *   pi --mode rpc --no-session -e dist/node/pi/extension.js --skill skills/codeatlas
 *      --tools <mode-specific list> [--provider p --model m]
 *
 * Runs with the system Node (>= 22.19) from `pi` on PATH, a local package,
 * or a pinned `npx -y @earendil-works/pi-coding-agent@<version>`.
 * Provider, model and token come from Settings (shared with OpenWiki) and
 * are passed only through the child's environment. OpenAI-compatible
 * endpoints get a Code Atlas-owned pi agent dir whose models.json reads the
 * key from $OPENAI_COMPATIBLE_API_KEY.
 *
 * JSONL framing: split stdout on LF only (not readline, which also splits on
 * U+2028/U+2029).
 */
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { spawn, execFile, type ChildProcessWithoutNullStreams } from 'child_process';
import { APP_ROOT } from './paths.js';
import { findNode, childEnv, type AiConfig } from './openwiki.js';
import { unifiedDiff } from '../shared/diff.js';

export const PI_VERSION = '1.6.0';
const PI_PACKAGE = '@earendil-works/pi-coding-agent';

/** OpenWiki provider id → pi provider id (same API-key variable names). */
const PI_PROVIDER: Record<string, string> = {
  openai: 'openai', anthropic: 'anthropic', gemini: 'google', openrouter: 'openrouter', mistral: 'mistral',
  fireworks: 'fireworks', baseten: 'baseten', nvidia: 'nvidia', 'openai-compatible': 'codeatlas-compat',
};
const KEY_ENV: Record<string, string> = {
  openai: 'OPENAI_API_KEY', anthropic: 'ANTHROPIC_API_KEY', gemini: 'GEMINI_API_KEY', openrouter: 'OPENROUTER_API_KEY', mistral: 'MISTRAL_API_KEY',
  fireworks: 'FIREWORKS_API_KEY', baseten: 'BASETEN_API_KEY', nvidia: 'NVIDIA_API_KEY', 'openai-compatible': 'OPENAI_COMPATIBLE_API_KEY',
};

/** AI run modes: plan (read-only, proposes) or auto (edits files). */
export type AiMode = 'plan' | 'auto';
const ATLAS_READ = ['atlas_search', 'atlas_read', 'atlas_impact', 'atlas_findings', 'atlas_rules', 'atlas_design', 'atlas_discover', 'atlas_history', 'atlas_grep', 'atlas_rule_search', 'atlas_test_rule', 'atlas_wiki', 'atlas_propose', 'atlas_propose_links'];
/** Modes of an agent session, including the read-only query session. */
export type PiMode = AiMode | 'query';
export const TOOLS: Record<PiMode, string[]> = {
  /** English → query: read-only, no edit/shell tools; the answer goes through atlas_submit_query */
  query: ['read', 'grep', 'find', 'ls', 'atlas_search', 'atlas_read', 'atlas_grep', 'atlas_rule_search', 'atlas_test_rule', 'atlas_design', 'atlas_discover', 'atlas_history', 'atlas_submit_query', 'atlas_submit_design', 'atlas_submit_rules'],
  plan: ['read', 'grep', 'find', 'ls', ...ATLAS_READ],
  auto: ['read', 'grep', 'find', 'ls', 'edit', 'write', ...ATLAS_READ, 'atlas_rewrite', 'atlas_run_tests'],
};

/** How to launch the agent CLI. */
export interface PiCommand { file: string; args: string[]; via: 'env' | 'path' | 'local' | 'npx' }

/** Find an executable on the PATH. */
export function which(cmd: string): Promise<string | null> {
  return new Promise((resolve) => execFile(process.platform === 'win32' ? 'where' : 'which', [cmd], { timeout: 5000 }, (err, out) => resolve(err ? null : String(out).trim().split(/\r?\n/)[0] || null)));
}

/** The agent CLI installed in this repository's node_modules, or null. */
function localCli(): string | null {
  for (let d = APP_ROOT; ; d = path.dirname(d)) {
    const f = path.join(d.replace(/app\.asar$/, 'app.asar.unpacked'), 'node_modules', '@earendil-works', 'pi-coding-agent', 'dist', 'bundle', 'cli.js');
    if (fs.existsSync(f)) return f;
    if (path.dirname(d) === d) return null;
  }
}

/** How to start pi here. CODEATLAS_PI=/path/to/cli.js (or a pi binary) overrides. */
export async function resolvePi(): Promise<PiCommand | null> {
  const node = await findNode();
  const override = process.env.CODEATLAS_PI;
  if (override) return /\.[cm]?js$/.test(override) ? (node ? { file: node.path, args: [override], via: 'env' } : null) : { file: override, args: [], via: 'env' };
  const onPath = await which('pi');
  if (onPath) return { file: onPath, args: [], via: 'path' };
  const local = localCli();
  if (node && local) return { file: node.path, args: [local], via: 'local' };
  if (node) return { file: process.platform === 'win32' ? 'npx.cmd' : 'npx', args: ['-y', `${PI_PACKAGE}@${PI_VERSION}`], via: 'npx' };
  return null;
}

export const PI_MISSING = 'The AI assistant needs Node.js 22.19 or newer on PATH.';

/** The agent runs as a separate process, so files must be outside the asar archive. */
const unpacked = (p: string) => p.replace(`app.asar${path.sep}`, `app.asar.unpacked${path.sep}`);
export const EXTENSION = unpacked(path.join(APP_ROOT, 'dist', 'node', 'pi', 'extension.js'));
export const SKILL_DIR = unpacked(path.join(APP_ROOT, 'skills', 'codeatlas'));
export const DOCS_SKILL_DIR = unpacked(path.join(APP_ROOT, 'skills', 'codeatlas-docs'));
export const OPENWIKI_SKILL_DIR = unpacked(path.join(APP_ROOT, 'skills', 'openwiki'));
export const TESTS_SKILL_DIR = unpacked(path.join(APP_ROOT, 'skills', 'codeatlas-tests'));
/** The behaviour-docs skill (business logic, terms, C4, EARS, app flows in openwiki/behaviour). */
export const BEHAVIOUR_SKILL_DIR = unpacked(path.join(APP_ROOT, 'skills', 'codeatlas-behaviour'));

/** Env + argv for pi from the AI settings. The token is only ever in env. */
export function piLaunch(ai: Partial<AiConfig>, token: string | null, opts: { agentDir: string }): { env: Record<string, string>; args: string[] } {
  const env: Record<string, string> = { PI_SKIP_VERSION_CHECK: '1' };
  const args: string[] = [];
  const provider = ai.provider ? PI_PROVIDER[ai.provider] : undefined;
  if (ai.provider && token && KEY_ENV[ai.provider]) env[KEY_ENV[ai.provider]] = token;
  if (ai.provider === 'openai-compatible') {
    if (!ai.baseUrl) throw new Error('Set a base URL for the OpenAI-compatible provider in Settings.');
    if (!ai.model) throw new Error('Set a model id for the OpenAI-compatible provider in Settings.');
    fs.mkdirSync(opts.agentDir, { recursive: true });
    fs.writeFileSync(path.join(opts.agentDir, 'models.json'), JSON.stringify({
      providers: { 'codeatlas-compat': { name: 'OpenAI-compatible (Code Atlas)', baseUrl: ai.baseUrl, api: 'openai-completions', apiKey: '$OPENAI_COMPATIBLE_API_KEY', authHeader: true, models: [{ id: ai.model, name: ai.model }] } },
    }, null, 2));
    env.PI_CODING_AGENT_DIR = opts.agentDir;
    env.OPENAI_COMPATIBLE_API_KEY = token || 'none';
    args.push('--provider', 'codeatlas-compat', '--model', ai.model);
  } else if (provider && ai.model) {
    args.push('--provider', provider, '--model', ai.model);
  }
  // Without a model, pi picks a default from the provider whose key is set.
  return { env, args };
}

// ------------------------------------------------------------ events

export type AiEvent =
  | { type: 'status'; state: 'starting' | 'running' | 'idle' | 'exited'; detail?: string }
  | { type: 'text'; delta: string }
  | { type: 'thinking'; delta: string }
  | { type: 'tool_start'; id: string; name: string; args: unknown }
  | { type: 'tool_end'; id: string; name: string; isError: boolean; text: string; details?: Record<string, unknown> }
  | { type: 'message_end'; text: string }
  | { type: 'settled'; aborted: boolean }
  | { type: 'error'; message: string }
  | { type: 'stderr'; text: string };

/** Map one pi RPC record to app events (pure; exported for tests). */
export function mapRecord(rec: Record<string, unknown>): AiEvent[] {
  const t = rec.type;
  if (t === 'message_update') {
    const e = (rec.assistantMessageEvent || {}) as Record<string, unknown>;
    if (e.type === 'text_delta') return [{ type: 'text', delta: String(e.delta || '') }];
    if (e.type === 'thinking_delta') return [{ type: 'thinking', delta: String(e.delta || '') }];
    if (e.type === 'error') return [{ type: 'error', message: String((e.error as { message?: string } | undefined)?.message || e.reason || 'model error') }];
    return [];
  }
  if (t === 'tool_execution_start') return [{ type: 'tool_start', id: String(rec.toolCallId), name: String(rec.toolName), args: rec.args }];
  if (t === 'tool_execution_end') {
    const r = (rec.result || {}) as { content?: { type: string; text?: string }[]; details?: Record<string, unknown> };
    const text = (r.content || []).filter((c) => c.type === 'text').map((c) => c.text || '').join('\n');
    return [{ type: 'tool_end', id: String(rec.toolCallId), name: String(rec.toolName), isError: !!rec.isError, text: text.slice(0, 8000), details: r.details }];
  }
  if (t === 'message_end') {
    const m = (rec.message || {}) as { role?: string; content?: { type: string; text?: string }[]; errorMessage?: string; stopReason?: string };
    if (m.role !== 'assistant') return [];
    const out: AiEvent[] = [{ type: 'message_end', text: (m.content || []).filter((c) => c.type === 'text').map((c) => c.text || '').join('') }];
    if (m.stopReason === 'error' && m.errorMessage) out.push({ type: 'error', message: m.errorMessage });
    return out;
  }
  if (t === 'agent_start') return [{ type: 'status', state: 'running' }];
  if (t === 'agent_settled') return [{ type: 'settled', aborted: !!rec.aborted }, { type: 'status', state: 'idle' }];
  if (t === 'response' && rec.success === false) return [{ type: 'error', message: String(rec.error || 'command failed') }];
  return [];
}

/** Split a byte stream into JSONL records on LF only. */
export function lineSplitter(onLine: (line: string) => void): (chunk: Buffer | string) => void {
  let buf = '';
  return (chunk) => {
    buf += chunk.toString();
    let i: number;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).replace(/\r$/, '');
      buf = buf.slice(i + 1);
      if (line.trim()) onLine(line);
    }
  };
}

// ------------------------------------------------------------ session

export interface SessionOptions {
  cwd: string;
  mode: PiMode;
  ai: Partial<AiConfig>;
  token: string | null;
  workspace?: string;
  /** per-session folder: proposals, link suggestions, snapshots */
  outDir: string;
  agentDir: string;
  command?: PiCommand;
  onEvent: (e: AiEvent) => void;
  /** remove secrets from text before it leaves the main process */
  redact?: (s: string) => string;
  /** extra environment for the agent's tools (e.g. the OpenWiki tool server) */
  extraEnv?: Record<string, string>;
  /** extra tool names to allow (e.g. openwiki_*) */
  extraTools?: string[];
}

/** One agent process driven over JSON lines: prompts, aborts and the files it writes. Loads the tests skill too. And the behaviour-docs skill. */
export class PiSession {
  private child: ChildProcessWithoutNullStreams | null = null;
  private seq = 0;
  readonly mode: PiMode;
  readonly outDir: string;
  readonly cwd: string;

  constructor(private readonly o: SessionOptions) { this.mode = o.mode; this.outDir = o.outDir; this.cwd = o.cwd; }

  /** Launch the agent with the extension, skills and tool set of its mode. With the codeatlas, docs, tests and behaviour skills. */
  async start(): Promise<void> {
    const cmd = this.o.command || await resolvePi();
    if (!cmd) throw new Error(PI_MISSING);
    fs.mkdirSync(this.o.outDir, { recursive: true });
    const launch = piLaunch(this.o.ai, this.o.token, { agentDir: this.o.agentDir });
    const args = [...cmd.args, '--mode', 'rpc', '--no-session', '-e', EXTENSION,
      ...(fs.existsSync(SKILL_DIR) ? ['--skill', SKILL_DIR] : []),
      ...(fs.existsSync(DOCS_SKILL_DIR) ? ['--skill', DOCS_SKILL_DIR] : []),
      ...(fs.existsSync(TESTS_SKILL_DIR) ? ['--skill', TESTS_SKILL_DIR] : []),
      ...(fs.existsSync(BEHAVIOUR_SKILL_DIR) ? ['--skill', BEHAVIOUR_SKILL_DIR] : []),
      ...(this.o.extraTools && this.o.extraTools.some((t) => t.startsWith('openwiki_')) && fs.existsSync(OPENWIKI_SKILL_DIR) ? ['--skill', OPENWIKI_SKILL_DIR] : []),
      '--tools', [...TOOLS[this.o.mode], ...(this.o.extraTools || [])].join(','), ...launch.args];
    const env = childEnv({
      ...launch.env,
      ...(this.o.extraEnv || {}),
      CODEATLAS_ROOT: this.o.cwd, CODEATLAS_MODE: this.o.mode, CODEATLAS_OUT: this.o.outDir,
      ...(this.o.workspace ? { CODEATLAS_WORKSPACE: this.o.workspace } : {}),
    });
    this.o.onEvent({ type: 'status', state: 'starting', detail: cmd.via });
    const child = spawn(cmd.file, args, { cwd: this.o.cwd, env, windowsHide: true });
    this.child = child;
    const red = this.o.redact || ((s: string) => s);
    child.stdout.on('data', lineSplitter((line) => {
      let rec: Record<string, unknown>;
      try { rec = JSON.parse(line) as Record<string, unknown>; } catch { return; }
      if (rec.type === 'response' && typeof rec.id === 'string' && this.waiting.has(rec.id)) { const w = this.waiting.get(rec.id)!; this.waiting.delete(rec.id); w(rec); return; }
      for (const e of mapRecord(rec)) {
        if (e.type === 'text' || e.type === 'thinking') this.o.onEvent({ ...e, delta: red(e.delta) });
        else if (e.type === 'tool_end') this.o.onEvent({ ...e, text: red(e.text) });
        else if (e.type === 'error') this.o.onEvent({ ...e, message: red(e.message) });
        else this.o.onEvent(e);
      }
    }));
    child.stderr.on('data', (d: Buffer) => this.o.onEvent({ type: 'stderr', text: red(d.toString()).slice(0, 4000) }));
    child.on('error', (e) => this.o.onEvent({ type: 'error', message: red(e.message) }));
    child.on('close', (code) => { this.child = null; this.o.onEvent({ type: 'status', state: 'exited', detail: code == null ? undefined : `exit ${code}` }); });
  }

  /** Is the agent process running? */
  get running(): boolean { return !!this.child; }

  /** Send a command to the agent; throws when it is not running. Returns its id. */
  private send(cmd: Record<string, unknown>): string {
    if (!this.child || this.child.stdin.destroyed) throw new Error('The agent is not running.');
    const id = `ca-${++this.seq}`;
    this.child.stdin.write(JSON.stringify({ id, ...cmd }) + '\n');
    return id;
  }

  private waiting = new Map<string, (rec: Record<string, unknown>) => void>();

  /** Send a command and wait for its response record (10 s). */
  private request(cmd: Record<string, unknown>): Promise<Record<string, unknown>> {
    return new Promise((resolve, reject) => {
      let id = '';
      const timer = setTimeout(() => { this.waiting.delete(id); reject(new Error(`${String(cmd.type)} timed out`)); }, 10000);
      try { id = this.send(cmd); } catch (e) { clearTimeout(timer); reject(e as Error); return; }
      this.waiting.set(id, (rec) => { clearTimeout(timer); if (rec.success === false) reject(new Error(String(rec.error || 'failed'))); else resolve(rec); });
    });
  }

  /** The models pi can use with its configured providers. */
  async models(): Promise<ModelList> {
    const r = await this.request({ type: 'get_available_models' });
    const list = ((r.data as { models?: { id: string; name?: string; provider?: string }[] } | undefined)?.models) || [];
    let current: string | undefined;
    try { const st = await this.request({ type: 'get_state' }); const m = (st.data as { model?: { id: string; provider?: string } } | undefined)?.model; if (m) current = m.provider ? `${m.provider}/${m.id}` : m.id; } catch { /* optional */ }
    return { models: list.map((m) => ({ id: m.provider ? `${m.provider}/${m.id}` : m.id, label: m.name || m.id })), current };
  }

  /** Switch pi's model ("provider/model" or a model id). */
  async setModel(id: string): Promise<void> {
    const i = id.indexOf('/');
    await this.request(i > 0 ? { type: 'set_model', provider: id.slice(0, i), modelId: id.slice(i + 1) } : { type: 'set_model', modelId: id });
  }

  /** Send a prompt (queued as a follow-up when the agent is busy). */
  prompt(message: string): void { this.send({ type: 'prompt', message, streamingBehavior: 'followUp' }); }
  /** Ask the agent to stop its current turn. */
  abort(): void { try { this.send({ type: 'abort' }); } catch { /* not running */ } }

  /** Close the agent, killing it after a short grace period. */
  stop(): void {
    const c = this.child;
    if (!c) return;
    try { c.stdin.end(); } catch { /* closed */ }
    setTimeout(() => { if (this.child === c) { try { c.kill(); } catch { /* gone */ } } }, 3000);
  }

  // ---- outputs written by the extension

  proposals(): { file: string; data: unknown }[] { return readProposals(this.outDir); }

  /** Cross-repo links the agent suggested. */
  links(): unknown[] { return readLinks(this.outDir); }

  /** Files the agent changed (auto mode): unified diff against the snapshot. */
  changes(): FileChange[] { return listChanges(this.cwd, this.outDir); }
  /** Restore one file, or all, to the snapshot taken before the agent edited it. */
  revert(file?: string): string[] { return revertChanges(this.cwd, this.outDir, file); }
}

/** Proposals a session's agent submitted (atlas_propose writes them to <out>/proposals). */
export function readProposals(outDir: string): { file: string; data: unknown }[] {
  const dir = path.join(outDir, 'proposals');
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter((f) => f.endsWith('.json')).sort().map((f) => {
    const file = path.join(dir, f);
    try { return { file, data: JSON.parse(fs.readFileSync(file, 'utf8')) as unknown }; } catch { return { file, data: null }; }
  });
}

/** Cross-repo links a session's agent suggested (atlas_propose_links). */
export function readLinks(outDir: string): unknown[] {
  try { return JSON.parse(fs.readFileSync(path.join(outDir, 'links.json'), 'utf8')) as unknown[]; } catch { return []; }
}

/** What the app needs from any agent session (pi over RPC, or an ACP agent). */
export interface AgentSession {
  readonly mode: PiMode;
  readonly outDir: string;
  readonly cwd: string;
  readonly running: boolean;
  start(): Promise<void>;
  prompt(message: string): void;
  abort(): void;
  stop(): void;
  proposals(): { file: string; data: unknown }[];
  links(): unknown[];
  changes(): FileChange[];
  revert(file?: string): string[];
  /** Models the engine offers, and the current one (when it can tell). */
  models(): Promise<ModelList>;
  /** Switch the model for the next turns. */
  setModel(id: string): Promise<void>;
}

/** Models an engine offers for this session. */
export interface ModelList { models: { id: string; label: string }[]; current?: string }

/** A file the agent changed with its diff. */
export interface FileChange { file: string; diff: string; created: boolean; deleted: boolean }

/** A snapshot of a file before the agent's first edit. */
interface Snap { file: string; existed: boolean; content: string | null }

/** Read the snapshots of a session. */
function snaps(outDir: string): { meta: string; snap: Snap }[] {
  const dir = path.join(outDir, 'snapshots');
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter((f) => f.endsWith('.json')).map((f) => {
    const meta = path.join(dir, f);
    return { meta, snap: JSON.parse(fs.readFileSync(meta, 'utf8')) as Snap };
  });
}

/** Diffs of every file the agent changed against its snapshot. */
export function listChanges(root: string, outDir: string): FileChange[] {
  const out: FileChange[] = [];
  for (const { snap } of snaps(outDir)) {
    const abs = path.join(root, snap.file);
    const now = fs.existsSync(abs) ? fs.readFileSync(abs, 'utf8') : null;
    const before = snap.content;
    if (now === before) continue;
    out.push({ file: snap.file, diff: unifiedDiff(before || '', now || '', snap.file), created: !snap.existed && now != null, deleted: now == null && snap.existed });
  }
  return out.sort((a, b) => a.file.localeCompare(b.file));
}

/** Restore one file (or all) to the snapshot taken before the agent edited it. */
export function revertChanges(root: string, outDir: string, file?: string): string[] {
  const done: string[] = [];
  for (const { meta, snap } of snaps(outDir)) {
    if (file && snap.file !== file) continue;
    const abs = path.resolve(root, snap.file);
    if (!abs.startsWith(path.resolve(root) + path.sep)) continue;
    if (snap.existed && snap.content != null) { fs.mkdirSync(path.dirname(abs), { recursive: true }); fs.writeFileSync(abs, snap.content); } else if (fs.existsSync(abs)) fs.unlinkSync(abs);
    fs.unlinkSync(meta);
    done.push(snap.file);
  }
  return done;
}

/** Create a fresh session folder under a base folder. */
export function sessionDir(base: string): string {
  return fs.mkdtempSync(path.join(base || os.tmpdir(), 'ai-'));
}
