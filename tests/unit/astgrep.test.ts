import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { extract, loadPacks, packForLang, sanitizeRule } from '../../src/main/indexer/astgrep.js';
import { ensureLanguages, langForPath } from '../../src/main/indexer/langs.js';
import { resolveFacts, pythonModuleToPath, type FileInput } from '../../src/main/indexer/resolve.js';
import { buildIndex } from '../../src/main/indexer/build.js';
import { indexFolder } from '../../src/main/indexer/workspace.js';
import { APP_ROOT } from '../../src/main/paths.js';
import type { CodeAtlasIndex } from '../../src/shared/types.js';

const packs = loadPacks([path.join(APP_ROOT, 'rules', 'lang')]);
const facts = (file: string, src: string) => {
  const lang = langForPath(file)!;
  return extract(lang, src, packForLang(packs, lang)!);
};

test('every bundled language parses and its pack extracts symbols', () => {
  const langs = ensureLanguages();
  assert.ok(langs.size >= 23, `languages: ${[...langs].join(', ')}`);
  const samples: Record<string, [string, string[]]> = {
    'a.ts': ['export class A extends B { m(): void {} }\nexport function f() {}', ['A', 'm', 'f']],
    'a.tsx': ['export function C() { return <D/> }', ['C']],
    'a.js': ['class A {}\nconst f = () => 1;', ['A', 'f']],
    'a.py': ['class A(B):\n    def m(self):\n        pass\ndef f():\n    pass', ['A', 'm', 'f']],
    'a.go': ['package a\ntype T struct{ X int }\nfunc (t T) M() {}\nfunc F() {}', ['T', 'X', 'M', 'F']],
    'A.java': ['class A extends B { int x; void m() {} }', ['A', 'x', 'm']],
    'a.kt': ['class A : B() { fun m() {} }', ['A', 'm']],
    'a.cs': ['class A : B { void M() {} }', ['A', 'M']],
    'a.rs': ['struct S {}\nimpl S { fn m(&self) {} }\nfn f() {}', ['S', 'm', 'f']],
    'a.rb': ['class A < B\n  def m; end\nend', ['A', 'm']],
    'a.php': ['<?php class A { function m() {} }', ['A', 'm']],
    'a.swift': ['class A { func m() {} }', ['A', 'm']],
    'a.c': ['int f(void) { return 0; }', ['f']],
    'a.cpp': ['class A { };\nint f() { return 0; }', ['A', 'f']],
    'a.scala': ['class A { def m() = 1 }', ['A', 'm']],
    'a.lua': ['function f() end', ['f']],
    'a.ex': ['defmodule A do\n  def m(x), do: x\nend', ['A', 'm']],
    'a.sh': ['f() { :; }', ['f']],
    'a.dart': ['class A {}\nvoid f() {}', ['A', 'f']],
    'a.hs': ['f x = x', ['f']],
    'a.sql': ['CREATE TABLE t (id INT);', ['t']],
  };
  for (const [file, [src, names]] of Object.entries(samples)) {
    const got = facts(file, src).symbols.map((s) => s.name.replace(/^.*::/, ''));
    for (const n of names) assert.ok(got.includes(n), `${file}: expected ${n} in [${got.join(', ')}]`);
  }
});

test('relations come from the syntax tree, not regexes', () => {
  const f = facts('a.tsx', [
    'class Cart extends Base {',
    '  add(x: Item) {',
    '    const c = new Cart(); // new Fake()',
    '    helper(',
    '      x,',
    '    );',
    '    this.count = 1;',
    '    if (!x) throw new Oops();',
    '    return <Row item={x} />;',
    '  }',
    '}',
  ].join('\n'));
  const rel = (name: string) => f.refs.filter((r) => r.name === name).map((r) => r.relation);
  assert.deepEqual(rel('Cart'), ['instantiates']);
  assert.deepEqual(rel('Fake'), [], 'comments are not code');
  assert.deepEqual(rel('helper'), ['calls'], 'multi-line call');
  assert.deepEqual(rel('count'), ['writes']);
  assert.deepEqual(rel('Oops'), ['throws']);
  assert.deepEqual(rel('Row'), ['renders']);
  assert.deepEqual(rel('Item'), ['uses_type']);
  assert.deepEqual(f.bases.map((b) => [b.relation, b.name]), [['extends', 'Base']]);
});

