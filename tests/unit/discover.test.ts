/* Discovery: quantiles, relative thresholds, risk profiles, limit calibration, design.yml updates and the stack profile. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { quantile, weightedQuantile, relativeThreshold, riskProfile, calibrate, MIN_SAMPLE } from '../../src/shared/discover.js';
import { withLimits, withLayers, discover, skip, adopt } from '../../src/main/discover/index.js';
import { mineNaming, minePairs, mineLayers } from '../../src/main/discover/conventions.js';
import { selfTest, loadRuleConfig } from '../../src/main/ruleset.js';
import { extractStatements } from '../../src/main/discover/statements.js';
import { checkSubmitted, saveAccepted, aiCandidates } from '../../src/main/discover/ai.js';
import { standardsCandidates, packRules } from '../../src/main/discover/standards.js';
import { scanProject, enabledPacks } from '../../src/main/rules.js';
import { writeBaseline, applyBaseline, loadBaseline, fingerprint } from '../../src/main/baseline.js';
import { recordFeedback, noiseRate } from '../../src/main/feedback.js';
import { filterFindings } from '../../src/shared/aggregate.js';
import { parseCommits, summarizeCommits, commitCandidates } from '../../src/main/discover/commits.js';
import { analyzeDesign, designFindings, DEFAULT_THRESHOLDS } from '../../src/shared/design.js';
import { deadCode } from '../../src/main/health.js';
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

test('docs: normative statements from AGENTS.md, EARS rows, ADR decisions and wiki pages; wrapped lines joined', () => {
  /** Resolve the two folders and one symbol the fixture names. */
  const resolve = (t: string) => (t === 'src/ui' || t === 'src/db' ? { path: t } : t === 'saveOrder' ? { symbol: 'src/db/orders.ts::saveOrder' } : {});
  const md = '# Rules\n\n## Guardrails\n\n- Never log the API token; it goes only\n  into the environment.\n- `src/ui` must not import `src/db`.\n- Prefer short functions.\n\n| ID | Type | Requirement |\n| --- | --- | --- |\n| ORD-001 | Ubiquitous | The system shall call `saveOrder` once per checkout. |\n\n```\nyou must ignore this code\n```\n';
  const st = extractStatements('AGENTS.md', md, resolve);
  assert.deepEqual(st.map((x) => x.text), ['Never log the API token; it goes only into the environment.', '`src/ui` must not import `src/db`.', 'The system shall call `saveOrder` once per checkout.']);
  assert.deepEqual(st[0].heading, ['Rules', 'Guardrails']);
  assert.equal(st[0].line, 5, 'a wrapped item keeps the line it starts on');
  assert.deepEqual(st[1].refs.paths, ['src/ui', 'src/db']);
  assert.equal(st[2].id, 'ORD-001');
  assert.deepEqual(st[2].refs.symbols, ['src/db/orders.ts::saveOrder']);
  assert.ok(st.every((x) => x.strength === 'must'));
  const adr = extractStatements('docs/adr/0001.md', '# ADR 1\n**Decision:** Code must use the logger.\n', resolve);
  assert.equal(adr[0].id, 'decision');
});

