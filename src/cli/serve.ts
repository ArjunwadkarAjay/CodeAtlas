/*
 * `codeatlas serve`: Code Atlas on a server machine, for IDEs and CLIs elsewhere. One repository per server.
 *   - Pairing: the server prints a one-time pairing token (10 minutes); a client exchanges it (`Authorization:
 *     Pairing <token>`, POST /pair) for a session token sent as `Authorization: Bearer <token>` on every call —
 *     never in URLs, argv or logs. Session tokens expire (12 h), can be refreshed (reconnect: the old one stops
 *     working) and revoked; the server lists its clients. Tokens are kept only as hashes.
 *   - Remote tasks: each runs the engine's agent (the core service's AI session, Plan or Agent mode) in its own git
 *     worktree outside the repository, so it never touches a checkout; clients read its session state and its
 *     patch, and apply or revert the patch on their side (`codeatlas sessions`, the IDE's Sessions view).
 *   - MCP: the Code Atlas MCP server at /mcp, behind the same session tokens (mcpHandler).
 * Settings (AI engine, provider, model) come from the server's own config folder (CODEATLAS_SERVE_DIR, default
 * ~/.config/codeatlas/serve); the AI token only from the CODEATLAS_AI_TOKEN environment variable, into the agent's
 * environment. Webhooks (hooks.ts) start tasks through `startTask` and extra `routes`.
 */
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as http from 'http';
import * as os from 'os';
import * as path from 'path';
import { mcpHandler, originAllowed, readJson, sendJson } from './http-mcp.js';
import type { McpServer } from './mcpserver.js';
import * as gitOps from '../main/git.js';
import type { SessionState } from '../shared/session.js';

/** What kind of client paired. */
export type ClientKind = 'ide' | 'cli' | 'other';
/** A paired client as the server lists it (no token). */
export interface Client { id: string; name: string; kind: ClientKind; created: number; lastSeen: number; expires: number }
/** A session token handed to a client. */
export interface Grant { token: string; expires: number; client: Client }

/** Hash a token (tokens are stored and looked up only as hashes). */
const hash = (t: string) => crypto.createHash('sha256').update(t).digest('hex');
/** A new random token. */
const newToken = () => crypto.randomBytes(32).toString('base64url');
/** The value of an `Authorization: <scheme> <value>` header. */
const credential = (header: string | undefined, scheme: string): string | null => {
  const m = new RegExp(`^${scheme}\\s+(\\S+)$`, 'i').exec(header || '');
  return m ? m[1] : null;
};

/** Pairing and session tokens: one-time pairing tokens exchanged for expiring session tokens, refresh, revoke, the client list. */
export class Auth {
  private readonly pairings = new Map<string, number>();
  private readonly tokens = new Map<string, string>();
  private readonly clients = new Map<string, Client & { tokenHash: string }>();
  private failures = 0;
  private readonly now: () => number;
  private readonly pairingTtl: number;
  private readonly sessionTtl: number;

  /** Token lifetimes (pairing 10 minutes, session 12 hours) and a clock (tests). */
  constructor(opts: { pairingTtlMs?: number; sessionTtlMs?: number; now?: () => number } = {}) {
    this.now = opts.now || Date.now;
    this.pairingTtl = opts.pairingTtlMs ?? 10 * 60 * 1000;
    this.sessionTtl = opts.sessionTtlMs ?? 12 * 60 * 60 * 1000;
  }

  /** A new one-time pairing token (shown once to the operator). */
  newPairing(): string {
    const t = newToken();
    this.pairings.set(hash(t), this.now() + this.pairingTtl);
    this.failures = 0;
    return t;
  }

  /** Exchange a pairing token (from `Authorization: Pairing <token>`) for a session token; null when it is unknown, used or expired. Ten failed attempts void every open pairing token. */
  exchange(header: string | undefined, info: { name?: unknown; kind?: unknown }): Grant | null {
    const t = credential(header, 'Pairing');
    const key = t ? hash(t) : '';
    const until = key ? this.pairings.get(key) : undefined;
    if (!until || until < this.now()) {
      if (key) this.pairings.delete(key);
      if (++this.failures >= 10) this.pairings.clear();
      return null;
    }
    this.pairings.delete(key);
    const kind: ClientKind = info.kind === 'ide' || info.kind === 'cli' ? info.kind : 'other';
    const now = this.now();
    const client = { id: `c-${crypto.randomBytes(6).toString('hex')}`, name: String(info.name || kind).slice(0, 80), kind, created: now, lastSeen: now, expires: 0, tokenHash: '' };
    this.clients.set(client.id, client);
    return this.issue(client);
  }

