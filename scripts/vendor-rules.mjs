#!/usr/bin/env node
// Vendor the community security rules (coderabbitai/ast-grep-essentials, Apache-2.0) into
// rules/standards/security/: one file per language, each rule tagged with its CWE ids and the
// OWASP Top 10:2025 categories they map to, with examples.bad / examples.good taken from the
// upstream tests. Every rule is then run on its own examples (the same check as rules:check)
// and dropped when it does not flag the bad one or flags the good one.
//
// Usage: npm run build && node scripts/vendor-rules.mjs <checkout of ast-grep-essentials>
// The checkout should be at PINNED (below); the commit is recorded in the pack's README.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import YAML from 'yaml';

const PINNED = '73120109bf45c284d0cd8a37bdd7082e80e92e87';
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const require = createRequire(import.meta.url);
const OUT = path.join(ROOT, 'rules', 'standards', 'security');

/** Upstream language folder → ast-grep language name and file extension. */
const LANGS = {
  typescript: ['TypeScript', 'ts'], javascript: ['JavaScript', 'js'], python: ['Python', 'py'], go: ['Go', 'go'], java: ['Java', 'java'],
  kotlin: ['Kotlin', 'kt'], csharp: ['CSharp', 'cs'], rust: ['Rust', 'rs'], ruby: ['Ruby', 'rb'], php: ['Php', 'php'],
  c: ['C', 'c'], cpp: ['Cpp', 'cpp'], swift: ['Swift', 'swift'], scala: ['Scala', 'scala'], html: ['Html', 'html'],
};

/** CWE → OWASP Top 10:2025 category (the categories' main CWEs; others are left untagged). */
const OWASP = {};
/** Map these CWE ids to an OWASP Top 10:2025 category. */
const put = (cat, cwes) => { for (const c of cwes) OWASP[c] = cat; };
put('A01:2025 Broken Access Control', [22, 23, 35, 59, 200, 201, 219, 264, 275, 276, 284, 285, 352, 359, 377, 402, 425, 441, 497, 538, 540, 548, 552, 566, 601, 639, 651, 668, 706, 862, 863, 913, 918, 922, 1275]);
put('A02:2025 Security Misconfiguration', [2, 5, 11, 13, 15, 16, 260, 315, 520, 526, 537, 541, 547, 611, 614, 756, 776, 942, 1004, 1032, 1174]);
put('A03:2025 Software Supply Chain Failures', [1035, 1104, 1329, 1357, 1395]);
put('A04:2025 Cryptographic Failures', [261, 296, 310, 319, 321, 322, 323, 324, 325, 326, 327, 328, 329, 330, 331, 335, 336, 337, 338, 340, 347, 523, 720, 757, 759, 760, 780, 818, 916]);
put('A05:2025 Injection', [20, 74, 75, 77, 78, 79, 80, 83, 87, 88, 89, 90, 91, 93, 94, 95, 96, 97, 98, 99, 113, 116, 138, 184, 470, 471, 564, 610, 643, 644, 652, 917, 1236, 1336]);
put('A07:2025 Authentication Failures', [255, 259, 287, 288, 290, 294, 295, 297, 300, 302, 304, 306, 307, 346, 384, 521, 613, 620, 640, 798, 940, 1216]);
put('A08:2025 Software or Data Integrity Failures', [345, 353, 426, 494, 502, 565, 784, 829, 830, 915]);
put('A09:2025 Security Logging and Alerting Failures', [117, 223, 532, 778]);
put('A10:2025 Mishandling of Exceptional Conditions', [209, 215, 234, 235, 248, 252, 274, 280, 369, 390, 391, 394, 396, 397, 460, 476, 478, 484, 550, 636, 703, 754, 755, 756]);

const src = path.resolve(process.argv[2] || '');
if (!process.argv[2] || !fs.existsSync(path.join(src, 'rules'))) { console.error('usage: node scripts/vendor-rules.mjs <ast-grep-essentials checkout>'); process.exit(2); }
let commit = '';
try { commit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: src, encoding: 'utf8' }).trim(); } catch { commit = 'unknown'; }
if (commit !== PINNED) console.warn(`warning: checkout is at ${commit}, pinned is ${PINNED}`);

