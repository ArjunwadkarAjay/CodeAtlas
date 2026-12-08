import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { aiEnv, redact, readRegistry, scopeFor, wikiPages, pagesFor, resourcePath, findWorkspace, MISSING } from '../../src/main/openwiki.js';
import { Secrets, type Cipher } from '../../src/main/secrets.js';
import { createSession, shQuote } from '../../src/main/terminal.js';
import * as store from '../../src/main/store.js';

const tmp = (p: string) => fs.mkdtempSync(path.join(os.tmpdir(), p));

function registryFixture(): { dir: string; a: string; b: string; c: string } {
  const dir = tmp('ow-home-');
  const base = tmp('ow-repos-');
  const [a, b, c] = ['api', 'web', 'infra'].map((n) => { const d = path.join(base, n); fs.mkdirSync(d); return d; });
  fs.writeFileSync(path.join(dir, 'wiki-workspaces.json'), JSON.stringify({
    version: 1,
    wikis: [{ id: 'w-api', name: 'api', root: a }, { id: 'w-web', name: 'web', root: b }, { id: 'w-infra', name: 'infra', root: c }],
    workspaces: [
      { id: 'ws-pay', name: 'Payments', wikis: ['w-api', 'w-web'] },
      { id: 'ws-ops', name: 'Ops', wikis: ['w-api', 'w-infra', 'w-gone'] },
    ],
    active: [],
  }));
  return { dir, a, b, c };
}

test('OpenWiki registry: workspaces, members, missing wikis', () => {
  const { dir, a, b } = registryFixture();
  const reg = readRegistry(dir);
  assert.equal(reg.workspaces.length, 2);
  const pay = findWorkspace(reg, 'payments')!;
  assert.deepEqual(pay.wikis.map((w) => w.root), [a, b]);
  assert.deepEqual(findWorkspace(reg, 'ws-ops')!.missing, ['w-gone']);
  assert.deepEqual(readRegistry(tmp('ow-empty-')).workspaces, [], 'no registry reads as empty');
  fs.writeFileSync(path.join(dir, 'wiki-workspaces.json'), '{"version": 7}');
  assert.deepEqual(readRegistry(dir).workspaces, [], 'unknown versions are ignored');
});

test('OpenWiki scope rules: self, single workspace, active, workspace_required', () => {
  const { dir, a, b, c } = registryFixture();
  const reg = readRegistry(dir);
  const outside = tmp('ow-out-');
  assert.deepEqual(scopeFor(reg, outside, outside), { type: 'self', repo: outside });
  const web = scopeFor(reg, path.join(b, 'src'), b);
  assert.equal(web.type === 'workspace' && web.workspace.name, 'Payments');
  const api = scopeFor(reg, a, a);
  assert.equal(api.type, 'error');
  assert.equal(scopeFor({ ...reg, active: [{ wiki: 'w-api', workspace: 'ws-ops' }] }, a, a).type === 'workspace', true);
  const ops = scopeFor(reg, c, c);
  assert.equal(ops.type === 'workspace' && ops.workspace.name, 'Ops');
  assert.throws(() => scopeFor(reg, a, a, 'nope'), /No OpenWiki workspace/);
});