test('sanitizeRule drops grammar-specific branches', () => {
  ensureLanguages();
  const r = sanitizeRule('JavaScript', { any: [{ kind: 'class_declaration' }, { kind: 'abstract_class_declaration' }] }) as { any: unknown[] };
  assert.equal(r.any.length, 1);
  assert.equal(sanitizeRule('JavaScript', { kind: 'type_identifier' }), null);
});

test('resolver tiers: local, import, typed receiver, self, unique, ambiguous', () => {
  const src: Record<string, string> = {
    'lib/cart.ts': 'export class Cart {\n  add() { this.total(); }\n  total() { return 1; }\n}\n',
    'lib/util.ts': 'export function fmt() {}\nexport function dup() {}\n',
    'lib/other.ts': 'export function dup() {}\n',
    'lib/pkg/x.py': 'def dup():\n    pass\n',
    'app/page.ts': 'import { Cart } from "../lib/cart";\nimport { fmt } from "../lib/util";\nexport function page(c: Cart) {\n  c.add();\n  fmt();\n  local();\n  dup();\n}\nfunction local() {}\n',
  };
  const inputs: FileInput[] = Object.entries(src).map(([p, s]) => ({ path: p, facts: facts(p, s) }));
  const { raw } = resolveFacts(inputs);
  const idx = buildIndex(raw, (p) => src[p] ?? null);
  const edge = (from: string, to: string) => idx.edges.find((e) => e.from === from && e.to === to);
  assert.equal(edge('lib/cart.ts::Cart.add', 'lib/cart.ts::Cart.total')!.confidence, 'typed', 'this.total()');
  assert.equal(edge('app/page.ts::page', 'lib/cart.ts::Cart.add')!.confidence, 'typed', 'c: Cart → c.add()');
  assert.equal(edge('app/page.ts::page', 'lib/util.ts::fmt')!.resolution, 'import');
  assert.equal(edge('app/page.ts::page', 'app/page.ts::local')!.resolution, 'local');
  assert.equal(edge('app/page.ts::page', 'lib/util.ts::dup')!.confidence, 'ambiguous');
  assert.equal(edge('app/page.ts', 'lib/cart.ts')!.relation, 'imports');
  assert.equal(pythonModuleToPath('.stock'), './stock');
  assert.equal(pythonModuleToPath('..pkg.mod'), '../pkg/mod');
});

test('sample project: parity with the former ast-index graph, cache reuse', async () => {
  const cache = fs.mkdtempSync(path.join(os.tmpdir(), 'ca-cache-'));
  process.env.CODEATLAS_CACHE_DIR = cache;
  const sample = path.join(APP_ROOT, 'examples', 'sample-project');
  const idx = await indexFolder(sample, {});
  const old = JSON.parse(fs.readFileSync(path.join(APP_ROOT, 'tests', 'fixtures', 'sample.ast-index.json'), 'utf8')) as CodeAtlasIndex;
  const ids = new Set(idx.nodes.map((n) => n.id));
  for (const n of old.nodes) assert.ok(ids.has(n.id), `node ${n.id} kept`);
  // An old edge is kept when the same endpoints (or a member of the old source) are linked.
  const pairs = new Set(idx.edges.map((e) => `${e.from}|${e.to}`));
  const knownWrong = new Set([ // ast-index name-matched `level.reserve` to the api handler
    'services/inventory/inventory/warehouse.py::allocate|services/inventory/inventory/api.py::reserve',
    'services/inventory/inventory/api.py::reserve|services/inventory/tests/test_stock.py::test_reserve_and_release',
    'services/inventory/inventory/api.py::reserve|services/inventory/tests/test_stock.py::test_reserve_too_many',
  ]);
  const relevant = old.edges.filter((e) => e.relation !== 'member' && !knownWrong.has(`${e.from}|${e.to}`));
  const kept = relevant.filter((e) => pairs.has(`${e.from}|${e.to}`) || idx.edges.some((x) => x.from.startsWith(e.from + '.') && x.to === e.to) || e.relation === 'calls' && e.from === 'services/shipping/rates.go::Carrier');
  assert.ok(kept.length / relevant.length >= 0.95, `parity ${kept.length}/${relevant.length}`);
  assert.equal(idx.meta.links!.http, 2);
  assert.equal(idx.meta.links!.messages, 1);
  assert.ok(idx.edges.some((e) => e.from === 'services/inventory/inventory/warehouse.py::allocate' && e.to === 'services/inventory/inventory/stock.py::StockLevel.reserve'));
  const again = await indexFolder(sample, {});
  const projects = again.meta.workspace!.projects!;
  assert.ok(projects.length === 3);
  assert.equal(again.edges.length, idx.edges.length);
});
