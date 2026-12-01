import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildIndex, classifyReference, normalizeKind, type RawIndex } from '../../src/main/indexer/build.js';

const SRC: Record<string, string> = {
  'src/shapes.ts': [
    'import { log } from "./util";',          // 1
    '/** A shape. */',                          // 2
    'export class Shape {',                     // 3
    '  /** Area of the shape. */',              // 4
    '  area(): number { return 0; }',           // 5
    '}',                                        // 6
    '/** A circle. */',                         // 7
    'export class Circle extends Shape {',      // 8
    '  area(): number { log("x"); return 1; }', // 9
    '}',                                        // 10
  ].join('\n'),
  'src/util.ts': '/** Log a line. */\nexport function log(s: string) {}\n',
  'src/shapes.test.ts': 'import { Circle } from "./shapes";\ntest("area", () => new Circle().area());\n',
};

const raw: RawIndex = {
  files: [{ id: 1, path: 'src/shapes.ts' }, { id: 2, path: 'src/util.ts' }, { id: 3, path: 'src/shapes.test.ts' }],
  symbols: [
    { id: 10, file_id: 1, name: './util', kind: 'import', line: 1, end_line: 1, signature: 'import { log } from "./util";' },
    { id: 11, file_id: 1, name: 'Shape', kind: 'class', line: 3, end_line: 6, signature: 'export class Shape {' },
    { id: 12, file_id: 1, name: 'area', kind: 'function', line: 5, end_line: 5, signature: 'area(): number { return 0; }' },
    { id: 13, file_id: 1, name: 'Circle', kind: 'class', line: 8, end_line: 10, signature: 'export class Circle extends Shape {' },
    { id: 14, file_id: 1, name: 'area', kind: 'function', line: 9, end_line: 9, signature: 'area(): number { log("x"); return 1; }' },
    { id: 20, file_id: 2, name: 'log', kind: 'function', line: 2, end_line: 2, signature: 'export function log(s: string) {}' },
    { id: 30, file_id: 3, name: './shapes', kind: 'import', line: 1, end_line: 1, signature: 'import { Circle } from "./shapes";' },
  ],
  edges: [
    { source_id: 14, target_id: 20, confidence: 2, ref_count: 1, line: 9 },
  ],
  inheritance: [{ child_id: 13, parent_name: 'Shape', kind: 'extends' }],
};

test('buildIndex: tree, kinds, docs, relations', () => {
  const idx = buildIndex(raw, (p) => SRC[p] ?? null);
  const byId = new Map(idx.nodes.map((n) => [n.id, n]));
  assert.equal(byId.get('src')!.kind, 'dir');
  assert.equal(byId.get('src/shapes.ts::Circle.area')!.kind, 'method');
  assert.equal(byId.get('src/shapes.ts::Circle.area')!.parent, 'src/shapes.ts::Circle');
  assert.equal(byId.get('src/shapes.ts::Shape')!.doc!.summary, 'A shape.');
  assert.equal(byId.get('src/shapes.ts::Shape.area')!.doc!.summary, 'Area of the shape.');
  assert.ok(byId.get('src/shapes.test.ts')!.test);
  const rel = (from: string, to: string) => idx.edges.find((e) => e.from === from && e.to === to)?.relation;
  assert.equal(rel('src/shapes.ts::Circle.area', 'src/util.ts::log'), 'calls');
  assert.equal(rel('src/shapes.ts::Circle', 'src/shapes.ts::Shape'), 'extends');
  assert.equal(rel('src/shapes.ts::Circle.area', 'src/shapes.ts::Shape.area'), 'overrides');
  assert.equal(rel('src/shapes.ts', 'src/util.ts'), 'imports');
  assert.equal(rel('src/shapes.ts', 'src/shapes.test.ts'), 'tested_by');
  assert.equal(rel('src/shapes.ts::Circle', 'src/shapes.ts::Circle.area'), 'member');
  assert.equal(idx.meta.counts!.documented, 4);
});

test('classifyReference covers the relation catalogue', () => {
  assert.equal(classifyReference('  return quote(cart)', 'quote', 'function'), 'calls');
  assert.equal(classifyReference('<CartSummary cart={c} />', 'CartSummary', 'component'), 'renders');
  assert.equal(classifyReference('const c = new Cart();', 'Cart', 'class'), 'instantiates');
  assert.equal(classifyReference('level = StockLevel(sku)', 'StockLevel', 'class'), 'instantiates');
  assert.equal(classifyReference('p := Parcel{WeightGrams: 1}', 'Parcel', 'struct'), 'instantiates');
  assert.equal(classifyReference('class A extends Base {', 'Base', 'class'), 'extends');
  assert.equal(classifyReference('class A implements Repo {', 'Repo', 'interface'), 'implements');
  assert.equal(classifyReference('class Err(Exception):', 'Exception', 'class'), 'extends');
  assert.equal(classifyReference('raise OutOfStock(sku)', 'OutOfStock', 'class'), 'throws');
  assert.equal(classifyReference('function f(c: Cart): Cart {', 'Cart', 'class'), 'uses_type');
  assert.equal(classifyReference('total += TAX_RATE', 'TAX_RATE', 'constant'), 'reads');
  assert.equal(classifyReference('this.count = 0', 'count', 'field'), 'writes');
  assert.equal(classifyReference('@Cached', 'Cached', 'function'), 'decorated_by');
  assert.equal(classifyReference('constructor(@Inject() repo: Repo) {}', 'Repo', 'class'), 'injects');
});

test('normalizeKind: constructors, components, hooks, tests, enum members', () => {
  assert.equal(normalizeKind('function', 'def __init__(self):', 'class', '__init__', 'a.py'), 'constructor');
  assert.equal(normalizeKind('class', 'export function Page() {', null, 'Page', 'page.tsx'), 'component');
  assert.equal(normalizeKind('function', 'export function useCart() {', null, 'useCart', 'hooks.ts'), 'hook');
  assert.equal(normalizeKind('function', 'def test_x():', null, 'test_x', 'tests/test_a.py'), 'test');
  assert.equal(normalizeKind('constant', 'RED,', 'enum', 'RED', 'c.ts'), 'enum_member');
  assert.equal(normalizeKind('class', 'type Parcel struct {', null, 'Parcel', 'r.go'), 'struct');
  assert.equal(normalizeKind('property', 'get total() {', 'class', 'total', 'c.ts'), 'accessor');
});
