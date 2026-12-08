/*
 * The `codeatlas serve` and `codeatlas sessions` commands.
 *   serve [--root dir] [--host h] [--port p] [--webhooks]   serve this repository to remote IDEs and CLIs; prints the URL
 *                     and a one-time pairing token; --webhooks adds /hooks/github|linear|jira (serve.yml) (type "pair" for a new one, "clients" to list them, "revoke <id>")
 *   sessions attach <url> [--name n]   pair with a server (the pairing token from CODEATLAS_PAIRING_TOKEN or stdin)
 *   sessions list | start "<prompt>" [--mode plan|auto] | apply <task> | revert <task> | stop <task> | remove <task>
 *            | proposal <task> | clients | detach      [--remote url]
 * Remotes are kept in <cache>/remotes.json (owner-only); session tokens never go in argv, URLs or output.
 */
import * as path from 'path';
import * as readline from 'readline';
import * as store from '../main/store.js';
import * as workspaces from '../main/workspaces.js';
import { RemoteClient, applyTask, checkUrl, loadRemotes, revertTask, saveRemotes, type Remote } from './remote.js';

/** Flags as parsed by codeatlas.ts. */
type Flags = Record<string, string | boolean>;
/** A flag value if it is a string. */
const str = (v: string | boolean | undefined) => (typeof v === 'string' ? v : undefined);
/** Print a progress line to stderr. */
const log = (m: string) => process.stderr.write(`· ${m}\n`);
/** The CLI's remotes file. */
const remotesFile = () => path.join(store.cacheBase(), 'remotes.json');

/** Read one line from stdin (the pairing token when not in the environment). */
function readLine(prompt: string): Promise<string> {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stderr, terminal: false });
    process.stderr.write(prompt);
    rl.once('line', (l) => { rl.close(); resolve(l.trim()); });
    rl.once('close', () => resolve(''));
  });
}

/** `codeatlas serve`: start the server (with the webhook routes when asked) and keep it until Ctrl+C. */
export async function runServe(flags: Flags, cwd: string): Promise<number> {
  const { startServe, coreRunner, serveDir } = await import('./serve.js');
  const { createMcpServer } = await import('./mcpserver.js');
  const root = workspaces.findRepoRoot(path.resolve(cwd, str(flags.root) || '.'));
  const dir = serveDir();
  const hooks = flags.webhooks ? (await import('./hooks.js')).webhookRoutes((await import('./hooks.js')).loadHookConfig(dir), root, { log }) : null;
  const srv = await startServe({
    root, host: str(flags.host) || '127.0.0.1', port: Number(str(flags.port)) || 7420, runner: coreRunner(dir), routes: hooks ? hooks.routes : undefined,
    worktrees: path.join(store.cacheBase(), 'worktrees', path.basename(store.repoCacheDir(root))),
    mcp: createMcpServer({ root, mode: 'plan' }),
  });
  if (hooks) hooks.bind(srv);
  log(`Code Atlas serving ${root}`);
  log(`URL: ${srv.url}   (MCP at ${srv.url}/mcp)`);
  if (hooks) log(`${hooks.describe()} (config: ${path.join(dir, 'serve.yml')})`);
  log(`settings: ${path.join(dir, 'settings.json')}; AI token from CODEATLAS_AI_TOKEN`);
  /** Show a new pairing token to the operator (never logged elsewhere). */
  const pair = () => process.stderr.write(`\nPairing token (one-time, 10 minutes): ${srv.auth.newPairing()}\nOn the client: codeatlas sessions attach ${srv.url}   (or Code Atlas: Attach Remote Session…)\n\n`);
  pair();
  const rl = readline.createInterface({ input: process.stdin, terminal: false });
  rl.on('line', (l) => {
    const [c, arg] = l.trim().split(/\s+/);
    if (c === 'pair') pair();
    else if (c === 'clients') for (const x of srv.auth.list()) log(`${x.id}  ${x.kind}  ${x.name}  last seen ${new Date(x.lastSeen).toISOString()}  expires ${new Date(x.expires).toISOString()}`);
    else if (c === 'revoke' && arg) log(srv.auth.revoke(arg) ? `revoked ${arg}` : `no client ${arg}`);
    else if (c === 'tasks') for (const t of srv.tasks()) log(`${t.id}  ${t.mode}  ${t.status}${t.needsReview ? '  needs review' : ''}  ${t.source.kind}:${t.source.by}  ${t.prompt.split('\n')[0].slice(0, 60)}`);
    else if (c) log('commands: pair, clients, revoke <id>, tasks');
  });
  await new Promise<void>((resolve) => { process.once('SIGINT', resolve); process.once('SIGTERM', resolve); });
  rl.close();
  await srv.close();
  return 0;
}

