/*
 * `codeatlas serve` (src/cli/serve.ts): one-time pairing tokens exchanged for expiring session tokens, refresh
 * (the old token stops working), revoke, the client list; the HTTP API takes the session token only in the
 * Authorization header; MCP at /mcp behind the same tokens; the remote client refuses plain http to other machines.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { Auth, startServe, type TaskRunner } from '../../src/cli/serve.js';
import { RemoteClient, checkUrl } from '../../src/cli/remote.js';
import { createMcpServer } from '../../src/cli/mcpserver.js';
import { tempRepo } from '../fixtures/git-repo.js';

/** A runner that does nothing (no agent). */
const idle: TaskRunner = { start: async () => undefined, stop: async () => undefined, state: async () => null };

test('pairing tokens are one-time and expire; session tokens expire, refresh and revoke', () => {
  let now = 1000;
  const auth = new Auth({ now: () => now, pairingTtlMs: 100, sessionTtlMs: 1000 });
  const p = auth.newPairing();
  assert.equal(auth.exchange(`Bearer ${p}`, {}), null, 'a pairing token goes in the Pairing scheme');
  const g = auth.exchange(`Pairing ${p}`, { name: 'laptop', kind: 'ide' })!;
  assert.ok(g && g.token && g.client.kind === 'ide');
  assert.equal(auth.exchange(`Pairing ${p}`, {}), null, 'used once');
  const late = auth.newPairing(); now += 200;
  assert.equal(auth.exchange(`Pairing ${late}`, {}), null, 'expired');
  assert.equal(auth.check(`Bearer ${g.token}`)!.name, 'laptop');
  assert.equal(auth.check(`Pairing ${g.token}`), null);
  const r = auth.refresh(g.client.id)!;
  assert.equal(auth.check(`Bearer ${g.token}`), null, 'the old token stops working after a refresh');
  assert.ok(auth.check(`Bearer ${r.token}`));
  now += 2000;
  assert.equal(auth.check(`Bearer ${r.token}`), null, 'expired');
  assert.equal(auth.list().length, 0, 'an expired client leaves the list');
  const g2 = auth.exchange(`Pairing ${auth.newPairing()}`, {})!;
  assert.equal(auth.revoke(g2.client.id), true);
  assert.equal(auth.check(`Bearer ${g2.token}`), null);
});

test('ten failed pairing attempts void the open pairing tokens', () => {
  const auth = new Auth();
  const p = auth.newPairing();
  for (let i = 0; i < 10; i++) auth.exchange(`Pairing wrong-${i}`, {});
  assert.equal(auth.exchange(`Pairing ${p}`, {}), null);
});

test('only https, or http to this machine, gets a session token', () => {
  assert.equal(checkUrl('http://127.0.0.1:7420/'), 'http://127.0.0.1:7420');
  assert.equal(checkUrl('https://atlas.example.com'), 'https://atlas.example.com');
  assert.throws(() => checkUrl('http://atlas.example.com'), /https/);
  assert.throws(() => checkUrl('https://u:p@atlas.example.com'), /credentials/);
  assert.throws(() => checkUrl('https://atlas.example.com/?token=x'), /query/);
});

test('the HTTP API: pair, header-only session token, clients, refresh, revoke, MCP behind the token', { timeout: 60000 }, async () => {
  const root = tempRepo();
  process.env.CODEATLAS_CACHE_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'serve-cache-'));
  const srv = await startServe({ root, runner: idle, worktrees: fs.mkdtempSync(path.join(os.tmpdir(), 'serve-wt-')), mcp: createMcpServer({ root, mode: 'plan' }) });
  try {
    await assert.rejects(RemoteClient.pair(srv.url, 'nope', { name: 'x', kind: 'cli' }), /unknown, used or expired/);
    const remote = await RemoteClient.pair(srv.url, srv.auth.newPairing(), { name: 'laptop', kind: 'ide' });
    const client = new RemoteClient(remote);
    assert.equal((await client.info()).client.name, 'laptop');
    assert.equal((await fetch(`${srv.url}/clients`)).status, 401, 'no token');
    assert.equal((await fetch(`${srv.url}/clients?token=${remote.token}`)).status, 401, 'never in the URL');
    assert.equal((await fetch(`${srv.url}/clients`, { headers: { Authorization: `Bearer ${remote.token}`, Origin: 'https://evil.example' } })).status, 403);
    const cli = new RemoteClient(await RemoteClient.pair(srv.url, srv.auth.newPairing(), { name: 'ci', kind: 'cli' }));
    assert.deepEqual((await client.clients()).map((c) => c.name).sort(), ['ci', 'laptop']);
    // MCP with the session token.
    const mcp = await fetch(`${srv.url}/mcp`, { method: 'POST', headers: { Authorization: `Bearer ${remote.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) });
    assert.equal(mcp.status, 200);
    assert.ok(((await mcp.json()) as { result: { tools: { name: string }[] } }).result.tools.some((t) => t.name === 'atlas_search'));
    assert.equal((await fetch(`${srv.url}/mcp`, { method: 'POST', body: '{}' })).status, 401);
    // Reconnect: a new token, the old one is refused.
    const old = client.remote.token;
    await client.refresh();
    assert.notEqual(client.remote.token, old);
    assert.equal((await fetch(`${srv.url}/info`, { headers: { Authorization: `Bearer ${old}` } })).status, 401);
    // Revoke another client, then end this session.
    await client.revokeClient(cli.remote.client.id);
    await assert.rejects(cli.clients(), /no longer accepts/);
    await client.detach();
    await assert.rejects(client.info(), /no longer accepts/);
  } finally { await srv.close(); }
});
