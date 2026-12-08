/*
 * A client of `codeatlas serve` (serve.ts), shared by the CLI (`codeatlas sessions`) and the IDE's Sessions view:
 * pair with a one-time token, then call the API with the session token in the Authorization header only, refreshing
 * it before it expires; list, start, stop and remove remote tasks; fetch a task's patch or proposal; and apply or
 * revert a patch in the local checkout (git apply, three-way, checked first). Plain http is accepted only for this
 * machine; any other server must use https. The CLI keeps its remotes in an owner-only file in the user cache.
 */
import * as fs from 'fs';
import * as path from 'path';
import type { Client, Grant, RemoteTask, TaskView } from './serve.js';
import { applyPatch } from '../main/git.js';

/** A paired server as a client keeps it. */
export interface Remote { url: string; token: string; expires: number; client: Client }

/** Is the URL one a session token may be sent to: https, or http to this machine only. Returns the normalized origin. */
export function checkUrl(raw: string): string {
  let u: URL;
  try { u = new URL(raw); } catch { throw new Error(`Not a URL: ${raw}`); }
  const local = ['localhost', '127.0.0.1', '[::1]', '::1'].includes(u.hostname);
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && local)) throw new Error('Use https for a server on another machine (plain http only for localhost).');
  if (u.username || u.password || u.search) throw new Error('The server URL takes no credentials or query.');
  return u.origin;
}

/** Calls a paired server; `onRefresh` is told when the session token was renewed (to store it). */
export class RemoteClient {
  /** A client for a paired server. */
  constructor(public remote: Remote, private readonly onRefresh?: (r: Remote) => void) {}

  /** Pair with a server: exchange the one-time pairing token for a session token. */
  static async pair(url: string, pairingToken: string, info: { name: string; kind: 'ide' | 'cli' }): Promise<Remote> {
    const origin = checkUrl(url);
    const r = await fetch(`${origin}/pair`, { method: 'POST', headers: { Authorization: `Pairing ${pairingToken.trim()}`, 'Content-Type': 'application/json' }, body: JSON.stringify(info) });
    if (!r.ok) throw new Error(r.status === 401 ? 'The pairing token is unknown, used or expired: ask the server for a new one (codeatlas serve prints it).' : `Pairing failed (${r.status}).`);
    const g = await r.json() as Grant;
    return { url: origin, token: g.token, expires: g.expires, client: g.client };
  }

  /** Call the API; renews the session token first when it expires within the hour. */
  async call<T>(method: string, route: string, body?: unknown): Promise<T> {
    if (route !== '/session/refresh' && this.remote.expires - Date.now() < 60 * 60 * 1000) await this.refresh();
    const r = await fetch(`${this.remote.url}${route}`, {
      method, headers: { Authorization: `Bearer ${this.remote.token}`, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (r.status === 401) throw new Error('The server no longer accepts this session (expired or revoked): attach again.');
    const data = await r.json().catch(() => ({})) as T & { error?: string };
    if (!r.ok) throw new Error(data.error || `${method} ${route} failed (${r.status})`);
    return data;
  }

  /** Reconnect: a new session token (the old one stops working). */
  async refresh(): Promise<void> {
    const g = await this.call<Grant>('POST', '/session/refresh');
    this.remote = { ...this.remote, token: g.token, expires: g.expires };
    this.onRefresh?.(this.remote);
  }

  /** The server's repository name and version. */
  info(): Promise<{ name: string; version: string; client: Client }> { return this.call('GET', '/info'); }
  /** The paired clients. */
  clients(): Promise<Client[]> { return this.call('GET', '/clients'); }
  /** Revoke another client. */
  revokeClient(id: string): Promise<unknown> { return this.call('DELETE', `/clients/${encodeURIComponent(id)}`); }
  /** End this client's session on the server. */
  detach(): Promise<unknown> { return this.call('DELETE', '/session'); }
  /** The tasks, newest first, with their session state. */
  tasks(): Promise<TaskView[]> { return this.call('GET', '/tasks'); }
  /** One task. */
  task(id: string): Promise<TaskView> { return this.call('GET', `/tasks/${id}`); }
  /** Start a task. */
  start(prompt: string, mode: 'plan' | 'auto'): Promise<RemoteTask> { return this.call('POST', '/tasks', { prompt, mode }); }
  /** A task's changes as a patch. */
  diff(id: string): Promise<{ id: string; base: string; patch: string; files: string[] }> { return this.call('GET', `/tasks/${id}/diff`); }
  /** A Plan task's proposal. */
  proposal(id: string): Promise<unknown> { return this.call('GET', `/tasks/${id}/proposal`); }
  /** Stop a task's agent. */
  stop(id: string): Promise<TaskView> { return this.call('POST', `/tasks/${id}/stop`); }
  /** Mark a webhook task as reviewed. */
  reviewed(id: string): Promise<TaskView> { return this.call('POST', `/tasks/${id}/reviewed`); }
  /** Remove a task and its worktree. */
  remove(id: string): Promise<unknown> { return this.call('DELETE', `/tasks/${id}`); }
}

/** Where a checkout keeps the patches it applied from remote tasks (for revert): outside the repository. */
const appliedFile = (cacheDir: string, task: string) => path.join(cacheDir, 'applied', `${task.replace(/[^\w-]/g, '')}.patch`);

/** Apply a task's patch to the local checkout (three-way, checked first) and remember it for revert. Returns the files changed. */
export async function applyTask(root: string, cacheDir: string, task: string, patch: string): Promise<string[]> {
  const files = await applyPatch(root, patch, { threeWay: true });
  const f = appliedFile(cacheDir, task);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, patch, { mode: 0o600 });
  return files;
}

/** Take an applied task's patch back out of the local checkout (three-way, so the index is restored too). Returns the files changed. */
export async function revertTask(root: string, cacheDir: string, task: string): Promise<string[]> {
  const f = appliedFile(cacheDir, task);
  if (!fs.existsSync(f)) throw new Error(`Task ${task} was not applied here.`);
  const files = await applyPatch(root, fs.readFileSync(f, 'utf8'), { reverse: true, threeWay: true });
  fs.rmSync(f);
  return files;
}

/** The CLI's paired servers, kept in an owner-only file. */
export function loadRemotes(file: string): Remote[] {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')) as Remote[]; } catch { return []; }
}

/** Save the CLI's paired servers (owner-only file). */
export function saveRemotes(file: string, list: Remote[]): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(list, null, 1), { mode: 0o600 });
  fs.chmodSync(file, 0o600);
}