  /** Give a client a new session token (the old one stops working). */
  private issue(client: Client & { tokenHash: string }): Grant {
    if (client.tokenHash) this.tokens.delete(client.tokenHash);
    const token = newToken();
    client.tokenHash = hash(token);
    client.expires = this.now() + this.sessionTtl;
    this.tokens.set(client.tokenHash, client.id);
    return { token, expires: client.expires, client: this.view(client) };
  }

  /** A client without its token hash. */
  private view(c: Client & { tokenHash: string }): Client {
    return { id: c.id, name: c.name, kind: c.kind, created: c.created, lastSeen: c.lastSeen, expires: c.expires };
  }

  /** The client of a `Bearer` session token that has not expired (its last-seen time is updated), else null. */
  check(header: string | undefined): Client | null {
    const t = credential(header, 'Bearer');
    if (!t) return null;
    const id = this.tokens.get(hash(t));
    const c = id ? this.clients.get(id) : undefined;
    if (!c) return null;
    if (c.expires < this.now()) { this.revoke(c.id); return null; }
    c.lastSeen = this.now();
    return this.view(c);
  }

  /** Reconnect: a new session token and expiry for a client (the old token stops working). */
  refresh(id: string): Grant | null {
    const c = this.clients.get(id);
    return c ? this.issue(c) : null;
  }

  /** Revoke a client: its token stops working and it leaves the list. */
  revoke(id: string): boolean {
    const c = this.clients.get(id);
    if (!c) return false;
    this.tokens.delete(c.tokenHash);
    this.clients.delete(id);
    return true;
  }

  /** The paired clients, most recently seen first. */
  list(): Client[] {
    return [...this.clients.values()].map((c) => this.view(c)).sort((a, b) => b.lastSeen - a.lastSeen);
  }
}

/** Where a remote task came from: a client, or a webhook (its ticket is untrusted data and its result needs review). */
export interface TaskSource { kind: 'client' | 'webhook'; by: string; provider?: string; ref?: string; url?: string; title?: string }
/** A remote task: an agent run in its own worktree. */
export interface RemoteTask {
  id: string; prompt: string; mode: 'plan' | 'auto'; base: string; worktree: string; created: number;
  source: TaskSource;
  /** results from webhooks wait for the developer's review */
  needsReview: boolean;
  status: 'starting' | 'running' | 'stopped' | 'error';
  error?: string;
}
/** A task with where its agent is (the core's session state). */
export interface TaskView extends RemoteTask { state: SessionState | null }

/** Runs a task's agent: the engine's AI session in the task's worktree (tests use a stub). */
export interface TaskRunner {
  /** Start the agent in the task's worktree and send it the prompt. */
  start(task: RemoteTask): Promise<void>;
  /** Stop the agent. */
  stop(task: RemoteTask): Promise<void>;
  /** The agent's session state, when it has one. */
  state(task: RemoteTask): Promise<SessionState | null>;
  /** Release the engine. */
  dispose?(): void;
}

/** The server's options. */
export interface ServeOptions {
  root: string;
  host?: string;
  port?: number;
  /** where worktrees go (default <cache>/worktrees/<repo>) */
  worktrees?: string;
  runner: TaskRunner;
  auth?: Auth;
  /** the MCP server for /mcp (none: 404) */
  mcp?: McpServer;
  /** extra routes (webhooks) tried before the API; return true when handled */
  routes?: (req: http.IncomingMessage, res: http.ServerResponse, url: string) => boolean;
}

/** A running `codeatlas serve`. */
export interface Serve {
  server: http.Server;
  auth: Auth;
  url: string;
  /** Start a task (from a client or a webhook). */
  startTask(prompt: string, mode: 'plan' | 'auto', source: TaskSource): Promise<RemoteTask>;
  /** Every task. */
  tasks(): RemoteTask[];
  /** Stop the agents, release the engine and stop listening. */
  close(): Promise<void>;
}

