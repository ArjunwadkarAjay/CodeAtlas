import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { analyzeDesign, designFindings, globToRegExp, paramCount, stronglyConnected, suggestConfig, DEFAULT_CONFIG } from '../../src/shared/design.js';
import { loadDesignConfig, parseDesignConfig, writeDesignConfig, defaultDesignYaml, readDesignFile } from '../../src/main/design.js';
import type { CodeAtlasIndex, IndexEdge, IndexNode } from '../../src/shared/types.js';

const N = (id: string, kind: string, parent: string | null, extra: Partial<IndexNode> = {}): IndexNode => ({ id, kind, name: id.split(/::|\//).pop()!.split('.').pop()!, parent, path: id.split('::')[0], line: 1, endLine: 5, ...extra });
const E = (from: string, to: string, relation = 'imports', confidence: IndexEdge['confidence'] = 'typed'): IndexEdge => ({ from, to, relation, confidence, count: 1 });

function fixture(): CodeAtlasIndex {
  const nodes: IndexNode[] = [
    N('ui', 'dir', null), N('domain', 'dir', null), N('infra', 'dir', null),
    N('ui/view.ts', 'file', 'ui'), N('ui/view.ts::render', 'function', 'ui/view.ts', { signature: 'function render(a, b, c, d, e, f, g)', endLine: 120 }),
    N('domain/model.ts', 'file', 'domain'), N('domain/model.ts::Price', 'class', 'domain/model.ts'),
    N('domain/strategy.ts', 'file', 'domain'),
    N('domain/strategy.ts::Pricing', 'interface', 'domain/strategy.ts'), N('domain/strategy.ts::Pricing.price', 'method', 'domain/strategy.ts::Pricing'),
    N('domain/strategy.ts::Flat', 'class', 'domain/strategy.ts'), N('domain/strategy.ts::Tiered', 'class', 'domain/strategy.ts'),
    N('domain/strategy.ts::Checkout', 'class', 'domain/strategy.ts'),
    N('infra/db.ts', 'file', 'infra'), N('infra/db.ts::UserRepository', 'class', 'infra/db.ts'),
    N('infra/db.ts::UserRepository.findById', 'method', 'infra/db.ts::UserRepository'), N('infra/db.ts::UserRepository.save', 'method', 'infra/db.ts::UserRepository'),
    N('infra/db.ts::Config', 'class', 'infra/db.ts'), N('infra/db.ts::Config.getInstance', 'method', 'infra/db.ts::Config'),
    N('infra/db.ts::Bus', 'class', 'infra/db.ts'), N('infra/db.ts::Bus.subscribe', 'method', 'infra/db.ts::Bus'), N('infra/db.ts::Bus.emit', 'method', 'infra/db.ts::Bus'),
    N('infra/db.ts::QueryBuilder', 'class', 'infra/db.ts'), N('infra/db.ts::QueryBuilder.build', 'method', 'infra/db.ts::QueryBuilder'),
    N('infra/db.ts::makeShape', 'function', 'infra/db.ts'),
    N('infra/db.ts::Circle', 'class', 'infra/db.ts'), N('infra/db.ts::Square', 'class', 'infra/db.ts'),
    N('infra/a.ts', 'file', 'infra'), N('infra/a.ts::a', 'function', 'infra/a.ts'), N('infra/b.ts', 'file', 'infra'), N('infra/b.ts::b', 'function', 'infra/b.ts'),
  ];
  const edges: IndexEdge[] = [
    E('ui/view.ts', 'domain/model.ts'), E('domain/model.ts', 'infra/db.ts'),
    E('infra/db.ts', 'ui/view.ts'), // infra → ui: violates the layer order
    E('domain/strategy.ts::Flat', 'domain/strategy.ts::Pricing', 'implements'), E('domain/strategy.ts::Tiered', 'domain/strategy.ts::Pricing', 'implements'),
    E('domain/strategy.ts::Checkout', 'domain/strategy.ts::Pricing', 'uses_type'),
    E('infra/db.ts::makeShape', 'infra/db.ts::Circle', 'instantiates'), E('infra/db.ts::makeShape', 'infra/db.ts::Square', 'instantiates'),
    E('infra/a.ts::a', 'infra/b.ts::b', 'calls'), E('infra/b.ts::b', 'infra/a.ts::a', 'calls'), E('infra/a.ts', 'infra/b.ts'), E('infra/b.ts', 'infra/a.ts'),
    // a name-only match between unrelated files is ignored
    E('ui/view.ts::render', 'infra/a.ts::a', 'reads', 'unique'),
  ];
  return { format: 'codeatlas.index/v1', meta: {}, nodes, edges } as unknown as CodeAtlasIndex;
}

test('helpers: globs, parameter counts, strongly connected components', () => {
  assert.ok(globToRegExp('src/ui/**').test('src/ui/a/b.ts'));
  assert.ok(!globToRegExp('src/*.ts').test('src/a/b.ts'));
  assert.equal(paramCount('function f(a: number, b: Map<string, number>, c = [1, 2])'), 3);
  assert.equal(paramCount('def m(self, a, b):'), 2);
  assert.equal(paramCount('func (s *Server) Handle(w http.ResponseWriter, r *http.Request)'), 2);
  const out = new Map([['a', new Set(['b'])], ['b', new Set(['a', 'c'])], ['c', new Set<string>()]]);
  assert.deepEqual(stronglyConnected(['a', 'b', 'c'], out), [['a', 'b']]);
});

test('cycles, layer violations, metrics and hotspots', () => {
  const ix = fixture();
  const r = analyzeDesign(ix, { ...DEFAULT_CONFIG, layers: [{ name: 'ui', paths: ['ui/**'] }, { name: 'domain', paths: ['domain/**'] }, { name: 'infra', paths: ['infra/**'] }] });
  const files = r.cycles.filter((c) => c.level === 'file').map((c) => c.nodes.join(','));
  assert.ok(files.includes('infra/a.ts,infra/b.ts'), files.join(' | '));
  assert.ok(files.some((c) => c.includes('ui/view.ts') && c.includes('infra/db.ts')), 'ui → domain → infra → ui');
  assert.deepEqual(r.violations.map((v) => `${v.fromLayer}->${v.toLayer}`), ['infra->ui']);
  const ui = r.units.find((u) => u.id === 'ui')!;
  assert.equal(ui.ce, 1); assert.equal(ui.ca, 1);
  assert.equal(r.layerOf['ui/view.ts'], 'ui');
  assert.ok(r.hotspots.some((h) => h.id === 'ui/view.ts::render' && h.metric === 'params' && h.value === 7));
  assert.ok(r.hotspots.some((h) => h.id === 'ui/view.ts::render' && h.metric === 'lines'));
  assert.ok(r.score < 100 && /[A-E]/.test(r.grade));
  const f = designFindings(r, ix);
  assert.ok(f.some((x) => x.rule === 'design-layer' && x.severity === 'error'));
  assert.ok(f.some((x) => x.rule === 'design-cycle' && x.node === 'infra/a.ts'));
  assert.ok(f.every((x) => x.category === 'design'));
});

test('design patterns from structure', () => {
  const r = analyzeDesign(fixture());
  const got = (p: string) => r.patterns.filter((x) => x.pattern === p).map((x) => x.id);
  assert.deepEqual(got('Strategy'), ['domain/strategy.ts::Pricing']);
  const s = r.patterns.find((x) => x.pattern === 'Strategy')!;
  assert.deepEqual(s.participants.map((p) => p.role).sort(), ['concrete strategy', 'concrete strategy', 'context', 'strategy']);
  assert.ok(got('Repository').includes('infra/db.ts::UserRepository'));
  assert.ok(got('Singleton').includes('infra/db.ts::Config'));
  assert.ok(got('Observer').includes('infra/db.ts::Bus'));
  assert.ok(got('Builder').includes('infra/db.ts::QueryBuilder'));
  assert.ok(got('Factory').includes('infra/db.ts::makeShape'));
  assert.ok(!got('Singleton').includes('infra/db.ts::UserRepository'));
});

test('codeatlas/design.yml is read and validated; a starting config is suggested', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'ca-design-'));
  assert.deepEqual(loadDesignConfig(d).layers, []);
  fs.mkdirSync(path.join(d, 'codeatlas'));
  fs.writeFileSync(path.join(d, 'codeatlas', 'design.yml'), 'layers:\n  - name: ui\n    paths: [ui/**]\n  - name: core\n    paths: core/**\nallow:\n  - from: ui\n    to: [core, nope]\nthresholds:\n  params: 3\n');
  const c = loadDesignConfig(d);
  assert.deepEqual(c.layers.map((l) => l.name), ['ui', 'core']);
  assert.equal(c.thresholds.params, 3);
  assert.equal(c.thresholds.functionLines, 60);
  assert.ok(c.errors!.some((e) => /unknown layer "nope"/.test(e)));
  const yml = suggestConfig(analyzeDesign(fixture()));
  assert.match(yml, /^layers:/m);
  assert.match(yml, /thresholds:/);
});

