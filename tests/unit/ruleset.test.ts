/*
 * Rule set tests: every bundled finding rule flags its `bad` example and not
 * its `good` one (npm run rules:check), every rule pack produces findings on
 * the sample project, the index is rebuilt when rules change, and project
 * overrides, disables and severity overrides work.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import YAML from 'yaml';
import { scanProject } from '../../src/main/rules.js';
import { indexProject } from '../../src/main/indexer/project.js';
import { APP_ROOT, SAMPLE_REPO } from '../../src/main/paths.js';
import * as store from '../../src/main/store.js';
import * as ruleset from '../../src/main/ruleset.js';

/** File extension for a rule language. */
const EXT: Record<string, string> = { TypeScript: 'ts', Tsx: 'tsx', JavaScript: 'js', Python: 'py', Go: 'go', Java: 'java', Kotlin: 'kt', CSharp: 'cs', Rust: 'rs', Ruby: 'rb', Php: 'php', C: 'c', Cpp: 'cpp', Swift: 'swift', Scala: 'scala', Html: 'html' };

/** A fresh temp folder with files. */
function tmp(files: Record<string, string>, prefix = 'atlas-ruleset-'): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  for (const [rel, body] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), body);
  }
  return dir;
}

/** Every finding rule shipped in rules/docs, rules/design and the standards packs (rules/standards/<pack>). */
function bundledFindingRules(): { id: string; lang: string; examples?: { bad?: string; good?: string }; file: string }[] {
  const out: { id: string; lang: string; examples?: { bad?: string; good?: string }; file: string }[] = [];
  const packs = fs.existsSync(path.join(APP_ROOT, 'rules', 'standards')) ? fs.readdirSync(path.join(APP_ROOT, 'rules', 'standards')).map((p) => `standards/${p}`) : [];
  for (const dir of ['docs', 'design', ...packs]) {
    for (const f of fs.readdirSync(path.join(APP_ROOT, 'rules', dir)).filter((x) => x.endsWith('.yml'))) {
      for (const d of YAML.parseAllDocuments(fs.readFileSync(path.join(APP_ROOT, 'rules', dir, f), 'utf8'))) {
        const r = d.toJS() as { id?: string; language?: string; languages?: string[]; examples?: { bad?: string; good?: string } } | null;
        if (!r || !r.id) continue;
        out.push({ id: r.id, lang: (r.languages && r.languages[0]) || r.language || '', examples: r.examples, file: `${dir}/${f}` });
      }
    }
  }
  return out;
}

test('every bundled finding rule flags its bad example and not its good one', async () => {
  const rules = bundledFindingRules();
  assert.ok(rules.length >= 20, `expected the bundled packs, got ${rules.length}`);
  const missing = rules.filter((r) => !r.examples || !r.examples.bad || !r.examples.good).map((r) => `${r.file}: ${r.id}`);
  assert.deepEqual(missing, [], 'every finding rule needs examples.bad and examples.good');
  const files: Record<string, string> = {};
  for (const r of rules) {
    const ext = EXT[r.lang];
    assert.ok(ext, `no extension for ${r.lang}`);
    files[`bad/${r.id}.${ext}`] = r.examples!.bad!;
    files[`good/${r.id}.${ext}`] = r.examples!.good!;
  }
  // the standards packs are off by default: turn them all on for the check
  files['codeatlas/rules.yml'] = `enable: [${fs.existsSync(path.join(APP_ROOT, 'rules', 'standards')) ? fs.readdirSync(path.join(APP_ROOT, 'rules', 'standards')).join(', ') : ''}]\n`;
  const dir = tmp(files);
  const scan = await scanProject(dir);
  assert.deepEqual(scan.errors, [], 'no rule errors');
  const problems: string[] = [];
  for (const r of rules) {
    const bad = scan.findings.filter((f) => f.rule === r.id && f.file.startsWith(`bad/${r.id}.`)).length;
    const good = scan.findings.filter((f) => f.rule === r.id && f.file.startsWith(`good/${r.id}.`)).length;
    if (!bad) problems.push(`${r.id}: does not flag its bad example`);
    if (good) problems.push(`${r.id}: flags its good example`);
  }
  assert.deepEqual(problems, []);
});