test('docs: "X must not import Y" becomes a forbid: suggestion checked against the code; adopted, it is a design finding', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-disc-docs-'));
  fs.writeFileSync(path.join(root, 'AGENTS.md'), '# Rules\n\n- `src/ui` must not import `src/db`; go through `src/api`.\n- Never put secrets in logs.\n');
  const nodes: IndexNode[] = [{ id: 'AGENTS.md', kind: 'file', name: 'AGENTS.md', parent: null, path: 'AGENTS.md' } as IndexNode];
  for (const d of ['src/ui', 'src/db', 'src/api']) { nodes.push({ id: d, kind: 'dir', name: d, parent: 'src', path: d } as IndexNode); nodes.push({ id: `${d}/a.ts`, kind: 'file', name: 'a.ts', parent: d, path: `${d}/a.ts`, language: 'TypeScript' } as IndexNode); }
  const edges = [{ from: 'src/ui/a.ts', to: 'src/db/a.ts', relation: 'imports', confidence: 'typed', count: 1, line: 3 }, { from: 'src/ui/a.ts', to: 'src/api/a.ts', relation: 'imports', confidence: 'typed', count: 1 }];
  const index = { format: 'codeatlas.index/v1', meta: {}, nodes, edges, findings: [] } as unknown as CodeAtlasIndex;
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-disc-state-'));
  const r = discover(root, index, { stateDir, noHistory: true });
  assert.equal(r.docs!.files, 1);
  const f = r.candidates.find((c) => c.kind === 'forbid')!;
  assert.ok(f, r.candidates.map((c) => c.id).join());
  assert.equal(f.title, 'src/ui must not depend on src/db');
  assert.equal(f.preview!.matches, 1);
  assert.deepEqual(f.cites![0], { file: 'AGENTS.md', line: 3, text: '`src/ui` must not import `src/db`; go through `src/api`.' });
  assert.ok(r.candidates.some((c) => c.kind === 'statement' && /secrets/.test(c.title)), 'a guardrail without code names is listed as stated but not enforced');
  assert.ok(r.notes.some((n) => /No docs wiki/.test(n)));
  adopt(root, [f.id]);
  const cfg = parseDesignConfig(fs.readFileSync(path.join(root, 'codeatlas/design.yml'), 'utf8'));
  assert.deepEqual(cfg.forbid!.map((x) => [x.from, x.to]), [[['src/ui/**'], ['src/db/**']]]);
  const rep = analyzeDesign(index, cfg);
  assert.deepEqual(rep.forbidden.map((x) => [x.from, x.to]), [['src/ui/a.ts', 'src/db/a.ts']]);
  assert.ok(designFindings(rep, index).some((x) => x.rule === 'design-forbidden' && /AGENTS\.md:3/.test(x.note || '')));
  assert.ok(!discover(root, index, { stateDir, noHistory: true }).candidates.some((c) => c.kind === 'forbid'), 'an adopted forbid is not suggested again');
});

test('commits: the dominant message shape, fixes and reverts; the convention is written to rules.yml', () => {
  /** A git log of n commits with these subjects. */
  const log = (n: number, subj: (i: number) => string) => Array.from({ length: n }, (_, i) => `\u001e${'a'.repeat(7)}${i}\u001f${subj(i)}\u001f${1700000000 + i}\nsrc/f${i % 3}.ts\n`).join('');
  const conv = summarizeCommits(parseCommits(log(30, (i) => (i === 7 ? 'wip' : i % 5 === 0 ? `fix(core): bug ${i}` : `feat: thing ${i}`))));
  assert.equal(conv.shape!.name, 'Conventional Commits');
  assert.deepEqual(conv.outliers, ['wip']);
  assert.ok(conv.fixes >= 6 && conv.fixFiles[0].fixes >= 2);
  const area = summarizeCommits(parseCommits(log(25, (i) => `Graph: change ${i}`)));
  assert.equal(area.shape!.name, 'Area: summary');
  assert.equal(summarizeCommits(parseCommits(log(25, (i) => (i % 2 ? `Graph: x ${i}` : `misc ${i}`)))).shape, undefined, 'no shape at half the commits');
  assert.equal(summarizeCommits(parseCommits(log(10, () => 'feat: x'))).shape, undefined, 'too few commits');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-disc-commit-'));
  const [c] = commitCandidates(area);
  assert.equal(c.kind, 'commit');
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-disc-state-'));
  discover(root, { nodes: [], edges: [] } as unknown as CodeAtlasIndex, { stateDir, noHistory: true }, [c]);
  assert.deepEqual(adopt(root, [c.id]).written, ['codeatlas/rules.yml']);
  assert.equal(loadRuleConfig(root).commitMessage!.name, 'Area: summary');
  assert.deepEqual(commitCandidates(area, loadRuleConfig(root).commitMessage!.pattern), [], 'not suggested again once adopted');
});

