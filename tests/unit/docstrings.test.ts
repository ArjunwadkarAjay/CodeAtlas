import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extractForSymbol, extractForFile, langOf, parseTags } from '../../src/shared/docstrings.js';

const doc = (src: string, line: number, path: string, endLine?: number) =>
  extractForSymbol(src.split('\n'), { line, endLine }, langOf(path));

test('TypeScript JSDoc with @param / @returns', () => {
  const d = doc(`/**\n * Format cents.\n * @param cents amount\n * @returns text\n */\nexport function f(cents: number) {}`, 6, 'a.ts')!;
  assert.equal(d.summary, 'Format cents.');
  assert.deepEqual(d.params.map((p) => p.name), ['cents']);
  assert.equal(d.returns[0].description, 'text');
});

test('Python docstring with Google sections', () => {
  const src = `def reserve(self, qty):\n    """Reserve units.\n\n    Args:\n        qty: how many.\n\n    Raises:\n        OutOfStock: when short.\n    """\n    pass`;
  const d = doc(src, 1, 'x.py', 10)!;
  assert.equal(d.summary, 'Reserve units.');
  assert.equal(d.params[0].name, 'qty');
  assert.equal(d.throws[0].name, 'OutOfStock');
});

test('Python one-line docstring on a multi-line signature', () => {
  const d = doc(`def f(\n    a,\n    b,\n):\n    'Sum a and b.'\n    return a + b`, 1, 'x.py', 6)!;
  assert.equal(d.summary, 'Sum a and b.');
});

test('Go line comments', () => {
  assert.equal(doc(`// Cheapest returns the lowest rate.\n// It skips errors.\nfunc Cheapest() {}`, 3, 'r.go')!.summary, 'Cheapest returns the lowest rate. It skips errors.');
});

test('Rust /// with #[derive] in between', () => {
  assert.equal(doc(`/// A parcel.\n#[derive(Debug)]\npub struct Parcel {}`, 3, 'lib.rs')!.summary, 'A parcel.');
});

test('Java Javadoc above an annotation', () => {
  const d = doc(`/**\n * Loads users.\n * @throws IOException on failure\n */\n@Override\npublic List<User> load() {}`, 6, 'A.java')!;
  assert.equal(d.summary, 'Loads users.');
  assert.equal(d.throws[0].name, 'IOException');
});

test('C# /// summary with [Attribute]', () => {
  assert.match(doc(`/// <summary>Adds two numbers.</summary>\n[Pure]\npublic int Add(int a, int b) => a + b;`, 3, 'M.cs')!.summary, /Adds two numbers/);
});

test('Ruby # comments', () => {
  assert.equal(doc(`# Greets someone.\ndef greet(name)\nend`, 2, 'g.rb')!.summary, 'Greets someone.');
});

test('Elixir @doc heredoc', () => {
  assert.equal(doc(`  @doc """\n  Adds numbers.\n  """\n  def add(a, b), do: a + b`, 4, 'm.ex')!.summary, 'Adds numbers.');
});

test('Lua -- comments and SQL -- comments', () => {
  assert.equal(doc(`-- Clamp a value.\nlocal function clamp(x) end`, 2, 'u.lua')!.summary, 'Clamp a value.');
  assert.equal(doc(`-- Active users only.\nCREATE VIEW active AS SELECT 1;`, 2, 'v.sql')!.summary, 'Active users only.');
});

test('Perl POD block', () => {
  assert.match(doc(`=head2 add\n\nAdds two numbers.\n\n=cut\n\nsub add { }`, 7, 'M.pm')!.text, /Adds two numbers/);
});

test('no doc for a blank line gap or a trailing comment of other code', () => {
  assert.equal(doc(`// unrelated\n\nfunction f() {}`, 3, 'a.js'), null);
  assert.equal(doc(`x = 1; // note\nfunction f() {}`, 2, 'a.js'), null);
});

test('file-level docs: JS header, Python module docstring, Go package comment', () => {
  assert.equal(extractForFile('/**\n * Money helpers.\n */\n\nexport const a = 1;'.split('\n'), 'c')!.summary, 'Money helpers.');
  assert.equal(extractForFile('"""Stock bookkeeping."""\n\nimport os'.split('\n'), 'python')!.summary, 'Stock bookkeeping.');
  assert.equal(extractForFile('// Package shipping computes quotes.\npackage shipping'.split('\n'), 'c')!.summary, 'Package shipping computes quotes.');
});

test('reST and NumPy tags', () => {
  assert.equal(parseTags(':param x: the input\n:returns: doubled').params[0].name, 'x');
  const np = parseTags('Scale.\n\nParameters\n----------\nfactor : float\n    How much.\n\nReturns\n-------\nfloat');
  assert.equal(np.params[0].name, 'factor');
  assert.equal(np.params[0].description, 'How much.');
});
