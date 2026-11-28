/* Discovery: quantiles, relative thresholds, risk profiles, limit calibration, design.yml updates and the stack profile. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { quantile, weightedQuantile, relativeThreshold, riskProfile, calibrate, MIN_SAMPLE } from '../../src/shared/discover.js';
import { withLimits, withLayers, discover, skip, adopt } from '../../src/main/discover/index.js';
import { mineNaming, minePairs, mineLayers } from '../../src/main/discover/conventions.js';
import { selfTest } from '../../src/main/ruleset.js';
import { detectStack } from '../../src/main/discover/stack.js';
import { parseDesignConfig } from '../../src/main/design.js';
import type { CodeAtlasIndex, IndexNode } from '../../src/shared/types.js';

/** An index of `n` functions whose cyclomatic complexity comes from `cc(i)`. */
function indexOf(n: number, cc: (i: number) => number, lines = 10): CodeAtlasIndex {
  const nodes: IndexNode[] = [{ id: 'a.ts', kind: 'file', name: 'a.ts', parent: null, path: 'a.ts', language: 'TypeScript', line: 1, endLine: n * lines }];
  for (let i = 0; i < n; i++) {
    const c = cc(i);
    nodes.push({ id: `a.ts::f${i}`, kind: 'function', name: `f${i}`, parent: 'a.ts', path: 'a.ts', line: i * lines + 1, endLine: i * lines + lines, signature: `function f${i}(a, b)`,
      metrics: { cc: c, cog: c, nest: 1, loops: 0, bigO: 'O(1)', loc: lines, hv: 10, hd: 1, he: 10, hb: 0, mi: 60 } });
  }
  return { format: 'codeatlas.index/v1', meta: {}, nodes, edges: [], findings: [] } as unknown as CodeAtlasIndex;
}

test('quantiles: plain, weighted by lines, and relative thresholds', () => {
  const xs = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
  assert.equal(quantile(xs, 0.5), 5);
  assert.equal(quantile(xs, 0.9), 9);
  assert.equal(quantile(xs, 1), 10);
  // one huge function dominates the code volume: weighted p50 is its value
  assert.equal(weightedQuantile([1, 2, 30], [10, 10, 100], 0.5), 30);
  assert.equal(weightedQuantile([1, 2, 30], [10, 10, 100], 0.05), 1);
  assert.equal(weightedQuantile([1, 2, 30], [10, 10, 100], 0.1), 2, '10 % of 120 lines is 12: inside the second function');
  assert.equal(relativeThreshold(xs, 0.9), 9, '90 % of items are ≤ 9');
  assert.equal(relativeThreshold([10, 20, 30, 40, 50, 60, 70, 80, 90, 100], 0.9, true), 20, 'lower is worse: 90 % are ≥ 20');
});

test('risk profile: share of lines per band (SIG bands for complexity)', () => {
  const r = riskProfile([5, 15, 30, 60], [50, 25, 15, 10], [10, 20, 50]);
  assert.deepEqual(r.map((b) => [b.label, b.share, b.risk]), [['≤ 10', 0.5, 'low'], ['11–20', 0.25, 'moderate'], ['21–50', 0.15, 'high'], ['> 50', 0.1, 'very high']]);
});

