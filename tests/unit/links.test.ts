import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizePath, findRoutes, findClientCalls, findConsumes, findProduces, linkProjects, readManifest } from '../../src/main/indexer/links.js';
import type { CodeAtlasIndex } from '../../src/shared/types.js';

test('normalizePath unifies templates', () => {
  assert.equal(normalizePath('http://svc:8000/orders/${id}?x=1'), '/orders/{}');
  assert.equal(normalizePath('${BASE}/orders/:id'), '/orders/{}');
  assert.equal(normalizePath('orders/<int:pk>/'), '/orders/{}');
  assert.equal(normalizePath('POST /rates'), '/rates');
  assert.equal(normalizePath('/'), null);
  assert.equal(normalizePath('{}'), null);
});

test('route and client detection across frameworks', () => {
  assert.deepEqual(findRoutes("app.get('/users/:id', auth, getUser)", 'other').map((r) => [r.method, r.path, r.handler]), [['GET', '/users/{}', 'getUser']]);
  assert.deepEqual(findRoutes('@router.post("/orders")', 'python').map((r) => [r.method, r.path]), [['POST', '/orders']]);
  assert.deepEqual(findRoutes('mux.HandleFunc("/rates", RatesHandler)', 'other').map((r) => r.handler), ['RatesHandler']);
  assert.deepEqual(findRoutes('@GetMapping("/items/{id}")', 'other').map((r) => [r.method, r.path]), [['GET', '/items/{}']]);
  assert.deepEqual(findRoutes('[HttpDelete("api/items/{id}")]', 'other').map((r) => [r.method, r.path]), [['DELETE', '/api/items/{}']]);
  assert.deepEqual(findClientCalls('await fetch(`${API}/users/${id}`, { method: "PUT" })').map((c) => [c.method, c.path]), [['PUT', '/users/{}']]);
  assert.deepEqual(findClientCalls('requests.post(f"{BASE}/orders", json=o)').map((c) => [c.method, c.path]), [['POST', '/orders']]);
  assert.deepEqual(findClientCalls('resp, err := http.Get("http://inv/stock/" + sku)').map((c) => c.path), ['/stock']);
});

test('topic detection with handlers and stop-words', () => {
  assert.deepEqual(findProduces('bus.publish("orders.created", o)'), ['orders.created']);
  assert.deepEqual(findConsumes('Subscribe("orders.created", OnCreated)'), [{ topic: 'orders.created', handler: 'OnCreated' }]);
  assert.deepEqual(findConsumes("button.on('click', go)"), []);
});

test('manifest parsing', () => {
  assert.deepEqual(readManifest('package.json', '{"name":"@shop/web","dependencies":{"@shop/common":"1"}}').depKeys, ['@shop/common']);
  assert.equal(readManifest('go.mod', 'module example.com/rates\n\nrequire example.com/common v1.2.0\n').deps[0], 'example.com/common');
});

test('linkProjects links unique matches only', () => {
  const files: Record<string, string> = {
    'a/client.ts': 'export async function load() { return fetch(`${B}/items/${id}`); }\nexport async function ping() { return fetch("/health"); }\n',
    'b/server.py': '@app.get("/items/{id}")\ndef get_item(id):\n    pass\n\n@app.get("/health")\ndef health():\n    pass\n',
    'c/server.go': 'func Routes() {\n\thttp.HandleFunc("/health", Health)\n}\nfunc Health() {}\n',
    'a/package.json': '{"name":"a","dependencies":{"b-lib":"1"}}',
    'b/pyproject.toml': '[project]\nname = "b-lib"\n',
  };
  const idx: CodeAtlasIndex = {
    format: 'codeatlas.index/v1', meta: {},
    nodes: [
      { id: 'a', kind: 'package', name: 'a', parent: null, path: 'a' },
      { id: 'b', kind: 'package', name: 'b', parent: null, path: 'b' },
      { id: 'c', kind: 'package', name: 'c', parent: null, path: 'c' },
      { id: 'a/client.ts', kind: 'file', name: 'client.ts', parent: 'a', path: 'a/client.ts' },
      { id: 'a/client.ts::load', kind: 'function', name: 'load', parent: 'a/client.ts', path: 'a/client.ts', line: 1, endLine: 1 },
      { id: 'a/client.ts::ping', kind: 'function', name: 'ping', parent: 'a/client.ts', path: 'a/client.ts', line: 2, endLine: 2 },
      { id: 'b/server.py', kind: 'file', name: 'server.py', parent: 'b', path: 'b/server.py' },
      { id: 'b/server.py::get_item', kind: 'function', name: 'get_item', parent: 'b/server.py', path: 'b/server.py', line: 2, endLine: 3 },
      { id: 'b/server.py::health', kind: 'function', name: 'health', parent: 'b/server.py', path: 'b/server.py', line: 6, endLine: 7 },
      { id: 'c/server.go', kind: 'file', name: 'server.go', parent: 'c', path: 'c/server.go' },
      { id: 'c/server.go::Routes', kind: 'function', name: 'Routes', parent: 'c/server.go', path: 'c/server.go', line: 1, endLine: 3 },
      { id: 'c/server.go::Health', kind: 'function', name: 'Health', parent: 'c/server.go', path: 'c/server.go', line: 4, endLine: 4 },
    ],
    edges: [],
  };
  const stats = linkProjects(idx, (p) => files[p] ?? null);
  const http = idx.edges.filter((e) => e.relation === 'http_calls');
  assert.deepEqual(http.map((e) => [e.from, e.to]), [['a/client.ts::load', 'b/server.py::get_item']]);
  assert.equal(stats.httpAmbiguous, 1, '/health is served by two services → not linked');
  assert.deepEqual(idx.nodes.find((n) => n.id === 'a/client.ts::ping')!.ambiguousLinks![0].candidates.sort(), ['b/server.py::health', 'c/server.go::Health']);
  assert.ok(idx.edges.some((e) => e.relation === 'depends_on' && e.from === 'a' && e.to === 'b'));
});