test('assistant rules: accepted only when they pass their examples, run on the code and are not noise', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-disc-ai-'));
  fs.mkdirSync(path.join(root, 'src'));
  fs.writeFileSync(path.join(root, 'src', 'a.ts'), 'export function f(): void {\n  console.log("x");\n}\n');
  /** A no-console rule with extra YAML and these examples. */
  const rule = (extra: string, ex = 'examples:\n  bad: "console.log(1)"\n  good: "logger.info(1)"\n') => `id: project-no-console\nlanguage: TypeScript\nseverity: warning\nmessage: Use the logger\nnote: AGENTS.md says so.\nrule:\n  pattern: console.log($$$A)\n${extra}metadata:\n  codeatlas: { kind: finding, category: project }\n${ex}`;
  const ok = await checkSubmitted(root, { yaml: rule(''), why: 'The docs say to use the logger.', source: 'docs', cites: [{ file: 'AGENTS.md', line: 3, text: 'Use the logger, never console.log.' }] }, 1);
  assert.deepEqual(ok, { ok: true, id: 'project-no-console', matches: 1, files: 1 });
  const noEx = await checkSubmitted(root, { yaml: rule('', ''), why: '', source: 'docs' }, 1);
  assert.ok(!noEx.ok && /examples.bad/.test(noEx.error));
  const wrong = await checkSubmitted(root, { yaml: rule('', 'examples:\n  bad: "logger.info(1)"\n  good: "logger.info(2)"\n'), why: '', source: 'docs' }, 1);
  assert.ok(!wrong.ok && /does not flag its examples.bad/.test(wrong.error));
  fs.writeFileSync(path.join(root, 'src', 'many.ts'), Array.from({ length: 60 }, (_, i) => `console.log(${i});`).join('\n'));
  const noisy = await checkSubmitted(root, { yaml: rule(''), why: '', source: 'stack' }, 2);
  assert.ok(!noisy.ok && /too many/.test(noisy.error));
  assert.ok((await checkSubmitted(root, { yaml: rule(''), why: '', source: 'stack', newCodeOnly: true }, 2)).ok, 'new code only: existing matches are not the point');
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-disc-out-'));
  saveAccepted(out, [{ yaml: rule(''), why: 'The docs say to use the logger.', source: 'docs', cites: [{ file: 'AGENTS.md', line: 3, text: 'Use the logger.' }], id: 'project-no-console', matches: 1, files: 1 }]);
  const [c] = aiCandidates(out);
  assert.deepEqual([c.id, c.source, c.kind, c.title, c.proposal.ruleId, c.cites![0].line], ['ai:project-no-console', 'ai', 'rule', 'Use the logger', 'project-no-console', 3]);
  assert.match(c.why, /from your docs/);
});

test('standards packs: off by default, previewed on the repository for its languages, turned on in rules.yml when adopted', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-disc-pack-'));
  fs.mkdirSync(path.join(root, 'src'));
  fs.writeFileSync(path.join(root, 'src', 'db.ts'), "const Sequelize = require('sequelize');\nexport const db = new Sequelize('database', 'username', 'password', {\nhost: 'localhost',\ndialect: 'postgres'\n});\n");
  assert.deepEqual(enabledPacks(root), [], 'off by default');
  assert.ok(!(await scanProject(root)).findings.some((f) => f.category === 'security'), 'an off pack does not run');
  const index = { nodes: [{ id: 'src/db.ts', kind: 'file', path: 'src/db.ts', name: 'db.ts', parent: 'src', language: 'TypeScript', fileMetrics: { loc: 5 } }], edges: [] } as unknown as CodeAtlasIndex;
  const [c] = await standardsCandidates(root, index, detectStack(root, index));
  assert.ok(c && c.kind === 'pack' && c.proposal.pack === 'security', 'the security pack is suggested for TypeScript');
  assert.match(c.title, /Security rules for TypeScript/);
  assert.ok(c.preview!.matches >= 1 && /node-sequelize-hardcoded-secret/.test(c.preview!.sample[0].text!));
  assert.ok(c.standards!.cwe!.length && c.standards!.owasp!.some((o) => /2025/.test(o)), 'tagged with CWE ids and OWASP Top 10:2025 categories');
  assert.ok(packRules('security').length > 100, 'the vendored pack');
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-disc-state-'));
  discover(root, index, { stateDir, noHistory: true }, [c]);
  assert.deepEqual(adopt(root, [c.id]).written, ['codeatlas/rules.yml']);
  assert.deepEqual(enabledPacks(root), ['security']);
  const after = await scanProject(root);
  assert.ok(after.findings.some((f) => f.rule === 'node-sequelize-hardcoded-secret-argument-typescript' && f.category === 'security'), 'once on, its rules run on every scan');
  assert.deepEqual(await standardsCandidates(root, index, detectStack(root, index)), [], 'an enabled pack is not suggested again');
});