test('calibration: tighten a limit the code is well within; gate a limit it exceeds; too few is left alone', () => {
  const simple = calibrate(indexOf(200, (i) => 1 + (i % 4)));
  const cc = simple.limits.find((l) => l.key === 'cyclomatic')!;
  assert.equal(cc.status, 'tighten');
  assert.equal(cc.compliance, 1);
  const tight = simple.candidates.find((c) => c.id.startsWith('limit:cyclomatic:'))!;
  assert.equal(tight.proposal.threshold!.value, 5, 'tightened to p98 (4), not below the floor of 5');
  assert.equal(tight.newCodeOnly, false);
  assert.equal(tight.confidence, 'high');

  const complex = calibrate(indexOf(100, (i) => (i < 70 ? 5 : 12 + i % 20)));
  const over = complex.limits.find((l) => l.key === 'cyclomatic')!;
  assert.equal(over.status, 'over');
  assert.ok(over.compliance < 0.9);
  const gate = complex.candidates.find((c) => c.id.startsWith('limit:cyclomatic:'))!;
  assert.ok(gate.proposal.threshold!.value > 10 && gate.proposal.threshold!.target === 10, 'gate at p95, the common limit kept as the target');
  assert.ok(gate.newCodeOnly);
  assert.match(gate.why, /McCabe/);

  const few = calibrate(indexOf(MIN_SAMPLE - 1, () => 30));
  assert.equal(few.limits.find((l) => l.key === 'cyclomatic')!.status, 'few');
  assert.ok(!few.candidates.some((c) => c.id.startsWith('limit:cyclomatic:')));
  assert.equal(few.limits.find((l) => l.key === 'crap')!.status, 'few', 'no coverage → no CRAP calibration');
});

test('design.yml: adopted limits keep comments and other keys; targets are validated', () => {
  const text = '# our rules\ndescription: Layered app.\nthresholds:\n  params: 4 # tight on purpose\n';
  const out = withLimits(text, [{ key: 'cyclomatic', value: 14, target: 10, reason: 'gate for now' }]);
  assert.match(out, /# our rules/);
  assert.match(out, /params: 4 # tight on purpose/);
  const cfg = parseDesignConfig(out);
  assert.deepEqual(cfg.errors, []);
  assert.equal(cfg.thresholds.cyclomatic, 14);
  assert.deepEqual(cfg.targets, { cyclomatic: 10 });
  assert.equal(cfg.reasons!.cyclomatic, 'gate for now');
  assert.match(parseDesignConfig('targets:\n  nope: 3\n').errors!.join(), /targets: unknown "nope"/);
  assert.equal(parseDesignConfig(withLimits(null, [{ key: 'params', value: 3, reason: 'r' }])).thresholds.params, 3, 'creates design.yml when absent');
});

test('discover: skip remembers ids per repository; adopt writes design.yml', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-disc-'));
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-disc-state-'));
  const index = indexOf(200, (i) => 1 + (i % 4));
  const r = discover(root, index, { stateDir });
  const id = r.candidates.find((c) => c.id.startsWith('limit:cyclomatic:'))!.id;
  skip(stateDir, root, [id]);
  const again = discover(root, index, { stateDir });
  assert.ok(!again.candidates.some((c) => c.id === id) && again.skipped >= 1);
  const res = adopt(root, [id]);
  assert.deepEqual(res.written, ['codeatlas/design.yml'], 'skipped ids can still be adopted by id');
  assert.equal(parseDesignConfig(fs.readFileSync(path.join(root, 'codeatlas/design.yml'), 'utf8')).thresholds.cyclomatic, 5);
  skip(stateDir, root, [], true);
  assert.equal(discover(root, index, { stateDir }).skipped, 0);
});

test('stack profile: languages, frameworks, test runners and linters from manifests', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-stack-'));
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ dependencies: { react: '18', express: '4' }, devDependencies: { vitest: '1' } }));
  fs.writeFileSync(path.join(root, 'eslint.config.js'), 'export default []');
  fs.mkdirSync(path.join(root, 'api'));
  fs.writeFileSync(path.join(root, 'api', 'pyproject.toml'), '[project]\ndependencies = ["fastapi>=0.1", "pytest"]\n[tool.ruff]\nline-length = 100\n');
  const index = { nodes: [
    { id: 'package.json', kind: 'file', path: 'package.json', name: 'package.json', parent: null },
    { id: 'api/pyproject.toml', kind: 'file', path: 'api/pyproject.toml', name: 'pyproject.toml', parent: null },
    { id: 'a.ts', kind: 'file', path: 'a.ts', name: 'a.ts', parent: null, language: 'TypeScript', fileMetrics: { loc: 40 } },
    { id: 'm.py', kind: 'file', path: 'm.py', name: 'm.py', parent: null, language: 'Python', fileMetrics: { loc: 10 } },
  ], edges: [] } as unknown as CodeAtlasIndex;
  const s = detectStack(root, index);
  assert.deepEqual(s.languages.map((l) => l.name), ['TypeScript', 'Python']);
  assert.deepEqual(s.frameworks.map((f) => f.name).sort(), ['Express', 'FastAPI', 'React', 'pytest']);
  assert.ok(s.testRunners.includes('vitest') && s.testRunners.includes('pytest'));
  assert.deepEqual(s.linters.map((l) => l.name).sort(), ['ESLint', 'Ruff']);
});