test('bundled design smell rules match their examples', async () => {
  const YAML = (await import('yaml')).default;
  const { testRule } = await import('../../src/main/patterns.js');
  const cases: Record<string, [string, string, number]> = {
    'design-empty-catch': ['TypeScript', 'try { a() } catch (e) {}\ntry { b() } catch (e) { /* ok */ }', 1],
    'design-any-type': ['TypeScript', 'let x: any = 1; let y: string;', 1],
    'design-deep-nesting': ['TypeScript', 'function f(){ if(a){ for(;;){ while(b){ if(c){ if(d){} } } } } }', 1],
    'design-mutable-export': ['TypeScript', 'export let count = 0; export const k = 1;', 1],
    'design-nested-ternary': ['TypeScript', 'const a = x ? 1 : y ? 2 : 3; const b = x ? 1 : 2;', 1],
    'design-py-bare-except': ['Python', 'try:\n  a()\nexcept:\n  b()\ntry:\n  a()\nexcept ValueError:\n  b()\n', 1],
    'design-py-swallowed-error': ['Python', 'try:\n  a()\nexcept ValueError:\n  pass\n', 1],
    'design-py-mutable-default': ['Python', 'def f(a, b=[], c: dict = {}, d=None):\n  pass\n', 2],
    'design-py-global': ['Python', 'def f():\n  global x\n  x = 1\n', 1],
    'design-go-ignored-error': ['Go', 'package m\nfunc f() { v, _ := g(); _ = v }\n', 1],
    'design-go-panic': ['Go', 'package m\nfunc f() { panic("x") }\nfunc main() { panic("y") }\n', 1],
    'design-java-empty-catch': ['Java', 'class A { void f(){ try { g(); } catch (Exception e) {} } }', 1],
    'design-java-catch-generic': ['Java', 'class A { void f(){ try { g(); } catch (Exception e) { h(); } catch (IOException e) { h(); } } }', 1],
    'design-loose-equality': ['TypeScript', 'if (a == 1) {}\nif (b != "x") {}\nif (c === 1) {}\nif (d == null) {}\nif (e != undefined) {}\n', 2],
    'design-java-public-field': ['Java', 'class A { public int x; public static int y; private int z; public final int w = 1; }', 1],
  };
  const dir = path.join(__dirname, '..', '..', '..', '..', 'rules', 'design');
  const seen = new Set<string>();
  for (const f of fs.readdirSync(dir)) for (const doc of YAML.parseAllDocuments(fs.readFileSync(path.join(dir, f), 'utf8'))) {
    const r = doc.toJS() as Record<string, unknown>;
    const c = cases[String(r.id)];
    assert.ok(c, `no example for ${r.id}`);
    seen.add(String(r.id));
    assert.equal((r.metadata as { codeatlas: { category: string } }).codeatlas.category, 'design');
    const res = testRule(c[0], c[1], { rule: YAML.stringify({ ...r, language: c[0], languages: undefined }) });
    assert.equal(res.matches.length, c[2], `${r.id}: ${res.matches.map((m) => m.text).join(' | ')}`);
  }
  assert.equal(seen.size, Object.keys(cases).length);
});

