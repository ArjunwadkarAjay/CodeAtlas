/*
 * Integration checks across features: the docstring extractor, the docs rules and the docs
 * check agree on what is documented; findings are the same in the index, the CLI and the agent
 * tool; and the agent sees its own fixes at once (a stale stored index is not trusted).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { execFileSync } from 'child_process';
import { indexProject } from '../../src/main/indexer/project.js';
import * as store from '../../src/main/store.js';
import * as ast from '../../src/cli/ast.js';
import { checkChanges } from '../../src/main/docscheck.js';
import { SAMPLE_REPO } from '../../src/main/paths.js';
import { DOCUMENTABLE_KINDS } from '../../src/shared/aggregate.js';

const hasGit = (() => { try { execFileSync('git', ['--version']); return true; } catch { return false; } })();

/** A temp folder with files. */
function tmp(files: Record<string, string>): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-int-'));
  for (const [rel, body] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), body);
  }
  return dir;
}

test('the docstring extractor and the docs rules agree on what is documented', async () => {
  const dir = tmp({
    'README.md': '# Fixture\n',
    'src/README.md': '# src\n',
    'src/a.ts': '/* Module a. */\nimport x from "x";\n/** Documented. */\nexport function yes() { return x; }\nexport function no() { return 1; }\n/** A class. */\nexport class K {\n  /** Method doc. */\n  m() { return 1; }\n  n() { return 2; }\n}\n',
    'src/b.py': '"""Module b."""\n\ndef yes():\n    """Documented."""\n    return 1\n\ndef no():\n    return 2\n',
    'src/c.go': '// Package c does things.\npackage c\n\n// Yes is documented.\nfunc Yes() int { return 1 }\n\nfunc No() int { return 2 }\n',
  });
  const index = await indexProject(dir);
  const docsFindingNodes = new Set((index.findings || []).filter((f) => f.category === 'docs' && f.node).map((f) => f.node!));
  const problems: string[] = [];
  for (const n of index.nodes) {
    if (!DOCUMENTABLE_KINDS.has(n.kind) || n.test) continue;
    if (n.doc && docsFindingNodes.has(n.id)) problems.push(`${n.id}: has docs and a missing-docs finding`);
    if (!n.doc && !docsFindingNodes.has(n.id) && /::(no|No|n)$|K\.n$/.test(n.id)) problems.push(`${n.id}: no docs and no finding`);
  }
  assert.deepEqual(problems, []);
  for (const id of ['src/a.ts::no', 'src/b.py::no', 'src/c.go::No']) assert.ok(docsFindingNodes.has(id), `${id} is flagged`);
  for (const id of ['src/a.ts::yes', 'src/b.py::yes', 'src/c.go::Yes']) assert.ok(index.nodes.find((n) => n.id === id)?.doc, `${id} has its doc`);
});

test('the docs check sees the same docs as the extractor (git HEAD vs working tree)', { skip: !hasGit }, async () => {
  const dir = tmp({ 'a.ts': '/* A. */\nimport x from "x";\n/** Adds one. */\nexport function inc(n: number) { return n + 1; }\n' });
  /** Run git in the temp folder. */
  const git = (...a: string[]) => execFileSync('git', a, { cwd: dir });
  git('init', '-q'); git('-c', 'user.email=q@x.invalid', '-c', 'user.name=Q', 'add', '-A'); git('-c', 'user.email=q@x.invalid', '-c', 'user.name=Q', 'commit', '-qm', 'one');
  fs.writeFileSync(path.join(dir, 'a.ts'), '/* A. */\nimport x from "x";\n/** Adds one. */\nexport function inc(n: number, by = 1) { return n + by; }\nexport function fresh() { return 0; }\n');
  const r = await checkChanges(dir, { git: 'HEAD' });
  const by = new Map(r.items.map((i) => [i.symbol, i.verdict]));
  assert.equal(by.get('inc'), 'docs-required', 'signature changed, doc unchanged');
  assert.equal(by.get('fresh'), 'docs-required', 'new symbol without docs');
  const index = await indexProject(dir);
  assert.ok((index.findings || []).some((f) => f.category === 'docs' && f.node === 'a.ts::fresh'), 'the docs rules flag the same new symbol');
});

test('findings agree between the index, the CLI and the agent tool, and fixes show at once', async () => {
  const cache = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-int-cache-'));
  const prev = process.env.CODEATLAS_CACHE_DIR;
  process.env.CODEATLAS_CACHE_DIR = cache;
  try {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-int-sample-'));
    fs.cpSync(SAMPLE_REPO, dir, { recursive: true });
    const res = await store.sync(dir);
    const fromIndex = res.index!.findings || [];
    const tool = await ast.findings(dir, { limit: 10000 });
    assert.equal(tool.source, 'index');
    assert.equal(tool.total, fromIndex.length, 'atlas_findings / codeatlas findings report what the app shows');
    /** Count findings per category. */
    const byCat = (list: { category?: string }[]) => list.reduce<Record<string, number>>((m, f) => { const c = f.category || 'rules'; m[c] = (m[c] || 0) + 1; return m; }, {});
    assert.deepEqual(byCat(tool.findings), byCat(fromIndex));
    // The agent "fixes" a finding: the stored index is stale, so the rules run again.
    const money = path.join(dir, 'web/lib/money.ts');
    const before = tool.findings.filter((f) => f.file === 'web/lib/money.ts' && f.rule === 'float-money-formatting').length;
    assert.ok(before > 0, 'the sample has the project rule finding');
    fs.writeFileSync(money, fs.readFileSync(money, 'utf8').replace(/\.toFixed\(2\)/g, '.toString()'));
    const after = await ast.findings(dir, { rule: 'float-money-formatting', limit: 100 });
    assert.match(after.source, /out of date/);
    assert.equal(after.findings.filter((f) => f.file === 'web/lib/money.ts').length, 0, 'the fix is visible without re-indexing');
    const all = await ast.findings(dir, { limit: 10000 });
    assert.ok(all.findings.some((f) => f.category === 'design'), 'design findings (analysis) are still reported');
  } finally {
    if (prev === undefined) delete process.env.CODEATLAS_CACHE_DIR; else process.env.CODEATLAS_CACHE_DIR = prev;
  }
});
