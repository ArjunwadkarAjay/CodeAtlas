import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { execFileSync } from 'child_process';
import { saveWorkspaces, linkWorkspace, unlinkWorkspace, setActiveWorkspace, readRegistry, candidateRepositories } from '../../src/main/openwiki.js';

function wikiRepo(base: string, name: string, withWiki = true): string {
  const d = path.join(base, name);
  fs.mkdirSync(path.join(d, 'openwiki'), { recursive: true });
  execFileSync('git', ['init', '-q'], { cwd: d });
  if (withWiki) fs.writeFileSync(path.join(d, 'openwiki', '.last-update.json'), '{}');
  return fs.realpathSync(d);
}

test('workspaces are written to the wiki registry with OpenWiki\'s rules (no CLI)', () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'ca-ow-'));
  const cfg = path.join(base, 'cfg');
  const web = wikiRepo(base, 'Shop Web'), inv = wikiRepo(base, 'inventory'), bare = wikiRepo(base, 'bare', false);
  assert.throws(() => saveWorkspaces([{ name: 'Solo', roots: [web] }], cfg), /at least two/);
  assert.throws(() => saveWorkspaces([{ name: 'X', roots: [web, bare] }], cfg), /no wiki yet/);
  const reg = linkWorkspace('Shop', [inv, web], cfg);
  const raw = JSON.parse(fs.readFileSync(path.join(cfg, 'wiki-workspaces.json'), 'utf8'));
  assert.equal(raw.version, 1);
  assert.deepEqual(raw.wikis.map((w: { id: string }) => w.id), ['inventory', 'shop-web'], 'slug ids, sorted by root');
  assert.deepEqual(raw.workspaces, [{ id: 'shop', name: 'Shop', wikis: ['inventory', 'shop-web'] }]);
  assert.equal(reg.workspaces[0].wikis.length, 2);
  if (process.platform !== 'win32') assert.equal(fs.statSync(path.join(cfg, 'wiki-workspaces.json')).mode & 0o777, 0o600);
  // a second workspace keeps the first; same name replaces; ids stay stable
  linkWorkspace('Ops', [inv, web], cfg);
  assert.deepEqual(readRegistry(cfg).workspaces.map((w) => w.name), ['Ops', 'Shop']);
  assert.match(setActiveWorkspace(web, 'Shop', cfg), /Shop/);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(cfg, 'wiki-workspaces.json'), 'utf8')).active, [{ wiki: 'shop-web', workspace: 'shop' }]);
  unlinkWorkspace('Shop', cfg);
  const after = JSON.parse(fs.readFileSync(path.join(cfg, 'wiki-workspaces.json'), 'utf8'));
  assert.deepEqual(after.workspaces.map((w: { id: string }) => w.id), ['ops']);
  assert.deepEqual(after.active, [], 'active selection of a removed workspace is dropped');
  const c = candidateRepositories(web, cfg);
  assert.ok(c.some((x) => x.root === bare && !x.hasWiki) && c.some((x) => x.root === inv && x.hasWiki));
});

test('OpenWiki tools reach every agent through the Code Atlas tool layer, by mode', async () => {
  const fake = path.join(__dirname, '..', 'fixtures', 'fake-mcp.js');
  const list = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ca-owt-')), 'tools.json');
  fs.writeFileSync(list, JSON.stringify([
    { name: 'openwiki_search', description: 'Search.', inputSchema: { type: 'object', properties: { root: { type: 'string' }, query: { type: 'string' } }, required: ['root', 'query'] } },
    { name: 'openwiki_begin', description: 'Begin.', inputSchema: { type: 'object', properties: { root: { type: 'string' }, mode: { type: 'string' } }, required: ['root', 'mode'] } },
  ]));
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'ca-owr-'));
  execFileSync('git', ['init', '-q'], { cwd: repo });
  const run = (mode: string) => execFileSync(process.execPath, ['-e', `
    const { collectTools } = require(${JSON.stringify(path.join(__dirname, '..', '..', 'src', 'cli', 'agent-mcp.js'))});
    const tools = collectTools().filter((t) => t.name.startsWith('openwiki_'));
    const s = tools.find((t) => t.name === 'openwiki_search');
    s.execute('1', { query: 'checkout' }).then((r) => { console.log(JSON.stringify({ names: tools.map((t) => t.name), required: s.parameters.required, text: r.content[0].text })); process.exit(0); });
  `], { env: { ...process.env, CODEATLAS_ROOT: repo, CODEATLAS_MODE: mode, CODEATLAS_OUT: path.join(repo, '.out'), CODEATLAS_OPENWIKI_MCP: JSON.stringify({ command: process.execPath, args: [fake] }), CODEATLAS_OPENWIKI_TOOLS: list }, encoding: 'utf8' });
  const plan = JSON.parse(run('plan').trim().split('\n').pop()!);
  assert.deepEqual(plan.names, ['openwiki_search'], 'read-only tools only outside auto mode');
  assert.deepEqual(plan.required, ['query'], 'root is filled in by Code Atlas');
  const echoed = JSON.parse(plan.text);
  assert.equal(echoed.tool, 'openwiki_search');
  assert.equal(fs.realpathSync.native(echoed.args.root), fs.realpathSync.native(repo)); // .native expands Windows short names (RUNNER~1)
  const auto = JSON.parse(run('auto').trim().split('\n').pop()!);
  assert.deepEqual(auto.names.sort(), ['openwiki_begin', 'openwiki_search']);
});