test('wiki pages map to the source files they cite', () => {
  const root = tmp('ow-pages-');
  fs.mkdirSync(path.join(root, 'openwiki', 'services'), { recursive: true });
  fs.writeFileSync(path.join(root, 'openwiki', 'architecture.md'),
    '---\ntitle: Architecture\nsources:\n  - id: s1\n    resource: repo://web/lib/pricing.ts\n  - id: s2\n    resource: "repo://services/shipping/rates%20v2.go#L3-L9"\n---\n# Architecture\n');
  fs.writeFileSync(path.join(root, 'openwiki', 'services', 'web.md'), '---\nsources: [{resource: "repo://web/app/page.tsx"}]\n---\n\n# Web app\n');
  fs.writeFileSync(path.join(root, 'openwiki', '.page-manifest.json'), '{}');
  const pages = wikiPages(root);
  assert.deepEqual(pages.map((p) => p.page), ['openwiki/architecture.md', 'openwiki/services/web.md']);
  assert.equal(pages[1].title, 'Web app');
  assert.deepEqual(pagesFor(pages, 'web/lib/pricing.ts').map((p) => p.title), ['Architecture']);
  assert.deepEqual(pagesFor(pages, 'web').map((p) => p.title).sort(), ['Architecture', 'Web app'], 'folders match pages citing files below them');
  assert.deepEqual(pagesFor(pages, 'services/shipping/rates v2.go').map((p) => p.title), ['Architecture']);
  assert.equal(resourcePath('https://x'), null);
});

test('AI env: provider, model, base URL and token only in the child env', () => {
  const env = aiEnv({ provider: 'openai-compatible', model: 'llama3.2', baseUrl: 'http://localhost:11434/v1' }, 'sk-secret-123456');
  assert.equal(env.OPENWIKI_PROVIDER, 'openai-compatible');
  assert.equal(env.OPENWIKI_MODEL_ID, 'llama3.2');
  assert.equal(env.OPENAI_COMPATIBLE_BASE_URL, 'http://localhost:11434/v1');
  assert.equal(env.OPENAI_COMPATIBLE_API_KEY, 'sk-secret-123456');
  assert.equal(env.OPENWIKI_TELEMETRY_DISABLED, '1');
  const anth = aiEnv({ provider: 'anthropic' }, 'tok-abcdef');
  assert.equal(anth.ANTHROPIC_API_KEY, 'tok-abcdef');
  assert.equal(anth.OPENWIKI_MODEL_ID, undefined);
  assert.deepEqual(Object.keys(aiEnv({ provider: '' }, 'x')).sort(), ['DO_NOT_TRACK', 'OPENWIKI_TELEMETRY_DISABLED'], 'no provider: OpenWiki keeps its own config');
  assert.equal(redact('key=sk-secret-123456 ok', ['sk-secret-123456']), 'key=••• ok');
});

