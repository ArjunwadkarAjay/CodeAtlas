import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dirDoc, readmeDoc } from '../../src/shared/dirdoc.js';
import { folderDocFindings } from '../../src/main/indexer/attach.js';
import type { CodeAtlasIndex, IndexNode } from '../../src/shared/types.js';

const reader = (files: Record<string, string>) => (rel: string) => (rel in files ? files[rel] : null);

test('README summary skips title and badges', () => {
  const d = readmeDoc('# Title\n\n[![ci](x)](y)\n\nHandles billing. It talks to Stripe.\n\nMore.\n')!;
  assert.equal(d.summary, 'Handles billing.');
  assert.match(d.description, /More\./);
  assert.equal(readmeDoc('# Only a title\n'), null);
});

test('folder docs: README wins, then language package docs', () => {
  assert.equal(dirDoc('a', reader({ 'a/README.md': '# A\n\nThe a folder.\n', 'a/doc.go': '// Package a is other.\npackage a\n' }))!.summary, 'The a folder.');
  assert.match(dirDoc('g', reader({ 'g/doc.go': '// Package g does things.\npackage g\n' }))!.summary, /Package g does things/);
  assert.match(dirDoc('j', reader({ 'j/package-info.java': '/**\n * Billing types.\n */\npackage j;\n' }))!.summary, /Billing types/);
  assert.match(dirDoc('p', reader({ 'p/__init__.py': '"""Parsing helpers."""\n' }))!.summary, /Parsing helpers/);
  assert.match(dirDoc('r', reader({ 'r/mod.rs': '//! Router internals.\n\npub fn x() {}\n' }))!.summary, /Router internals/);
  assert.match(dirDoc('t', reader({ 't/index.ts': '/** Public API of t. */\nexport * from "./x";\n' }))!.summary, /Public API of t/);
  assert.equal(dirDoc('n', reader({})), null);
  assert.equal(dirDoc('', reader({ 'README.md': 'Root readme.\n' }))!.source, 'README.md');
});

const node = (id: string, kind: string, parent: string | null, extra: Partial<IndexNode> = {}): IndexNode => ({ id, kind, name: id.split('/').pop()!, parent, path: id, ...extra } as IndexNode);

test('docs-folder-missing honors mode, tests and dotfolders', () => {
  const ix = { nodes: [
    node('src', 'dir', null), node('src/a.ts', 'file', 'src'), node('src/lib', 'dir', 'src'), node('src/lib/b.ts', 'file', 'src/lib'),
    node('tests', 'dir', null), node('tests/t.ts', 'file', 'tests'), node('.cfg', 'dir', null), node('.cfg/c.ts', 'file', '.cfg'),
    node('docs', 'dir', null, { doc: { text: 'x', summary: 'x', description: 'x', params: [], returns: [], throws: [], tags: [] } }), node('docs/d.ts', 'file', 'docs'),
  ], edges: [] } as unknown as CodeAtlasIndex;
  assert.deepEqual(folderDocFindings(ix, 'on').map((f) => f.node).sort(), ['src', 'src/lib']);
  assert.deepEqual(folderDocFindings(ix, 'public').map((f) => f.node), ['src']);
  assert.deepEqual(folderDocFindings(ix, 'off'), []);
});
