/* Code health: function metrics, coverage formats and CRAP, git history signals, clones, SARIF import. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { indexProject } from '../../src/main/indexer/project.js';
import { parseCoverage, lineCoverage, crap } from '../../src/main/coverage.js';
import { analyzeHistory, parseLog } from '../../src/main/history.js';
import { findClones } from '../../src/main/health.js';
import { fingerprints } from '../../src/main/indexer/metrics.js';
import { parseSarif, attachSarif, sarifRuleId } from '../../src/main/sarif.js';

/** A temporary repository with these files. */
function repo(files: Record<string, string>): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-health-'));
  for (const [rel, body] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); fs.writeFileSync(path.join(dir, rel), body); }
  return dir;
}

const TS = `export function simple(a: number): number { return a + 1; }

export function branchy(xs: number[], flag: boolean): number {
  let t = 0;
  for (const x of xs) {
    if (x > 0 && flag) {
      for (const y of xs) {
        if (y === x) t++;
      }
    } else if (x < 0) {
      t--;
    } else {
      t += 0;
    }
  }
  try { JSON.parse('x'); } catch (e) { t = -1; }
  return flag ? t : -t;
}

export function sorter(xs: number[][]): void { for (const x of xs) x.sort(); }

export function fib(n: number): number { return n < 2 ? n : fib(n - 1) + fib(n - 2); }
`;

test('function metrics: cyclomatic and cognitive complexity, nesting, estimated Big-O, Halstead and the Maintainability Index', async () => {
  const dir = repo({ 'a.ts': TS, 'b.py': 'def walk(items):\n    total = 0\n    for a in items:\n        for b in items:\n            if a and b or a:\n                total += 1\n            elif b:\n                total -= 1\n    return total\n' });
  process.env.CODEATLAS_CACHE_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-health-cache-'));
  const idx = await indexProject(dir, { noScan: true, incremental: false });
  /** The metrics of a node. */
  const m = (id: string) => idx.nodes.find((n) => n.id === id)!.metrics!;
  assert.deepEqual([m('a.ts::simple').cc, m('a.ts::simple').cog, m('a.ts::simple').bigO], [1, 0, 'O(1)']);
  // for, if, &&, for, if, else-if, catch, ternary → 1 + 8; cognitive per SonarSource: 1+2+1+3+4+1+1+1+1
  assert.equal(m('a.ts::branchy').cc, 9);
  assert.equal(m('a.ts::branchy').cog, 15);
  assert.equal(m('a.ts::branchy').nest, 4);
  assert.equal(m('a.ts::branchy').bigO, 'O(n²)');
  assert.match(m('a.ts::sorter').bigO, /log n/);
  assert.equal(m('a.ts::fib').bigO, 'O(2ⁿ)');
  assert.ok(m('a.ts::fib').recursive);
  const b = m('b.py::walk');
  assert.deepEqual([b.cc, b.loops, b.bigO], [7, 2, 'O(n²)'], 'and / or count as decisions in Python');
  for (const x of [m('a.ts::branchy'), b]) { assert.ok(x.hv > 0 && x.hd > 0 && x.mi > 0 && x.mi <= 100); assert.ok(x.loc > 5); }
  assert.ok(m('a.ts::simple').mi > m('a.ts::branchy').mi, 'simpler code is more maintainable');
  const file = idx.nodes.find((n) => n.id === 'a.ts')!.fileMetrics!;
  assert.equal(file.functions, 4);
});

test('CRAP (Savoia & Evans): complexity 6 untested is 42, fully tested equals the complexity', () => {
  assert.equal(crap(6, 0), 42);
  assert.equal(crap(6, 100), 6);
  assert.equal(crap(1, 0), 2);
  assert.ok(crap(31, 100) > 30, 'above complexity 30 no coverage keeps it under 30');
});

test('coverage reports: lcov, Istanbul, Cobertura, coverage.py, JaCoCo and Go read into line hits', () => {
  const lcov = parseCoverage('TN:\nSF:/x/src/a.ts\nDA:1,1\nDA:2,0\nend_of_record\n');
  assert.equal(lcov.format, 'lcov');
  assert.deepEqual([...lcov.hits.get('/x/src/a.ts')!], [[1, 1], [2, 0]]);
  const ist = parseCoverage(JSON.stringify({ '/x/a.ts': { path: '/x/a.ts', statementMap: { 0: { start: { line: 3 }, end: { line: 3 } }, 1: { start: { line: 4 }, end: { line: 4 } } }, s: { 0: 2, 1: 0 } } }));
  assert.equal(ist.format, 'istanbul');
  assert.equal(lineCoverage(ist.hits.get('/x/a.ts'), 1, 10), 50);
  const cob = parseCoverage('<?xml version="1.0"?><coverage><sources><source>/x</source></sources><packages><package><classes><class name="a" filename="a.py"><lines><line number="1" hits="1"/><line number="2" hits="0"/></lines></class></classes></package></packages></coverage>');
  assert.equal(cob.format, 'cobertura');
  assert.ok(cob.hits.get(path.join('/x', 'a.py')));
  const py = parseCoverage(JSON.stringify({ meta: { version: '7' }, files: { 'pkg/m.py': { executed_lines: [1, 2], missing_lines: [3] } } }));
  assert.equal(py.format, 'coverage.py');
  assert.equal(lineCoverage(py.hits.get('pkg/m.py'), 1, 3), 66.7);
  const jac = parseCoverage('<report name="x"><package name="com/acme"><sourcefile name="A.java"><line nr="5" mi="0" ci="3" mb="0" cb="0"/><line nr="6" mi="2" ci="0" mb="0" cb="0"/></sourcefile></package></report>');
  assert.equal(jac.format, 'jacoco');
  assert.deepEqual([...jac.hits.get('com/acme/A.java')!], [[5, 1], [6, 0]]);
  const go = parseCoverage('mode: set\nexample.com/m/pkg/x.go:3.10,5.2 2 1\nexample.com/m/pkg/x.go:7.1,7.9 1 0\n');
  assert.equal(go.format, 'go');
  assert.equal(lineCoverage(go.hits.get('example.com/m/pkg/x.go'), 1, 10), 75);
  assert.equal(lineCoverage(go.hits.get('nope'), 1, 2), null, 'unknown files are not measured, not 0%');
});