test('secrets are stored encrypted and refused without secure storage', () => {
  const dir = tmp('ow-secrets-');
  const cipher: Cipher = {
    isEncryptionAvailable: () => true,
    encryptString: (s) => Buffer.from(s.split('').reverse().join('') + '#enc'),
    decryptString: (b) => b.toString().replace(/#enc$/, '').split('').reverse().join(''),
  };
  const s = new Secrets(dir, cipher);
  s.set('aiToken', 'sk-live-abcdef');
  assert.ok(s.has('aiToken'));
  assert.equal(s.get('aiToken'), 'sk-live-abcdef');
  const raw = fs.readFileSync(path.join(dir, 'secrets.json'), 'utf8');
  assert.ok(!raw.includes('sk-live-abcdef'), 'not stored in plain text');
  if (process.platform !== 'win32') assert.equal(fs.statSync(path.join(dir, 'secrets.json')).mode & 0o777, 0o600);
  s.set('aiToken', '');
  assert.equal(s.has('aiToken'), false);
  const plain = new Secrets(tmp('ow-secrets2-'), { ...cipher, isEncryptionAvailable: () => false });
  assert.throws(() => plain.set('aiToken', 'x'), /Secure storage is not available/);
});

test('terminal command sessions get the env, never the token in argv', { skip: process.platform === 'win32' }, async () => {
  const token = 'sk-from-settings-987654';
  let out = '';
  const code = await new Promise<number | null>((resolve) => {
    const t = createSession({
      cwd: os.tmpdir(), command: { file: process.execPath, args: ['-e', 'console.log("KEY=" + process.env.OPENAI_API_KEY); console.log("ARGV=" + process.argv.slice(1).join(" "))'] },
      env: { OPENAI_API_KEY: token },
      onData: (d) => { out += d; }, onExit: resolve,
    });
    assert.ok(t.id > 0);
  });
  assert.equal(code, 0);
  assert.match(out, new RegExp(`KEY=${token}`));
  assert.ok(!/ARGV=.*sk-from-settings/.test(out), 'token not in argv');
  assert.equal(shQuote("it's"), `'it'\\''s'`);
});

test('the index store writes nothing into the repository', async () => {
  const repo = tmp('ow-store-');
  fs.writeFileSync(path.join(repo, 'a.py'), 'def f():\n    return 1\n');
  const cache = tmp('ow-cache-');
  const prev = process.env.CODEATLAS_CACHE_DIR;
  process.env.CODEATLAS_CACHE_DIR = cache;
  try {
    const r1 = await store.sync(repo, { docs: 'off' });
    assert.equal(r1.changed, true);
    assert.deepEqual(fs.readdirSync(repo), ['a.py']);
    assert.ok(fs.existsSync(store.paths(repo).index) && store.paths(repo).index.startsWith(cache));
    const r2 = await store.sync(repo, { docs: 'off' });
    assert.equal(r2.changed, false, 'no-op when unchanged');
    assert.ok(store.loadIndex(repo)!.nodes.some((n) => n.id === 'a.py::f'));
  } finally {
    if (prev === undefined) delete process.env.CODEATLAS_CACHE_DIR; else process.env.CODEATLAS_CACHE_DIR = prev;
  }
});

test('AI cross-repo links: saved per workspace, deduplicated, applied as ai edges', async () => {
  const { dir, a } = registryFixture();
  const home = tmp('ow-cahome-');
  const prev = { c: process.env.OPENWIKI_CONFIG_DIR, h: process.env.CODEATLAS_HOME };
  process.env.OPENWIKI_CONFIG_DIR = dir;
  process.env.CODEATLAS_HOME = home;
  try {
    const ws = await import('../../src/main/workspaces.js');
    const link = { from: 'api/client.ts::get', to: 'web/routes.py::list', relation: 'http_calls', evidence: ['api/client.ts:3', 'web/routes.py:9'], rationale: 'GET /items' };
    assert.equal(ws.saveAiLinks('Payments', [link, link, { ...link, relation: 'bogus' }]).length, 2, 'duplicates dropped, unknown relation → depends_on');
    assert.equal(ws.readAiLinks('ws-pay').length, 2);
    assert.ok(fs.existsSync(path.join(home, 'links', 'ws-pay.json')), 'durable, outside the cache');
    const index = { format: 'codeatlas.index/v1', meta: {}, nodes: [{ id: 'api/client.ts::get', kind: 'function', name: 'get', parent: null }, { id: 'web/routes.py::list', kind: 'function', name: 'list', parent: null }],
      edges: [{ from: 'api/client.ts::get', to: 'web/routes.py::list', relation: 'depends_on', confidence: 'unique', count: 1 }] } as unknown as import('../../src/shared/types.js').CodeAtlasIndex;
    assert.equal(ws.applyAiLinks(index, ws.readAiLinks('Payments')), 1, 'existing rule edge is not duplicated');
    const e = index.edges.find((x) => x.relation === 'http_calls')!;
    assert.equal(e.resolution, 'ai');
    assert.ok(e.crossProject && /GET \/items/.test(e.detail || ''));
    assert.ok(a);
  } finally {
    if (prev.c === undefined) delete process.env.OPENWIKI_CONFIG_DIR; else process.env.OPENWIKI_CONFIG_DIR = prev.c;
    if (prev.h === undefined) delete process.env.CODEATLAS_HOME; else process.env.CODEATLAS_HOME = prev.h;
  }
});

test('without Node 22.22 the wiki says what is missing and how to get it', () => {
  assert.match(MISSING, /Node\.js 22\.22\+[^]*CODEATLAS_NODE[^]*nodejs\.org/);
});