/** Every YAML file under a folder. */
const walk = (d) => fs.existsSync(d) ? fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? walk(path.join(d, e.name)) : /\.ya?ml$/.test(e.name) ? [path.join(d, e.name)] : []) : [];

const byLang = new Map();
let read = 0, noTest = 0;
for (const [dir, [lang]] of Object.entries(LANGS)) {
  for (const file of walk(path.join(src, 'rules', dir))) {
    const rule = YAML.parse(fs.readFileSync(file, 'utf8'));
    if (!rule || !rule.id || !rule.rule) continue;
    read++;
    const testFile = [`${rule.id}-test.yml`, `${rule.id}.yml`].map((f) => path.join(src, 'tests', dir, f)).find((f) => fs.existsSync(f));
    const test = testFile ? YAML.parse(fs.readFileSync(testFile, 'utf8')) : null;
    const bad = test && Array.isArray(test.invalid) && test.invalid[0], good = test && Array.isArray(test.valid) && test.valid[0];
    if (!bad || !good) { noTest++; continue; }
    const text = `${rule.message || ''} ${rule.note || ''}`;
    const cwe = [...new Set([...text.matchAll(/CWE-(\d+)/g)].map((m) => Number(m[1])))];
    const owasp = [...new Set(cwe.map((c) => OWASP[c]).filter(Boolean))];
    delete rule['ast-grep-essentials'];
    // Newer ast-grep reserves characters in utility ids (e.g. PATTERN_require("x")): rename them and their `matches:` uses.
    if (rule.utils && typeof rule.utils === 'object') {
      const ren = new Map();
      let n = 0;
      for (const k of Object.keys(rule.utils)) if (/[^A-Za-z0-9_-]/.test(k)) ren.set(k, `${k.replace(/[^A-Za-z0-9_-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 60) || 'util'}_${++n}`);
      if (ren.size) {
        /** Rename utility references in a rule tree. */
        const fix = (v) => Array.isArray(v) ? v.map(fix) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, k === 'matches' && typeof x === 'string' && ren.has(x) ? ren.get(x) : fix(x)])) : v;
        rule.utils = Object.fromEntries(Object.entries(rule.utils).map(([k, v]) => [ren.get(k) || k, fix(v)]));
        rule.rule = fix(rule.rule);
        if (rule.constraints) rule.constraints = fix(rule.constraints);
      }
    }
    const out = {
      id: rule.id, language: lang, severity: rule.severity === 'error' ? 'error' : rule.severity === 'info' || rule.severity === 'hint' ? rule.severity : 'warning',
      message: String(rule.message || rule.id).replace(/\s+/g, ' ').trim(), note: String(rule.note || '').trim(),
      ...(rule.utils ? { utils: rule.utils } : {}), rule: rule.rule, ...(rule.constraints ? { constraints: rule.constraints } : {}), ...(rule.transform ? { transform: rule.transform } : {}),
      metadata: { codeatlas: { kind: 'finding', category: 'security', pack: 'security', source: 'ast-grep-essentials', standards: { cwe: cwe.map((c) => `CWE-${c}`), owasp } } },
      examples: { bad: String(bad), good: String(good) },
    };
    if (!byLang.has(dir)) byLang.set(dir, []);
    byLang.get(dir).push(out);
  }
}