/** Start the server: the pairing / session API, remote tasks in worktrees, and MCP at /mcp. */
export async function startServe(opts: ServeOptions): Promise<Serve> {
  const root = path.resolve(opts.root);
  const auth = opts.auth || new Auth();
  const tasks = new Map<string, RemoteTask>();
  const wtBase = opts.worktrees || path.join(os.homedir(), '.cache', 'codeatlas', 'worktrees', crypto.createHash('sha1').update(root).digest('hex').slice(0, 16));
  const mcp = opts.mcp ? mcpHandler(opts.mcp, (h) => !!auth.check(h)) : null;

  /** Start a task: a worktree at HEAD, then the agent in it. */
  const startTask = async (prompt: string, mode: 'plan' | 'auto', source: TaskSource): Promise<RemoteTask> => {
    const id = `task-${crypto.randomBytes(5).toString('hex')}`;
    const worktree = path.join(wtBase, id);
    const base = await gitOps.worktreeAdd(root, worktree);
    const task: RemoteTask = { id, prompt: prompt.slice(0, 20000), mode, base, worktree, created: Date.now(), source, needsReview: source.kind === 'webhook', status: 'starting' };
    tasks.set(id, task);
    opts.runner.start(task).then(() => { task.status = 'running'; }, (e: Error) => { task.status = 'error'; task.error = e.message; });
    return task;
  };
  /** A task with its agent's state. */
  const view = async (t: RemoteTask): Promise<TaskView> => ({ ...t, state: await opts.runner.state(t).catch(() => null) });

  const server = http.createServer((req, res) => {
    const url = (req.url || '/').split('?')[0];
    /** Answer with JSON. */
    const send = (status: number, body?: unknown) => sendJson(res, status, body);
    if (opts.routes && opts.routes(req, res, url)) return;
    if (url === '/mcp') { if (mcp) mcp(req, res); else send(404, { error: 'no MCP server' }); return; }
    if (!originAllowed(req.headers.origin)) { send(403, { error: 'origin not allowed' }); return; }
    // Pairing: the only call without a session token.
    if (url === '/pair' && req.method === 'POST') {
      void readJson(req, res, 64 * 1024).then((body) => {
        if (body === null) return;
        const grant = auth.exchange(req.headers.authorization, (body || {}) as { name?: unknown; kind?: unknown });
        if (!grant) send(401, { error: 'pairing token unknown, used or expired' }); else send(200, grant);
      });
      return;
    }
    const client = auth.check(req.headers.authorization);
    if (!client) { sendJson(res, 401, { error: 'unauthorized' }, { 'WWW-Authenticate': 'Bearer' }); return; }
    void route(req, res, url, client).catch((e: Error) => { if (!res.writableEnded) send(500, { error: e.message }); });
  });

  /** The API behind a session token. */
  const route = async (req: http.IncomingMessage, res: http.ServerResponse, url: string, client: Client): Promise<void> => {
    /** Answer with JSON. */
    const send = (status: number, body?: unknown) => sendJson(res, status, body);
    const m = req.method || 'GET';
    if (url === '/info' && m === 'GET') return send(200, { name: path.basename(root), version: VERSION, client });
    if (url === '/session/refresh' && m === 'POST') return send(200, auth.refresh(client.id));
    if (url === '/session' && m === 'DELETE') { auth.revoke(client.id); return send(200, { revoked: client.id }); }
    if (url === '/clients' && m === 'GET') return send(200, auth.list());
    const cm = /^\/clients\/([\w-]+)$/.exec(url);
    if (cm && m === 'DELETE') return send(auth.revoke(cm[1]) ? 200 : 404, { revoked: cm[1] });
    if (url === '/tasks' && m === 'GET') return send(200, await Promise.all([...tasks.values()].sort((a, b) => b.created - a.created).map(view)));
    if (url === '/tasks' && m === 'POST') {
      const body = (await readJson(req, res, 256 * 1024)) as { prompt?: unknown; mode?: unknown } | null;
      if (body === null) return;
      const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';
      if (!prompt) return send(400, { error: 'prompt is required' });
      return send(201, await startTask(prompt, body.mode === 'auto' ? 'auto' : 'plan', { kind: 'client', by: client.name }));
    }
    const tm = /^\/tasks\/(task-[0-9a-f]+)(\/diff|\/stop|\/reviewed|\/proposal)?$/.exec(url);
    const task = tm ? tasks.get(tm[1]) : undefined;
    if (tm && !task) return send(404, { error: 'no such task' });
    if (task && !tm![2] && m === 'GET') return send(200, await view(task));
    if (task && tm![2] === '/diff' && m === 'GET') {
      const patch = await gitOps.diffBetween(task.worktree, task.base);
      return send(200, { id: task.id, base: task.base, patch, files: gitOps.patchFiles(patch) });
    }
    if (task && tm![2] === '/proposal' && m === 'GET') {
      const st = await opts.runner.state(task).catch(() => null);
      if (!st || !st.proposal || !st.proposal.settled) return send(404, { error: 'no proposal yet' });
      return send(200, JSON.parse(fs.readFileSync(st.proposal.file, 'utf8')));
    }
    if (task && tm![2] === '/stop' && m === 'POST') { await opts.runner.stop(task); task.status = 'stopped'; return send(200, await view(task)); }
    if (task && tm![2] === '/reviewed' && m === 'POST') { task.needsReview = false; return send(200, await view(task)); }
    if (task && !tm![2] && m === 'DELETE') {
      await opts.runner.stop(task).catch(() => undefined);
      await gitOps.worktreeRemove(root, task.worktree);
      tasks.delete(task.id);
      return send(200, { removed: task.id });
    }
    send(404, { error: 'not found' });
  };

  await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(opts.port ?? 0, opts.host || '127.0.0.1', () => resolve()); });
  const a = server.address() as { address: string; port: number };
  const url = `http://${a.address.includes(':') ? `[${a.address}]` : a.address}:${a.port}`;
  return {
    server, auth, url, startTask,
    /** Every task. */
    tasks: () => [...tasks.values()],
    /** Stop the agents, release the engine and stop listening. */
    close: async () => {
      for (const t of tasks.values()) await opts.runner.stop(t).catch(() => undefined);
      opts.runner.dispose?.();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

/** The engine version reported by /info. */
let VERSION = '0.0.0';
try { VERSION = (JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', '..', 'package.json'), 'utf8')) as { version: string }).version; } catch { /* unknown */ }

/** The folder of the server's own settings and data (never inside a repository): CODEATLAS_SERVE_DIR, else ~/.config/codeatlas/serve. */
export function serveDir(): string {
  return process.env.CODEATLAS_SERVE_DIR || path.join(os.homedir(), '.config', 'codeatlas', 'serve');
}

/** The default task runner: a core service that indexes each task's worktree and runs its AI session there, with the server's settings and the AI token from CODEATLAS_AI_TOKEN (only into the agent's environment). */
export function coreRunner(dir = serveDir()): TaskRunner {
  /* eslint-disable @typescript-eslint/no-require-imports */
  const { createCore } = require('../core/service.js') as typeof import('../core/service.js');
  const { Settings } = require('../main/settings.js') as typeof import('../main/settings.js');
  const { CHANNELS } = require('../shared/ipc.js') as typeof import('../shared/ipc.js');
  /* eslint-enable @typescript-eslint/no-require-imports */
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  let token = process.env.CODEATLAS_AI_TOKEN || null;
  const core = createCore({
    settings: new Settings(dir), userDataDir: path.join(dir, 'data'), version: VERSION, packaged: true, startRepo: null,
    secrets: { available: () => true, has: () => !!token, get: () => token, set: (_n, v) => { token = v || null; } },
    emit: () => undefined,
  });
  return {
    start: async (t) => {
      // Index the worktree first: the agent runs only in an opened repository, and gets the code graph.
      await core.invoke(CHANNELS.indexRepo, t.worktree);
      await core.invoke(CHANNELS.aiStart, t.worktree, t.mode, t.id, undefined, 'user');
      await core.invoke(CHANNELS.aiPrompt, t.prompt, t.id, t.prompt.slice(0, 400));
    },
    stop: async (t) => { await core.invoke(CHANNELS.aiStop, t.id); },
    state: async (t) => ((await core.invoke(CHANNELS.aiSessions)) as SessionState[]).find((s) => s.chat === t.id) || null,
    dispose: () => core.dispose(),
  };
}