test('edges are described in words from both ends\' docs and the code (no AI)', async () => {
  const { createModel } = await import('../../src/shared/model.js');
  const { describeEdge, describeEdgeText, isVerbPhrase, asPurpose, callArgs } = await import('../../src/shared/aggregate.js');
  const doc = (s: string) => ({ text: s, summary: s, description: s, params: [], returns: [], throws: [], tags: [] });
  const ix = { format: 'codeatlas.index/v1', meta: {}, edges: [
    { from: 'p.ts::quote', to: 'p.ts::applyDiscount', relation: 'calls', confidence: 'typed', count: 1, line: 3 },
    { from: 'p.ts::quote', to: 'p.ts::computeTax', relation: 'calls', confidence: 'unique', count: 2, line: 4 },
    { from: 'p.ts::quote', to: 'p.ts::Cart', relation: 'uses_type', confidence: 'typed', count: 1 },
  ], nodes: [
    { id: 'p.ts', kind: 'file', name: 'p.ts', parent: null, path: 'p.ts' },
    { id: 'p.ts::quote', kind: 'function', name: 'quote', parent: 'p.ts', path: 'p.ts', line: 1, doc: doc('Full price breakdown for a cart.') },
    { id: 'p.ts::applyDiscount', kind: 'function', name: 'applyDiscount', parent: 'p.ts', path: 'p.ts', doc: doc('Apply a discount to a subtotal.') },
    { id: 'p.ts::computeTax', kind: 'function', name: 'computeTax', parent: 'p.ts', path: 'p.ts', doc: doc('Tax owed on an amount.') },
    { id: 'p.ts::Cart', kind: 'class', name: 'Cart', parent: 'p.ts', path: 'p.ts', doc: doc('In-memory shopping cart.') },
  ] } as unknown as CodeAtlasIndex;
  const m = createModel(ix);
  const [e1, e2, e3] = ix.edges;
  assert.equal(describeEdgeText(m, e1, '  const after = applyDiscount(sub, discount);'), 'quote calls applyDiscount with (sub, discount) to apply a discount to a subtotal.');
  assert.equal(describeEdgeText(m, e2), 'quote calls computeTax (2 times). computeTax: Tax owed on an amount.');
  assert.equal(describeEdgeText(m, e3), 'quote uses the type Cart. Cart: In-memory shopping cart.');
  const d = describeEdge(m, e1, 'x = applyDiscount(a, b)');
  assert.match(d.context!, /within quote: Full price breakdown/);
  assert.match(d.evidence!, /^p\.ts:3 /);
  assert.match(describeEdge(m, e2).certainty, /only symbol/);
  assert.ok(isVerbPhrase('Formats money') && isVerbPhrase('Apply x') && !isVerbPhrase('Sum of prices') && !isVerbPhrase('In-memory cart'));
  assert.equal(asPurpose('Formats an amount'), 'format an amount');
  assert.equal(callArgs('f(g(1), 2) + 3', 'f'), '(g(1), 2)');
});