// Self-test: scan the examples with only these rules (via the app's scanner) and drop the failures.
const { scanProject, cliPath } = require(path.join(ROOT, 'dist', 'node', 'main', 'rules.js'));
const unparsable = new Set();
// Each rule on its own first: one the bundled ast-grep cannot parse would fail the whole scan.
{
  const one = fs.mkdtempSync(path.join(os.tmpdir(), 'vendor-one-'));
  fs.writeFileSync(path.join(one, 'x.txt'), '');
  for (const [, all] of byLang) for (const r of all) {
    const f = path.join(one, 'rule.yml');
    fs.writeFileSync(f, YAML.stringify({ ...r, examples: undefined, metadata: undefined }, { lineWidth: 0 }));
    try { execFileSync(cliPath(), ['scan', '--rule', f, '--json=compact', one], { stdio: ['ignore', 'pipe', 'pipe'], timeout: 20000 }); }
    catch (e) { const msg = String((e.stderr || '') + (e.stdout || '')); if (/Cannot parse rule|Fail to parse|not a valid|invalid/i.test(msg)) { if (process.env.DEBUG && !unparsable.size) console.error(r.id, msg.slice(0, 1200)); unparsable.add(r.id); } }
  }
}
let scan;
// Rules our ast-grep cannot parse make the whole scan fail: drop them and scan again.
for (let round = 0; round < 6; round++) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vendor-rules-'));
  const rulesDir = path.join(tmp, 'rules');
  fs.mkdirSync(rulesDir, { recursive: true });
  for (const [dir, all] of byLang) {
    const rules = all.filter((r) => !unparsable.has(r.id));
    if (!rules.length) continue;
    fs.writeFileSync(path.join(rulesDir, `${dir}.yml`), rules.map((r) => YAML.stringify({ ...r, examples: undefined }, { lineWidth: 0 })).join('---\n'));
    for (const r of rules) {
      const ext = LANGS[dir][1];
      for (const kind of ['bad', 'good']) { const f = path.join(tmp, 'code', kind, `${r.id}.${ext}`); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, r.examples[kind]); }
    }
  }
  scan = await scanProject(path.join(tmp, 'code'), { extraDirs: [rulesDir], docs: 'off' });
  const bad = (scan.errors || []).map((e) => (/rule ([\w@.-]+): Fail to parse/.exec(e) || [])[1]).filter(Boolean);
  if (!bad.length) break;
  for (const id of bad) unparsable.add(id);
}
const kept = new Map(), dropped = [...unparsable].map((id) => `${id} (does not parse with this ast-grep)`);
for (const [dir, rules] of byLang) {
  for (const r of rules.filter((x) => !unparsable.has(x.id))) {
    const bad = scan.findings.some((f) => f.rule === r.id && f.file.startsWith(`bad/${r.id}.`));
    const good = scan.findings.some((f) => f.rule === r.id && f.file.startsWith(`good/${r.id}.`));
    if (bad && !good) { if (!kept.has(dir)) kept.set(dir, []); kept.get(dir).push(r); } else dropped.push(`${r.id} (${bad ? 'flags its good example' : 'misses its bad example'})`);
  }
}
for (const e of scan.errors || []) console.warn('scan:', e);

fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });
let total = 0;
for (const [dir, rules] of [...kept.entries()].sort()) {
  total += rules.length;
  const header = `# Security rules for ${LANGS[dir][0]}, vendored from coderabbitai/ast-grep-essentials (Apache-2.0, commit ${commit.slice(0, 12)}).\n# Generated by scripts/vendor-rules.mjs — do not edit; re-run the script instead.\n`;
  fs.writeFileSync(path.join(OUT, `${dir}.yml`), header + rules.map((r) => YAML.stringify(r, { lineWidth: 0 })).join('---\n'));
}
fs.copyFileSync(path.join(src, 'LICENSE'), path.join(OUT, 'LICENSE'));
fs.writeFileSync(path.join(OUT, 'NOTICE'), `This folder contains rules from ast-grep-essentials\nhttps://github.com/coderabbitai/ast-grep-essentials (commit ${commit}),\nCopyright CodeRabbit and contributors, licensed under the Apache License 2.0 (see LICENSE).\nChanges: language names, metadata (category, CWE and OWASP Top 10:2025 tags), examples taken\nfrom the upstream tests, and rules that do not pass their own examples removed.\n`);
fs.writeFileSync(path.join(OUT, 'README.md'), `# Security pack\n\nOff by default. Enable it per project in \`codeatlas/rules.yml\`:\n\n\`\`\`yaml\nenable: [security]\n\`\`\`\n\nor adopt it from **Findings ▸ Rules ▸ Suggested**. ${total} rules for ${kept.size} languages, from [ast-grep-essentials](https://github.com/coderabbitai/ast-grep-essentials) (Apache-2.0, commit \`${commit.slice(0, 12)}\`), each tagged with its CWE ids and OWASP Top 10:2025 category and checked against its own examples. Regenerate with \`node scripts/vendor-rules.mjs <checkout>\`.\n`);
console.log(`read ${read} rules; ${noTest} without upstream tests; kept ${total}; dropped ${dropped.length}`);
for (const d of dropped) console.log('  dropped', d);
