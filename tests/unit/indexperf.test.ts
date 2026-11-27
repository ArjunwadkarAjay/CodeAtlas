/* Indexing at scale: parallel parsing gives the same index as one thread; phase timings are recorded. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { indexProject } from '../../src/main/indexer/project.js';
import { resolveImport } from '../../src/main/indexer/build.js';
import { lastRun } from '../../src/main/indexer/parse-pool.js';

/** A small repository of TypeScript and Python files that import each other. */
function repo(n: number): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-perf-'));
  for (let i = 0; i < n; i++) {
    const d = path.join(dir, 'src', `m${i % 5}`);
    fs.mkdirSync(d, { recursive: true });
    fs.writeFileSync(path.join(d, `f${i}.ts`), `import { f${(i + 1) % n} } from '../m${((i + 1) % n) % 5}/f${(i + 1) % n}';\n/** F ${i}. */\nexport function f${i}(x: number): number { return f${(i + 1) % n}(x) + 1; }\nexport class C${i} { total(): number { return f${i}(1); } }\n`);
  }
  fs.mkdirSync(path.join(dir, 'py', 'pkg'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'py', 'pkg', 'a.py'), 'from py.pkg.b import helper\n\ndef run():\n    return helper()\n');
  fs.writeFileSync(path.join(dir, 'py', 'pkg', 'b.py'), 'def helper():\n    return 1\n');
  return dir;
}

/** The index without volatile parts (times, dates), for comparison. */
const shape = (i: Awaited<ReturnType<typeof indexProject>>) => JSON.stringify({ nodes: i.nodes.map((n) => [n.id, n.kind, n.line]).sort(), edges: i.edges.map((e) => [e.from, e.to, e.relation, e.confidence]).sort() });

test('parsing on worker threads gives the same index as one thread; timings per phase are recorded', async () => {
  const dir = repo(60);
  process.env.CODEATLAS_CACHE_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-perf-cache-'));
  process.env.CODEATLAS_PARSE_THREADS = '0';
  const one = await indexProject(dir, { noScan: true, incremental: false });
  process.env.CODEATLAS_PARSE_THREADS = '2';
  process.env.CODEATLAS_POOL_MIN = '1';
  const pool = await indexProject(dir, { noScan: true, incremental: false });
  assert.equal(lastRun.mode, 'pool', `workers ran (${lastRun.error || ''})`);
  delete process.env.CODEATLAS_PARSE_THREADS; delete process.env.CODEATLAS_POOL_MIN;
  assert.ok(one.nodes.length > 100 && one.edges.length > 50);
  assert.equal(shape(pool), shape(one));
  for (const phase of ['tree', 'parse', 'resolve', 'build', 'design']) assert.equal(typeof pool.meta.timings![phase], 'number', phase);
});

test('non-relative imports resolve through the suffix index (Python dotted, aliases, Go folders)', () => {
  const files = new Set(['py/pkg/b.py', 'web/lib/money.ts', 'other/lib/money.ts', 'svc/pay/pay.go']);
  const byDir = new Map([['py/pkg', ['py/pkg/b.py']], ['web/lib', ['web/lib/money.ts']], ['other/lib', ['other/lib/money.ts']], ['svc/pay', ['svc/pay/pay.go']]]);
  assert.equal(resolveImport('py.pkg.b', 'py/pkg/a.py', files, byDir), 'py/pkg/b.py');
  assert.equal(resolveImport('@/lib/money', 'web/app.ts', files, byDir), 'web/lib/money.ts', 'the closer of two matches');
  assert.equal(resolveImport('example.com/x/svc/pay', 'main.go', files, byDir), 'svc/pay/pay.go');
  assert.equal(resolveImport('nothing/here', 'a.ts', files, byDir), null);
});

test('vendored and generated code is listed but not indexed (index-ignore defaults + design.yml ignore)', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-skip-'));
  /** Write a file of the test repository. */
  const put = (rel: string, body: string) => { fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); fs.writeFileSync(path.join(dir, rel), body); };
  put('src/app.ts', 'export function app(): number { return 1; }\n');
  put('node_modules/lib/index.ts', 'export function lib(): number { return 2; }\n');
  put('src/bundle.min.js', 'function m(){return 3}\n');
  put('legacy/old.ts', 'export function old(): number { return 4; }\n');
  put('codeatlas/design.yml', 'ignore:\n  - "legacy/**"\n');
  process.env.CODEATLAS_CACHE_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-skip-cache-'));
  const idx = await indexProject(dir, { noScan: true, incremental: false });
  const ids = new Set(idx.nodes.map((n) => n.id));
  assert.ok([...ids].some((id) => id.endsWith('src/app.ts::app')), 'source is indexed');
  assert.ok(ids.has('node_modules'), 'the vendored folder is listed');
  assert.ok(![...ids].some((id) => id.startsWith('node_modules/lib')), 'but not expanded');
  assert.ok(ids.has('src/bundle.min.js') && ![...ids].some((id) => id.startsWith('src/bundle.min.js::')), 'minified: listed, not parsed');
  assert.ok(![...ids].some((id) => id.endsWith('::old')), 'design.yml ignore is not parsed');
  const all = await indexProject(dir, { noScan: true, incremental: false, indexIgnore: [] });
  assert.ok([...all.nodes].some((n) => n.id.startsWith('node_modules/lib')), 'clearing the setting indexes everything');
});