/** An index of named symbols in one file, plus optional call edges. */
function namedIndex(file: string, lang: string, syms: { name: string; kind: string }[], calls: [string, string][] = []): CodeAtlasIndex {
  const nodes: IndexNode[] = [{ id: file, kind: 'file', name: file, parent: null, path: file, language: lang }];
  for (const s of syms) nodes.push({ id: `${file}::${s.name}`, kind: s.kind, name: s.name, parent: file, path: file, line: 1, endLine: 2 });
  return { format: 'codeatlas.index/v1', meta: {}, nodes, edges: calls.map(([a, b]) => ({ from: `${file}::${a}`, to: `${file}::${b}`, relation: 'calls', confidence: 'typed', count: 1 })), findings: [] } as unknown as CodeAtlasIndex;
}

test('conventions: naming with consensus becomes a rule that passes its own examples; no consensus, no rule', () => {
  const methods = Array.from({ length: 30 }, (_, i) => ({ name: `loadItem${i}`, kind: 'method' })).concat([{ name: 'load_bad', kind: 'method' }]);
  const py = Array.from({ length: 25 }, (_, i) => ({ name: `load_item_${i}`, kind: 'function' }));
  const found = [...mineNaming(namedIndex('a.ts', 'TypeScript', methods)), ...mineNaming(namedIndex('m.py', 'Python', py))];
  const ts = found.find((c) => c.proposal.ruleId === 'convention-method-names-typescript')!;
  assert.ok(ts, found.map((c) => c.id).join());
  assert.match(ts.title, /camelCase/);
  assert.equal(ts.preview!.matches, 1);
  assert.equal(ts.preview!.sample[0].text, 'load_bad');
  assert.deepEqual(selfTest(ts.proposal.ruleYaml!), []);
  const p = found.find((c) => c.proposal.ruleId === 'convention-function-names-python')!;
  assert.match(p.title, /snake_case/);
  assert.deepEqual(selfTest(p.proposal.ruleYaml!), []);
  const mixed = Array.from({ length: 30 }, (_, i) => ({ name: i % 3 ? `loadItem${i}` : `load_item_${i}`, kind: 'method' }));
  assert.deepEqual(mineNaming(namedIndex('b.ts', 'TypeScript', mixed)), [], 'two thirds is not a convention');
  assert.deepEqual(mineNaming(namedIndex('c.tsx', 'TypeScript', Array.from({ length: 30 }, (_, i) => ({ name: `Comp${i}`, kind: 'function' }))), { react: true }), [], 'React components: function naming is not suggested');
});

test('conventions: "callers of X also call Y" with the one that does not; helpers called everywhere are ignored', () => {
  const syms = [{ name: 'open', kind: 'function' }, { name: 'close', kind: 'function' }];
  const calls: [string, string][] = [];
  for (let i = 0; i < 24; i++) { syms.push({ name: `use${i}`, kind: 'function' }); calls.push([`use${i}`, 'open']); if (i) calls.push([`use${i}`, 'close']); }
  for (let i = 0; i < 300; i++) syms.push({ name: `other${i}`, kind: 'function' });
  for (let i = 0; i < 300; i++) calls.push([`other${i}`, `other${(i + 1) % 300}`]);
  const pairs = minePairs(namedIndex('io.ts', 'TypeScript', syms, calls));
  const c = pairs.find((x) => x.proposal.ruleId === 'convention-pair-open-close')!;
  assert.ok(c, pairs.map((x) => x.id).join());
  assert.equal(c.preview!.matches, 1);
  assert.equal(c.preview!.sample[0].text, 'use0');
  assert.deepEqual(selfTest(c.proposal.ruleYaml!), []);
});

