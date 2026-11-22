import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';

const DIR = path.join(__dirname, '..', '..', '..', '..', 'skills', 'codeatlas-docs');
const LANGS = ['typescript', 'python', 'go', 'java', 'kotlin', 'csharp', 'rust', 'ruby', 'php', 'swift', 'c', 'cpp', 'scala', 'lua', 'elixir', 'bash', 'dart', 'haskell', 'sql', 'html', 'css', 'json', 'yaml', 'hcl', 'nix', 'solidity'];
const HEADINGS = ['## Standard', '## Where it goes', '## Template mapping', '## Examples', '## Checks', '## Pitfalls'];

test('docs skill has the standard, folder template and a reference per language', () => {
  assert.match(fs.readFileSync(path.join(DIR, 'SKILL.md'), 'utf8'), /^name: codeatlas-docs/m);
  assert.ok(fs.existsSync(path.join(DIR, 'references', 'doc-standard.md')));
  assert.ok(fs.existsSync(path.join(DIR, 'references', 'folder-readme.md')));
  for (const l of LANGS) {
    const f = path.join(DIR, 'references', 'languages', `${l}.md`);
    assert.ok(fs.existsSync(f), `missing ${l}.md`);
    const t = fs.readFileSync(f, 'utf8');
    for (const h of HEADINGS) assert.ok(t.includes(h), `${l}.md lacks ${h}`);
    assert.match(t, /https?:\/\//, `${l}.md has no official link`);
  }
});
