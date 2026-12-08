/* Applying a proposal's own code without AI (src/shared/applycode.ts). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeEdits, parseDiff, applyHunks, replaceSnippet, changeCounts, narrowEdit, siteOf } from '../../src/shared/applycode.js';

const files: Record<string, string> = {
  'src/price.ts': 'export const TAX = 0.2;\n\nexport function total(n: number) {\n  return n * (1 + TAX);\n}\n\nexport class Cart {\n  items: number[] = [];\n  add(n: number) { this.items.push(n); }\n}\n',
  'svc/app.py': 'class Shop:\n    def open(self):\n        return True\n\ndef helper():\n    return 1\n',
};
/** Read from the fixture files (null when absent). */
const read = (p: string) => (p in files ? files[p] : null);

test('a unified diff applies by context, also when lines moved', () => {
  const diff = '--- a/src/price.ts\n+++ b/src/price.ts\n@@ -1,1 +1,1 @@\n-export const TAX = 0.2;\n+export const TAX = 0.25;\n@@ -3,3 +3,3 @@\n export function total(n: number) {\n-  return n * (1 + TAX);\n+  return Math.round(n * (1 + TAX));\n }\n';
  assert.equal(parseDiff(diff).length, 1);
  const { edits, outcomes } = computeEdits([{ id: 'c1', op: 'modify_node', code: { diff } }], read);
  assert.equal(outcomes[0].status, 'applied');
  assert.match(edits[0].updated, /TAX = 0\.25/);
  assert.match(edits[0].updated, /Math\.round/);
  // Context found even when the stated line is off.
  const moved = '\n\n' + files['src/price.ts'];
  assert.match(applyHunks(moved, parseDiff(diff)[0].hunks), /Math\.round/);
});

test('a diff whose context is gone is a conflict, and nothing is written for it', () => {
  const diff = '--- a/src/price.ts\n+++ b/src/price.ts\n@@ -1,1 +1,1 @@\n-export const VAT = 0.2;\n+export const VAT = 0.3;\n';
  const { edits, outcomes } = computeEdits([{ id: 'c1', op: 'modify_node', code: { diff } }], read);
  assert.equal(outcomes[0].status, 'conflict');
  assert.match(outcomes[0].reason!, /different now/);
  assert.equal(edits.length, 0);
});

test('before / after replaces exactly, or line by line ignoring indentation', () => {
  const r = computeEdits([{ id: 'c2', op: 'modify_node', code: { before: '  return n * (1 + TAX);', after: '  return n + n * TAX;' }, site: { file: 'src/price.ts', line: 4 } }], read);
  assert.equal(r.outcomes[0].status, 'applied');
  assert.match(r.edits[0].updated, /return n \+ n \* TAX;/);
  assert.match(replaceSnippet('a\n    x = 1\nb\n', 'x = 1', 'x = 2')!, /x = 2/);
  assert.equal(replaceSnippet('a\n', 'zzz', 'y'), null);
  const again = computeEdits([{ id: 'c2', op: 'modify_node', code: { before: 'nope', after: 'export const TAX = 0.2;' }, site: { file: 'src/price.ts' } }], read);
  assert.equal(again.outcomes[0].status, 'already');
});

test('new symbols go into their class (brace and Python files) or the end of the file; new files are created', () => {
  const r = computeEdits([
    { id: 'm', op: 'add_node', seq: 1, code: { after: 'clear() { this.items = []; }' }, site: { file: 'src/price.ts', parent: { kind: 'class', line: 7, endLine: 10 } } },
    { id: 'f', op: 'add_node', seq: 2, code: { after: 'export const FREE = 5000;' }, site: { file: 'src/price.ts' } },
    { id: 'p', op: 'add_node', seq: 3, code: { after: 'def close(self):\n    return False' }, site: { file: 'svc/app.py', parent: { kind: 'class', line: 1, endLine: 3 } } },
    { id: 'n', op: 'add_node', seq: 4, code: { after: 'export const X = 1;' }, site: { file: 'src/new.ts' } },
  ], read);
  assert.deepEqual(r.outcomes.map((o) => o.status), ['applied', 'applied', 'applied', 'applied']);
  const ts = r.edits.find((e) => e.path === 'src/price.ts')!.updated;
  assert.ok(ts.indexOf('clear()') < ts.lastIndexOf('}\n\nexport const FREE'), 'the method is inside the class');
  assert.ok(ts.trimEnd().endsWith('export const FREE = 5000;'));
  const py = r.edits.find((e) => e.path === 'svc/app.py')!.updated;
  assert.match(py, /return True\n\n    def close\(self\):\n        return False\n/);
  const created = r.edits.find((e) => e.path === 'src/new.ts')!;
  assert.equal(created.original, null);
  assert.deepEqual(changeCounts(created.original, created.updated), { added: 2, removed: 0 });
});