test('baseline: fingerprints survive moved lines; baselined findings are marked; a rule-scoped baseline keeps the others', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-baseline-'));
  fs.writeFileSync(path.join(root, 'a.ts'), 'function f() {\n  console.log(1);\n}\n');
  const f = { rule: 'no-console', file: 'a.ts', line: 2, endLine: 2, severity: 'warning', message: 'x', node: 'a.ts::f' } as const;
  const index = { nodes: [], edges: [], findings: [{ ...f }, { ...f, rule: 'other', line: 1 }] } as unknown as CodeAtlasIndex;
  const w = writeBaseline(root, index, ['no-console']);
  assert.deepEqual([w.file, w.added, w.total], ['codeatlas/baseline.json', 1, 1]);
  // two lines added above: the same finding moves to line 4 and keeps its fingerprint
  fs.writeFileSync(path.join(root, 'a.ts'), '// header\n\nfunction f() {\n  console.log(1);\n}\n');
  const moved = { nodes: [], edges: [], findings: [{ ...f, line: 4 }, { ...f, line: 5, message: 'new one' }, { ...f, rule: 'other', line: 3 }] } as unknown as CodeAtlasIndex;
  fs.appendFileSync(path.join(root, 'a.ts'), '  console.log(2);\n');
  assert.equal(applyBaseline(moved, root), 1);
  assert.deepEqual(moved.findings!.map((x) => !!x.baselined), [true, false, false], 'the old finding is baselined; a new one and other rules are not');
  assert.equal(fingerprint({ rule: 'r@TypeScript', file: 'a', node: 'x::f' }, '  a  b '), fingerprint({ rule: 'r', file: 'a', node: 'y::f' }, 'a b'), 'language suffix, parent path and whitespace do not change it');
  writeBaseline(root, moved, null);
  assert.equal(loadBaseline(root).findings.length, 3, 'all current findings');
  assert.equal(applyBaseline(moved, root), 3);
  assert.equal(filterFindings(moved.findings, {}).length, 0, 'baselined findings are hidden by default');
  assert.equal(filterFindings(moved.findings, { showBaselined: true }).length, 3);
});

test('feedback: dismissals and fixes per rule give a noise rate once there are enough', () => {
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-fb-'));
  const root = '/repo/x';
  recordFeedback(stateDir, root, { fixed: { 'r@TypeScript': 3 } });
  let fb = recordFeedback(stateDir, root, { dismiss: { rule: 'r', fp: 'aa' } });
  assert.deepEqual(fb.rules.r, { fixed: 3, dismissed: 1 });
  assert.equal(noiseRate(fb.rules.r), null, 'fewer than 5 events: no rate yet');
  fb = recordFeedback(stateDir, root, { dismiss: { rule: 'r', fp: 'bb' } });
  assert.equal(noiseRate(fb.rules.r), 0.4);
  recordFeedback(stateDir, root, { dismiss: { rule: 'r', fp: 'bb' } });
  fb = recordFeedback(stateDir, root, { undismiss: { rule: 'r', fp: 'aa' } });
  assert.deepEqual([fb.rules.r.dismissed, fb.dismissed], [1, ['bb']], 'dismissing twice counts once; taking it back uncounts');
  assert.deepEqual(filterFindings([{ rule: 'r', fp: 'bb' } as never, { rule: 'r', fp: 'cc' } as never], { dismissed: new Set(fb.dismissed) }).map((x: { fp?: string }) => x.fp), ['cc']);
});

test('a false positive is hidden, kept with its code and reason, counted against the rule, and can be taken back', () => {
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-fp-'));
  const root = '/repo/y';
  let fb = recordFeedback(stateDir, root, { falsePositive: { rule: 'no-any@TypeScript', fp: 'f1', file: 'a.ts', line: 3, code: 'const x: any = y;', reason: 'typed at the boundary' } });
  assert.deepEqual(fb.dismissed, ['f1'], 'hidden like a dismissed finding');
  assert.equal(fb.falsePositives.length, 1);
  assert.deepEqual([fb.falsePositives[0].rule, fb.falsePositives[0].code, fb.falsePositives[0].reason], ['no-any', 'const x: any = y;', 'typed at the boundary']);
  assert.deepEqual([fb.rules['no-any'].dismissed, fb.rules['no-any'].falsePositive], [1, 1]);
  fb = recordFeedback(stateDir, root, { falsePositive: { rule: 'no-any', fp: 'f1', file: 'a.ts', line: 3, code: '', reason: '' } });
  assert.equal(fb.falsePositives.length, 1, 'marking twice keeps one');
  fb = recordFeedback(stateDir, root, { undismiss: { rule: 'no-any', fp: 'f1' } });
  assert.deepEqual([fb.dismissed, fb.falsePositives.length, fb.rules['no-any'].falsePositive], [[], 0, 0], 'taking it back removes it');
});