test('design.yml: descriptions, reasons, project vs default thresholds, and validation', () => {
  const ok = parseDesignConfig('description: UI on top of the domain.\nlayers:\n  - name: ui\n    description: Screens.\n    paths: [ui/**]\n  - name: domain\n    paths: [domain/**]\nthresholds: { params: 3 }\nreasons: { params: Small functions here. }\n');
  assert.deepEqual(ok.errors, []);
  assert.equal(ok.description, 'UI on top of the domain.');
  assert.equal(ok.layers[0].description, 'Screens.');
  assert.deepEqual(ok.projectThresholds, ['params']);
  assert.equal(ok.thresholds.params, 3);
  assert.equal(ok.thresholds.functionLines, DEFAULT_CONFIG.thresholds.functionLines);
  assert.equal(ok.reasons!.params, 'Small functions here.');
  const r = analyzeDesign(fixture(), ok);
  assert.equal(r.config.description, 'UI on top of the domain.');
  assert.equal(r.config.layerDefs![0].description, 'Screens.');
  const bad = parseDesignConfig('layer: []\nthresholds: { params: -1, nope: 3 }\nallow: [{ from: ui, to: [x] }]\n');
  assert.ok(bad.errors!.some((e) => /unknown key "layer"/.test(e)));
  assert.ok(bad.errors!.some((e) => /params must be a positive number/.test(e)));
  assert.ok(bad.errors!.some((e) => /unknown "nope"/.test(e)));
  assert.ok(bad.errors!.some((e) => /unknown layer "ui"/.test(e)));
  assert.ok(parseDesignConfig('a: [').errors!.length);
  // The written-out defaults are valid and equal the built-in defaults.
  const def = parseDesignConfig(defaultDesignYaml());
  assert.deepEqual(def.errors, []);
  assert.deepEqual(def.thresholds, DEFAULT_CONFIG.thresholds);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-design-'));
  assert.throws(() => writeDesignConfig(dir, 'thresholds: { params: 0 }\n'), /not valid/);
  assert.equal(readDesignFile(dir), null);
  assert.equal(writeDesignConfig(dir, 'thresholds: { params: 4 }\n'), 'codeatlas/design.yml');
  assert.equal(writeDesignConfig(dir, 'thresholds: { params: 6 }\n'), 'codeatlas/design.yml', 'an existing file can be replaced');
  assert.equal(loadDesignConfig(dir).thresholds.params, 6);
});