test('git history: churn, change coupling and the truck factor', () => {
  /** One commit in git log format. */
  const log = (author: string, at: number, files: string[]) => `\u001e${at}\u001f${author}\u001f${author}@x\u001f${at}\n${files.map((f) => `3\t1\t${f}`).join('\n')}\n`;
  const out = [log('ann', 9, ['a.ts', 'b.ts']), log('ann', 8, ['a.ts', 'b.ts']), log('ann', 7, ['a.ts', 'b.ts']), log('bob', 6, ['c.ts']), log('bob', 5, ['c.ts']), log('ann', 4, ['a.ts']), log('ann', 3, ['d.ts'])].join('');
  const commits = parseLog(out);
  assert.equal(commits.length, 7);
  const h = analyzeHistory(commits, new Set(['a.ts', 'b.ts', 'c.ts', 'd.ts']), 12, 'rev');
  assert.equal(h.files['a.ts'].commits, 4);
  assert.equal(h.files['a.ts'].added, 12);
  assert.deepEqual(h.coupling.map((c) => [c.a, c.b, c.shared]), [['a.ts', 'b.ts', 3]]);
  assert.equal(h.truckFactor, 1, 'ann alone authors more than half of the files');
  assert.equal(h.truckAuthors[0], 'ann@x');
});

test('duplication: copies with renamed names are found (winnowing), unrelated code is not', () => {
  /** A function body to copy under different names. */
  const body = (fn: string, v: string) => `export function ${fn}(${v}: number[]): number {\n  let s = 0;\n  for (const x of ${v}) {\n    if (x > 10) { s += x * 2; } else { s -= x; }\n    s = Math.max(s, 0) + Math.min(x, 3);\n  }\n  return s + ${v}.length * 7;\n}\n`;
  const fps = new Map<string, number[]>([
    ['a.ts', fingerprints(body('alpha', 'items'), false)],
    ['b.ts', fingerprints(`// header\n${body('beta', 'values')}`, false)],
    ['c.ts', fingerprints('export const config = { name: "x", retries: 3, timeout: 1000, verbose: true, level: "info", tags: ["a", "b"] };\n', false)],
  ]);
  const r = findClones(fps);
  assert.equal(r.clones.length, 1);
  assert.deepEqual([r.clones[0].a.file, r.clones[0].b.file], ['a.ts', 'b.ts']);
  assert.ok(r.dupLines.get('a.ts')! >= 5 && !r.dupLines.get('c.ts'));
});

test('SARIF: results of other analyzers become findings on the right symbol; ids are safe', () => {
  const sarif = { version: '2.1.0', runs: [{ tool: { driver: { name: 'ESLint', rules: [{ id: 'no-unused-vars', shortDescription: { text: 'Disallow unused variables' } }] } },
    results: [{ ruleId: 'no-unused-vars', level: 'warning', message: { text: "'x' is assigned a value but never used." }, locations: [{ physicalLocation: { artifactLocation: { uri: 'file:///somewhere/else/src/a.ts' }, region: { startLine: 4 } } }] },
      { ruleId: 'no-unused-vars', level: 'error', message: { text: 'outside' }, locations: [{ physicalLocation: { artifactLocation: { uri: 'not/here.ts' }, region: { startLine: 1 } } }] }] }] };
  assert.equal(parseSarif(JSON.stringify(sarif)).length, 2);
  assert.equal(sarifRuleId('ESLint', 'no-unused-vars'), 'eslint:no-unused-vars');
  const dir = repo({ 'src/a.ts': 'export function f(): number {\n  const y = 1;\n  // x\n  const x = 2;\n  return y;\n}\n', 'reports/eslint.sarif': JSON.stringify(sarif) });
  const index = { format: 'codeatlas.index/v1', meta: {}, nodes: [{ id: 'src/a.ts', kind: 'file', name: 'a.ts', parent: null, path: 'src/a.ts', line: 1, endLine: 6 }, { id: 'src/a.ts::f', kind: 'function', name: 'f', parent: 'src/a.ts', path: 'src/a.ts', line: 1, endLine: 6 }], edges: [], findings: [] } as never;
  assert.equal(attachSarif(index, dir), 1);
  const f = (index as { findings: { rule: string; node?: string; category?: string; severity: string; note?: string }[] }).findings;
  assert.equal(f.length, 1, 'results for files outside the repository are dropped');
  assert.deepEqual([f[0].rule, f[0].node, f[0].category, f[0].severity], ['eslint:no-unused-vars', 'src/a.ts::f', 'external', 'warning']);
  assert.match(f[0].note!, /ESLint: Disallow unused variables/);
});