test('every rule pack produces findings on the sample project', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-sample-'));
  fs.cpSync(SAMPLE_REPO, dir, { recursive: true });
  const index = await indexProject(dir);
  const cat = new Set((index.findings || []).map((f) => f.category || 'rules'));
  for (const c of ['docs', 'design', 'rules']) assert.ok(cat.has(c), `category ${c} has findings (got ${[...cat].join(', ')})`);
  assert.ok((index.findings || []).some((f) => ruleset.BUILTIN_CHECKS.some((b) => b.id === f.rule)), 'built-in checks produce findings');
  assert.ok((index.sites || []).length > 0, 'link rules find routes and clients');
  const rules = index.rules || [];
  assert.ok(rules.length > 20, 'rules are recorded on the index');
  assert.equal(rules.filter((r) => r.matches > 0).length >= 5, true);
});

test('sync re-indexes when rules change, even without file changes', async () => {
  const cache = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-cache-'));
  const prev = process.env.CODEATLAS_CACHE_DIR;
  process.env.CODEATLAS_CACHE_DIR = cache;
  try {
    const repo = tmp({ 'src/a.ts': '/* A. */\nimport x from "x";\n/** One. */\nexport function one() { return x; }\n' });
    const extra = tmp({ 'extra.yml': 'id: no-x\nlanguage: TypeScript\nseverity: warning\nmessage: x used\nrule:\n  pattern: return x\n' });
    const first = await store.sync(repo, { rulesDirs: [extra] });
    assert.equal(first.why, 'first');
    assert.equal((await store.sync(repo, { rulesDirs: [extra] })).changed, false, 'clean when nothing changed');
    fs.writeFileSync(path.join(extra, 'extra.yml'), 'id: no-x\nlanguage: TypeScript\nseverity: error\nmessage: x used\nrule:\n  pattern: return x\n');
    const again = await store.sync(repo, { rulesDirs: [extra] });
    assert.equal(again.changed, true);
    assert.equal(again.why, 'rules');
    assert.equal(again.index!.findings!.find((f) => f.rule === 'no-x')!.severity, 'error');
  } finally {
    if (prev === undefined) delete process.env.CODEATLAS_CACHE_DIR; else process.env.CODEATLAS_CACHE_DIR = prev;
  }
});

test('rules key covers bundled rules, project rules and the rule config', () => {
  const repo = tmp({ 'a.ts': '' });
  const k0 = store.rulesKey(repo);
  fs.mkdirSync(path.join(repo, 'codeatlas'));
  fs.writeFileSync(path.join(repo, 'codeatlas', 'rules.yml'), 'disabled: [design-any-type]\n');
  const k1 = store.rulesKey(repo);
  assert.notEqual(k0, k1);
  fs.writeFileSync(path.join(repo, 'codeatlas', 'design.yml'), 'thresholds: { params: 3 }\n');
  assert.notEqual(store.rulesKey(repo), k1);
  assert.match(store.engineKey(), /^[0-9a-f]{16}$/);
});