test('removals, relations and changes without code', () => {
  const r = computeEdits([
    { id: 'rm', op: 'remove_node', site: { file: 'svc/app.py', line: 5, endLine: 6 } },
    { id: 'e', op: 'add_edge' },
    { id: 'x', op: 'modify_node', site: { file: 'src/price.ts' } },
    { id: 'mv', op: 'move_node', code: { after: 'z' }, site: { file: 'src/price.ts' } },
  ], read);
  assert.deepEqual(r.outcomes.map((o) => o.status), ['applied', 'no-code', 'needs-ai', 'needs-ai']);
  assert.ok(!r.edits[0].updated.includes('def helper'));
});

test('a diff that ends with a newline does not need a blank line after the change', () => {
  const text = 'a\nb\nc\n';
  const { edits, outcomes } = computeEdits([{ id: 'x', op: 'modify_node', code: { diff: '--- a/f.ts\n+++ b/f.ts\n@@ -2,1 +2,1 @@\n-b\n+B\n' } }], (p) => (p === 'f.ts' ? text : null));
  assert.equal(outcomes[0].status, 'applied');
  assert.equal(edits[0].updated, 'a\nB\nc\n');
});

/** Apply a narrowEdit result to a text (line / column positions, as an editor would). */
function applyNarrow(before: string, e: ReturnType<typeof narrowEdit>): string {
  const lines = before.split('\n');
  /** Offset of a line / column position in `before`. */
  const off = (p: { line: number; ch: number }) => lines.slice(0, p.line).reduce((n, l) => n + l.length + 1, 0) + p.ch;
  return before.slice(0, off(e.start)) + e.text + before.slice(off(e.end));
}

test('narrowEdit replaces only the changed lines and rebuilds the new text exactly', () => {
  const cases: [string, string][] = [
    ['a\nb\nc\n', 'a\nB\nc\n'],
    ['a\nb\nc\n', 'a\nb\nc\nd\n'],
    ['a\nb\nc', 'a\nb\nc\nd'],
    ['a\nb\nc', 'a\nb'],
    ['x\n', 'x\n'],
    ['', 'new file\n'],
    ['a\nb\n', ''],
    ['a\nb\na\nb\n', 'a\nb\nX\na\nb\n'],
    ['line1\nline2\nline3\n', 'line0\nline1\nline2\nline3\n'],
  ];
  for (const [a, b] of cases) assert.equal(applyNarrow(a, narrowEdit(a, b)), b, JSON.stringify([a, b]));
  const e = narrowEdit('a\nb\nc\nd\n', 'a\nb\nX\nd\n');
  assert.deepEqual(e, { start: { line: 2, ch: 0 }, end: { line: 3, ch: 0 }, text: 'X\n' });
});

test('siteOf finds the file and lines of a change, and the parent class of a new member', () => {
  const nodes: Record<string, { kind: string; path?: string; line?: number; endLine?: number }> = {
    'web/lib/cart.ts::Cart': { kind: 'class', path: 'web/lib/cart.ts', line: 10, endLine: 40 },
    'web/lib/cart.ts::Cart.add': { kind: 'method', path: 'web/lib/cart.ts', line: 12, endLine: 20 },
  };
  /** Look a node up in the fixture. */
  const at = (id: string) => nodes[id];
  assert.deepEqual(siteOf({ op: 'modify_node', target: 'web/lib/cart.ts::Cart.add' }, at), { file: 'web/lib/cart.ts', line: 12, endLine: 20 });
  assert.deepEqual(siteOf({ op: 'add_node', node: { id: 'web/lib/cart.ts::Cart.clear' } }, at), { file: 'web/lib/cart.ts', line: undefined, endLine: undefined, parent: { kind: 'class', line: 10, endLine: 40 } });
  assert.deepEqual(siteOf({ op: 'add_node', node: { id: 'web/lib/new.ts::helper' } }, at), { file: 'web/lib/new.ts', line: undefined, endLine: undefined });
});

test('a diff already in the file is "already", not a conflict', () => {
  const before = 'a\nb\nc\n';
  const diff = '--- a/f.ts\n+++ b/f.ts\n@@ -2,1 +2,1 @@\n-b\n+B\n';
  const first = computeEdits([{ id: 'c1', op: 'modify_node', code: { diff } } as never], () => before);
  assert.equal(first.outcomes[0].status, 'applied');
  const after = first.edits[0].updated;
  assert.equal(computeEdits([{ id: 'c1', op: 'modify_node', code: { diff } } as never], () => after).outcomes[0].status, 'already');
  assert.equal(computeEdits([{ id: 'c1', op: 'modify_node', code: { diff } } as never], () => 'a\nX\nc\n').outcomes[0].status, 'conflict');
});