test('conventions: layers from the direction folders depend on each other, with only the dependencies the code has', () => {
  const nodes: IndexNode[] = [];
  const edges: { from: string; to: string; relation: string; confidence: string; count: number }[] = [];
  for (const d of ['ui', 'app', 'domain']) for (let i = 0; i < 3; i++) nodes.push({ id: `src/${d}/f${i}.ts`, kind: 'file', name: `f${i}.ts`, parent: null, path: `src/${d}/f${i}.ts`, language: 'TypeScript', fileMetrics: { loc: 10 } } as IndexNode);
  for (let i = 0; i < 30; i++) { edges.push({ from: `src/ui/f${i % 3}.ts`, to: `src/app/f${i % 3}.ts`, relation: 'imports', confidence: 'typed', count: 1 }); edges.push({ from: `src/app/f${i % 3}.ts`, to: `src/domain/f${i % 3}.ts`, relation: 'imports', confidence: 'typed', count: 1 }); }
  const index = { nodes, edges } as unknown as CodeAtlasIndex;
  const [c] = mineLayers(index, false);
  assert.equal(c.title, 'Layers: ui → app → domain');
  assert.equal(c.evidence.confidence, 1);
  const cfg = parseDesignConfig(withLayers(null, c.proposal.design!));
  assert.deepEqual(cfg.errors, []);
  assert.deepEqual(cfg.layers.map((l) => l.name), ['ui', 'app', 'domain']);
  assert.deepEqual(cfg.allow, [{ from: 'ui', to: ['app'] }, { from: 'app', to: ['domain'] }, { from: 'domain', to: [] }], 'ui may not use domain directly: the code never does');
  assert.deepEqual(mineLayers(index, true), [], 'not suggested when design.yml has layers');
  edges.push(...Array.from({ length: 5 }, () => ({ from: 'src/domain/f0.ts', to: 'src/ui/f0.ts', relation: 'imports', confidence: 'typed', count: 1 })));
  assert.deepEqual(mineLayers({ nodes, edges } as unknown as CodeAtlasIndex, false), [], 'a cycle between folders: no clean order to suggest');
});

test('rule self-test: a rule must flag its bad example and not its good one', () => {
  /** A console.log rule with these examples. */
  const rule = (bad: string, good: string) => `id: no-console\nlanguage: TypeScript\nseverity: warning\nmessage: x\nrule:\n  pattern: console.log($X)\nexamples:\n  bad: ${JSON.stringify(bad)}\n  good: ${JSON.stringify(good)}\n`;
  assert.deepEqual(selfTest(rule('console.log(1)', 'logger.info(1)')), []);
  assert.match(selfTest(rule('logger.info(1)', 'logger.info(2)')).join(), /does not flag its examples.bad/);
  assert.match(selfTest(rule('console.log(1)', 'console.log(2)')).join(), /flags its examples.good/);
  assert.deepEqual(selfTest('id: x\nlanguage: TypeScript\nrule:\n  pattern: a\n'), [], 'no examples: nothing to test');
});

test('adopt: a mined rule is written to codeatlas/rules/ with the chosen severity, and not suggested again', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-disc-rule-'));
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-disc-state-'));
  const index = namedIndex('a.ts', 'TypeScript', Array.from({ length: 30 }, (_, i) => ({ name: `loadItem${i}`, kind: 'method' })));
  const r = discover(root, index, { stateDir });
  const c = r.candidates.find((x) => x.proposal.ruleId === 'convention-method-names-typescript')!;
  const res = adopt(root, [c.id], { [c.id]: { severity: 'warning' } });
  assert.deepEqual(res.written, ['codeatlas/rules/convention-method-names-typescript.yml']);
  assert.match(fs.readFileSync(path.join(root, res.written[0]), 'utf8'), /^severity: warning$/m);
  assert.ok(!discover(root, index, { stateDir }).candidates.some((x) => x.id === c.id), 'a convention already written as a project rule is not suggested again');
});