/** `codeatlas sessions …`: the client side. */
export async function runSessions(pos: string[], flags: Flags, cwd: string, json: boolean): Promise<number> {
  const sub = pos.shift() || 'list';
  const file = remotesFile();
  let remotes = loadRemotes(file);
  /** Store a renewed or new remote. */
  const keep = (r: Remote) => { remotes = [...remotes.filter((x) => x.url !== r.url), r]; saveRemotes(file, remotes); };
  /** Print JSON (--json) or text. */
  const out = (v: unknown, text: string) => process.stdout.write(json ? JSON.stringify(v, null, 2) + '\n' : text + '\n');

  if (sub === 'attach') {
    const url = checkUrl(pos[0] || '');
    const token = process.env.CODEATLAS_PAIRING_TOKEN || await readLine('Pairing token: ');
    if (!token) { log('no pairing token'); return 2; }
    const r = await RemoteClient.pair(url, token, { name: str(flags.name) || `codeatlas CLI (${process.env.USER || 'user'})`, kind: 'cli' });
    keep(r);
    out({ url: r.url, client: r.client, expires: r.expires }, `attached to ${r.url} as ${r.client.id} (session until ${new Date(r.expires).toISOString()})`);
    return 0;
  }
  const want = str(flags.remote) ? checkUrl(str(flags.remote)!) : undefined;
  const remote = want ? remotes.find((x) => x.url === want) : remotes[remotes.length - 1];
  if (!remote) { log(want ? `not attached to ${want}` : 'not attached to a server: codeatlas sessions attach <url>'); return 2; }
  const client = new RemoteClient(remote, keep);
  const root = workspaces.findRepoRoot(cwd);
  const cache = store.repoCacheDir(root);
  const id = pos[0] || '';

  switch (sub) {
    case 'list': {
      const tasks = await client.tasks();
      out(tasks, tasks.length ? tasks.map((t) => `${t.id}  ${t.mode === 'plan' ? 'Plan ' : 'Agent'}  ${t.state ? `${t.state.stage}${t.state.waiting ? ' (waiting)' : ''}${t.state.busy ? ' (working)' : ''} — ${t.state.note}` : t.status}${t.needsReview ? '  [needs review]' : ''}\n    ${t.source.kind === 'webhook' ? `${t.source.provider} ${t.source.ref || ''}: ${t.source.title || ''}` : t.prompt.split('\n')[0].slice(0, 100)}${t.state && t.state.touched.length ? `\n    changed: ${t.state.touched.join(', ')}` : ''}`).join('\n') : 'no tasks');
      return 0;
    }
    case 'start': {
      const prompt = pos.join(' ').trim();
      if (!prompt) { log('usage: codeatlas sessions start "<what to do>" [--mode plan|auto]'); return 2; }
      const t = await client.start(prompt, str(flags.mode) === 'auto' ? 'auto' : 'plan');
      out(t, `started ${t.id} (${t.mode === 'plan' ? 'Plan' : 'Agent'} mode) in a worktree on the server`);
      return 0;
    }
    case 'apply': {
      const d = await client.diff(id);
      if (!d.patch) { out({ files: [] }, 'the task changed nothing'); return 0; }
      const files = await applyTask(root, cache, id, d.patch);
      out({ files }, `applied ${id}: ${files.join(', ')}\nrevert with: codeatlas sessions revert ${id}`);
      return 0;
    }
    case 'revert': {
      const files = await revertTask(root, cache, id);
      out({ files }, `reverted ${id}: ${files.join(', ')}`);
      return 0;
    }
    case 'diff': { const d = await client.diff(id); process.stdout.write(json ? JSON.stringify(d, null, 2) + '\n' : d.patch); return 0; }
    case 'proposal': { const p = await client.proposal(id); out(p, JSON.stringify(p, null, 2)); return 0; }
    case 'stop': { await client.stop(id); out({ stopped: id }, `stopped ${id}`); return 0; }
    case 'remove': { await client.remove(id); out({ removed: id }, `removed ${id} and its worktree`); return 0; }
    case 'reviewed': { await client.reviewed(id); out({ reviewed: id }, `marked ${id} as reviewed`); return 0; }
    case 'clients': { const c = await client.clients(); out(c, c.map((x) => `${x.id}  ${x.kind}  ${x.name}  last seen ${new Date(x.lastSeen).toISOString()}`).join('\n')); return 0; }
    case 'detach': { await client.detach().catch(() => undefined); remotes = remotes.filter((x) => x.url !== remote.url); saveRemotes(file, remotes); out({ detached: remote.url }, `detached from ${remote.url}`); return 0; }
    default:
      log(`unknown sessions command "${sub}"`);
      return 2;
  }
}