test('adopt for new code only names the rules to baseline', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-disc-nco-'));
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-disc-state-'));
  const r = discover(root, indexOf(100, (i) => (i < 70 ? 5 : 12 + i % 20)), { stateDir, noHistory: true });
  const gate = r.candidates.find((c) => c.id.startsWith('limit:cyclomatic:'))!;
  assert.ok(gate.newCodeOnly);
  assert.deepEqual(adopt(root, [gate.id]).baseline, ['health-complexity']);
});

test('dead code: only private / unexported functions nothing refers to; exported, used and entry points are not', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-dead-'));
  const files: Record<string, string> = {
    'a.ts': 'function unusedHelper() { return 1; }\nfunction usedByName() { return 2; }\nexport function api() { return [1].map(usedByName); }\nexport function exportedButUnused() {}\n',
    'm.py': 'def _private_unused():\n    pass\n\ndef _private_used():\n    pass\n\ndef public():\n    _private_used()\n',
    'g/x.go': 'package g\n\nfunc helper() {}\nfunc other() {}\n', 'g/y.go': 'package g\n\nfunc Use() { other() }\n',
  };
  for (const [f, t] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true }); fs.writeFileSync(path.join(root, f), t); }
  /** A function node in a file. */
  const fn = (file: string, name: string, lang: string): IndexNode => ({ id: `${file}::${name}`, kind: 'function', name, parent: file, path: file, line: 1, signature: `function ${name}()` } as IndexNode);
  const nodes = [
    ...Object.keys(files).map((f) => ({ id: f, kind: 'file', name: f, parent: null, path: f, language: f.endsWith('.ts') ? 'TypeScript' : f.endsWith('.py') ? 'Python' : 'Go' } as IndexNode)),
    fn('a.ts', 'unusedHelper', 'TypeScript'), fn('a.ts', 'usedByName', 'TypeScript'), fn('a.ts', 'api', 'TypeScript'), fn('a.ts', 'exportedButUnused', 'TypeScript'),
    fn('m.py', '_private_unused', 'Python'), fn('m.py', '_private_used', 'Python'), fn('m.py', 'public', 'Python'),
    fn('g/x.go', 'helper', 'Go'), fn('g/x.go', 'other', 'Go'), fn('g/y.go', 'Use', 'Go'), fn('g/y.go', 'main', 'Go'),
  ];
  const edges = [{ from: 'm.py::public', to: 'm.py::_private_used', relation: 'calls', confidence: 'typed', count: 1 }];
  const dead = deadCode({ nodes, edges } as unknown as CodeAtlasIndex, root).map((n) => n.id).sort();
  assert.deepEqual(dead, ['a.ts::unusedHelper', 'g/x.go::helper', 'm.py::_private_unused']);
});

test('layer skip: with 3+ layers in order, a dependency over the layer in between is reported (not when allow lists it)', () => {
  const nodes: IndexNode[] = [];
  for (const d of ['ui', 'app', 'domain']) { nodes.push({ id: d, kind: 'dir', name: d, parent: null, path: d } as IndexNode); nodes.push({ id: `${d}/a.ts`, kind: 'file', name: 'a.ts', parent: d, path: `${d}/a.ts`, language: 'TypeScript' } as IndexNode); }
  const index = { nodes, edges: [{ from: 'ui/a.ts', to: 'domain/a.ts', relation: 'imports', confidence: 'typed', count: 1 }, { from: 'ui/a.ts', to: 'app/a.ts', relation: 'imports', confidence: 'typed', count: 1 }], findings: [] } as unknown as CodeAtlasIndex;
  const layers = [{ name: 'ui', paths: ['ui/**'] }, { name: 'app', paths: ['app/**'] }, { name: 'domain', paths: ['domain/**'] }];
  const rep = analyzeDesign(index, { layers, thresholds: DEFAULT_THRESHOLDS, ignore: [] });
  assert.deepEqual(rep.layerSkips.map((v) => [v.fromLayer, v.toLayer]), [['ui', 'domain']]);
  assert.deepEqual(rep.violations, [], 'the order allows it: not a violation');
  assert.ok(designFindings(rep, index).some((f) => f.rule === 'design-layer-skip' && f.severity === 'info'));
  assert.deepEqual(analyzeDesign(index, { layers, allow: [{ from: 'ui', to: ['app', 'domain'] }], thresholds: DEFAULT_THRESHOLDS, ignore: [] }).layerSkips, [], 'listed in allow: intended');
});