test('a project rule overrides a default rule; disable and severity overrides apply', async () => {
  const repo = tmp({ 'src/a.ts': '/* A. */\nimport x from "x";\n/** V. */\nexport const value: any = x;\n/** C. */\nexport let count = 0;\n/** N. */\nexport const n = a ? 1 : b ? 2 : 3;\n' });
  const base = await indexProject(repo);
  assert.ok(base.findings!.some((f) => f.rule === 'design-any-type'));
  assert.ok(base.findings!.some((f) => f.rule === 'design-mutable-export'));

  // Customize copies the default rule (same id) into codeatlas/rules/.
  const rel = ruleset.customizeRule(repo, 'design-any-type');
  assert.equal(rel, 'codeatlas/rules/design-any-type.yml');
  assert.throws(() => ruleset.customizeRule(repo, 'design-any-type'), /exists/);
  const list = ruleset.listRules(repo);
  const proj = list.find((r) => r.id === 'design-any-type' && r.origin === 'project')!;
  assert.ok(proj.overrides && proj.editable);
  assert.ok(list.find((r) => r.id === 'design-any-type' && r.origin === 'default')!.overridden);
  ruleset.writeProjectRule(repo, 'design-any-type', proj.yaml.replace(/severity: info/, 'severity: error'));
  let idx = await indexProject(repo);
  assert.equal(idx.findings!.filter((f) => f.rule === 'design-any-type').length, 1, 'the project copy runs instead of the default (no duplicate)');
  assert.equal(idx.findings!.find((f) => f.rule === 'design-any-type')!.severity, 'error');

  // Disable a default rule and a built-in check; override a severity.
  ruleset.setRuleConfig(repo, { id: 'design-mutable-export', disabled: true });
  ruleset.setRuleConfig(repo, { id: 'design-nested-ternary', severity: 'warning' });
  ruleset.setRuleConfig(repo, { id: 'docs-folder-missing', disabled: true });
  idx = await indexProject(repo);
  assert.ok(!idx.findings!.some((f) => f.rule === 'design-mutable-export'));
  assert.ok(!idx.findings!.some((f) => f.rule === 'docs-folder-missing'));
  assert.equal(idx.findings!.find((f) => f.rule === 'design-nested-ternary')!.severity, 'warning');
  const cfg = ruleset.loadRuleConfig(repo);
  assert.deepEqual(cfg.disabled.sort(), ['design-mutable-export', 'docs-folder-missing']);
  assert.ok(ruleset.listRules(repo).find((r) => r.id === 'design-mutable-export')!.disabled);

  // Turn it on again, reset the severity, delete the override: back to defaults; rules.yml goes away.
  ruleset.setRuleConfig(repo, { id: 'design-mutable-export', disabled: false });
  ruleset.setRuleConfig(repo, { id: 'docs-folder-missing', disabled: false });
  ruleset.setRuleConfig(repo, { id: 'design-nested-ternary', severity: null });
  assert.ok(!fs.existsSync(path.join(repo, ruleset.RULES_CONFIG)));
  ruleset.deleteProjectRule(repo, 'design-any-type');
  idx = await indexProject(repo);
  assert.equal(idx.findings!.find((f) => f.rule === 'design-any-type')!.severity, 'info');
});

test('rule YAML is checked before it is written', () => {
  const repo = tmp({ 'a.ts': '' });
  assert.throws(() => ruleset.checkRuleYaml('id: x\nlanguage: TypeScript\n'), /rule: block/);
  assert.throws(() => ruleset.checkRuleYaml('language: TypeScript\nrule: { pattern: a }\n'), /id/);
  assert.throws(() => ruleset.checkRuleYaml('id: x\nrule: { pattern: a }\n'), /language/);
  assert.throws(() => ruleset.checkRuleYaml('id: x\nlanguage: TypeScript\nrule: { pattern: a }\n---\nid: y\nlanguage: TypeScript\nrule: { pattern: b }\n'), /one rule/);
  assert.throws(() => ruleset.writeProjectRule(repo, 'x', 'id: y\nlanguage: TypeScript\nrule: { pattern: a }\n'), /must stay/);
  assert.equal(ruleset.writeProjectRule(repo, 'x', 'id: x\nlanguage: TypeScript\nrule: { pattern: a }\n'), 'codeatlas/rules/x.yml');
  assert.ok(ruleset.listRules(repo).some((r) => r.id === 'x' && r.origin === 'project' && !r.overrides));
});

test('a rule for several languages is checked once per language', async () => {
  const { validateQuery } = await import('../../src/main/query.js');
  const repo = tmp({ 'a.ts': 'const s = a ? 1 : b ? 2 : 3;\n', 'b.py': 'x = 1\n' });
  const yaml = ruleset.listRules(repo).find((r) => r.id === 'design-nested-ternary')!.yaml;
  const r = await validateQuery(repo, { kind: 'rule', rule: yaml, explanation: 'x' });
  assert.ok(r.ok, JSON.stringify(r));
  assert.equal(r.ok && r.matches, 1);
});
