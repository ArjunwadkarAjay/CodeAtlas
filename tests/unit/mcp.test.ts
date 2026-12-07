/*
 * The standalone MCP server (`codeatlas mcp`): one catalogue (atlas_* agent tools
 * and the older codeatlas_* tools), skills and rule packs as resources and
 * prompts, plan mode read-only, paths outside the repository refused; over stdio
 * (a generic JSON-RPC client on the real CLI) and Streamable HTTP (bearer token,
 * session id, origin check).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as readline from 'readline';
import { spawn } from 'child_process';
import { createMcpServer, outsideRoot, resourceFiles } from '../../src/cli/mcpserver.js';
import { serveHttp, tokenMatches, originAllowed } from '../../src/cli/http-mcp.js';

const APP = path.resolve(__dirname, '..', '..', '..', '..');
const SAMPLE = path.join(APP, 'examples', 'sample-project');

/** A temporary copy of the sample's web project (the sample stays unchanged). */
function copyRepo(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-repo-'));
  fs.cpSync(path.join(SAMPLE, 'web'), path.join(dir, 'web'), { recursive: true });
  return dir;
}

test('paths outside the repository are detected in any path argument', () => {
  assert.equal(outsideRoot('/r', { path: 'web/lib' }), null);
  assert.equal(outsideRoot('/r', { paths: ['web', '../etc'] }), '../etc');
  assert.equal(outsideRoot('/r', { file: '/etc/passwd' }), '/etc/passwd');
  assert.equal(outsideRoot('/r', { query: '../x' }), null);
});

test('resources are the skills, rule packs and schema', () => {
  const files = resourceFiles();
  assert.ok(files.includes('skills/codeatlas/SKILL.md'));
  assert.ok(files.includes('schema/proposal.schema.json'));
  assert.ok(files.some((f) => f.startsWith('rules/') && f.endsWith('.yml')));
});

test('bearer tokens compare exactly; only local origins pass', () => {
  assert.equal(tokenMatches('abc', 'Bearer abc'), true);
  assert.equal(tokenMatches('abc', 'Bearer abd'), false);
  assert.equal(tokenMatches('abc', undefined), false);
  assert.equal(originAllowed(undefined), true);
  assert.equal(originAllowed('http://localhost:3000'), true);
  assert.equal(originAllowed('https://evil.example'), false);
});

test('codeatlas mcp over stdio: one catalogue, resources, prompts, plan mode, root guard', { timeout: 120000 }, async () => {
  const root = copyRepo();
  const child = spawn(process.execPath, [path.join(APP, 'dist', 'node', 'cli', 'codeatlas.js'), 'mcp', '--cwd', root], { stdio: ['pipe', 'pipe', 'inherit'], env: { ...process.env, CODEATLAS_CACHE_DIR: fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-cache-')) } });
  const waiting = new Map<number, (v: { result?: any; error?: any }) => void>(); // eslint-disable-line @typescript-eslint/no-explicit-any
  readline.createInterface({ input: child.stdout! }).on('line', (l) => { const m = JSON.parse(l); waiting.get(m.id)?.(m); });
  let n = 0;
  /** Send a request and wait for its answer. */
  const rpc = (method: string, params: unknown = {}) => new Promise<{ result?: any; error?: any }>((resolve) => { const id = ++n; waiting.set(id, resolve); child.stdin!.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n'); }); // eslint-disable-line @typescript-eslint/no-explicit-any
  try {
    const init = await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } });
    assert.ok(init.result.capabilities.tools && init.result.capabilities.resources && init.result.capabilities.prompts);
    child.stdin!.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
    const names: string[] = (await rpc('tools/list')).result.tools.map((t: { name: string }) => t.name);
    for (const t of ['atlas_search', 'atlas_read', 'atlas_propose', 'atlas_guide', 'codeatlas_search']) assert.ok(names.includes(t), t);
    assert.ok(!names.includes('atlas_rewrite'), 'plan mode has no editing tools');
    const res = (await rpc('resources/list')).result.resources as { uri: string }[];
    assert.ok(res.some((r) => r.uri === 'codeatlas://skills/codeatlas/SKILL.md'));
    const read = (await rpc('resources/read', { uri: 'codeatlas://schema/proposal.schema.json' })).result.contents[0];
    assert.equal(read.mimeType, 'application/json');
    assert.ok((await rpc('resources/read', { uri: 'codeatlas://../package.json' })).error);
    const prompt = (await rpc('prompts/get', { name: 'codeatlas' })).result;
    assert.match(prompt.messages[0].content.text, /Code Atlas/);
    const refused = (await rpc('tools/call', { name: 'atlas_findings', arguments: { path: '../../etc' } })).result;
    assert.equal(refused.isError, true);
    assert.match(refused.content[0].text, /outside the repository/);
    const found = (await rpc('tools/call', { name: 'atlas_search', arguments: { query: 'quote' } })).result;
    assert.equal(found.isError, false);
    assert.match(found.content[0].text, /pricing/);
    assert.equal((await rpc('nope/method')).error.code, -32601);
  } finally { child.kill(); }
});

test('Streamable HTTP: token required, session id, batch, JSON answers', { timeout: 60000 }, async () => {
  const root = copyRepo();
  process.env.CODEATLAS_CACHE_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-cache-'));
  const srv = await serveHttp(createMcpServer({ root, mode: 'plan' }), { port: 0, token: 'secret-token' });
  const url = `http://127.0.0.1:${(srv.address() as { port: number }).port}/mcp`;
  /** POST a body with headers. */
  const post = (body: unknown, headers: Record<string, string> = {}) => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...headers }, body: JSON.stringify(body) });
  try {
    assert.equal((await post({ jsonrpc: '2.0', id: 1, method: 'ping' })).status, 401);
    assert.equal((await post({ jsonrpc: '2.0', id: 1, method: 'ping' }, { Authorization: 'Bearer wrong' })).status, 401);
    assert.equal((await post({ jsonrpc: '2.0', id: 1, method: 'ping' }, { Authorization: 'Bearer secret-token', Origin: 'https://evil.example' })).status, 403);
    const auth = { Authorization: 'Bearer secret-token' };
    const init = await post({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } }, auth);
    assert.equal(init.status, 200);
    const sid = init.headers.get('mcp-session-id');
    assert.ok(sid);
    assert.equal((await post({ jsonrpc: '2.0', method: 'notifications/initialized' }, { ...auth, 'Mcp-Session-Id': sid! })).status, 202);
    const batch = await (await post([{ jsonrpc: '2.0', id: 2, method: 'tools/list' }, { jsonrpc: '2.0', id: 3, method: 'prompts/list' }], { ...auth, 'Mcp-Session-Id': sid! })).json() as { id: number; result: any }[]; // eslint-disable-line @typescript-eslint/no-explicit-any
    assert.equal(batch.length, 2);
    assert.ok(batch[0].result.tools.some((t: { name: string }) => t.name === 'atlas_search'));
    assert.ok(batch[1].result.prompts.some((p: { name: string }) => p.name === 'codeatlas-docs'));
    assert.equal((await post({ jsonrpc: '2.0', id: 4, method: 'ping' }, { ...auth, 'Mcp-Session-Id': 'unknown' })).status, 404);
    assert.equal((await fetch(url, { headers: auth })).status, 405);
  } finally { srv.close(); }
});
