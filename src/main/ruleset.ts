/*
 * The rule set of a project: bundled default rules, the project's own rules
 * (codeatlas/rules/*.yml, which override a default rule with the same id),
 * extra rule folders, built-in checks (design analysis, folder docs), and the
 * project's rule config (codeatlas/rules.yml: disabled rules and severity
 * overrides). Everything is per project: a sub-project in a workspace uses its
 * own codeatlas/ folder. Writes happen only on an explicit user action.
 */
import * as fs from 'fs';
import * as path from 'path';
import YAML from 'yaml';
import { APP_ROOT } from './paths.js';
import { ruleSources, type DocsMode } from './rules.js';
import { testRule } from './patterns.js';
import { DEFAULT_THRESHOLDS } from '../shared/design.js';
import type { CodeAtlasIndex, Finding } from '../shared/types.js';

export const RULES_CONFIG = 'codeatlas/rules.yml';
export const PROJECT_RULES = 'codeatlas/rules';
const SEVERITIES = ['error', 'warning', 'info', 'hint'] as const;
/** A finding severity. */
export type Severity = typeof SEVERITIES[number];

/** codeatlas/rules.yml: rules turned off and severity overrides, for default, project and built-in rules alike. `commitMessage` is the commit-message convention. `enable` lists the standards packs turned on. */
export interface RuleConfig { disabled: string[]; severity: Record<string, Severity>; /** standards packs turned on (rules/standards/<pack>) */ enable?: string[]; /** the commit-message convention (regex on the subject) adopted from Discover */ commitMessage?: { pattern: string; example?: string; name?: string }; errors?: string[] }

/** Where a rule comes from. */
export type RuleOrigin = 'default' | 'project' | 'extra' | 'builtin';

/** One rule as the Rules view shows it. */
export interface RuleEntry {
  id: string;
  kind: string;
  category?: string;
  /** severity written in the rule */
  severity: string;
  /** severity after codeatlas/rules.yml */
  effectiveSeverity: string;
  message: string;
  note?: string;
  languages: string[];
  origin: RuleOrigin;
  /** file the rule is in (repository-relative for project rules) */
  file: string;
  /** the rule's YAML (one document) */
  yaml: string;
  /** a project rule that replaces a default rule with the same id */
  overrides?: boolean;
  /** a default rule replaced by a project rule */
  overridden?: boolean;
  disabled: boolean;
  /** can be edited / deleted in place (a project file holding this rule only) */
  editable: boolean;
  /** for built-in checks: the design.yml setting that tunes it */
  setting?: string;
  /** code the rule must flag (bad) and must not flag (good); checked by npm run rules:check */
  examples?: { bad?: string; good?: string };
}

/** Checks computed by Code Atlas itself rather than a YAML rule. */
export const BUILTIN_CHECKS: { id: string; category: string; severity: Severity; message: string; note: string; setting?: string }[] = [
  { id: 'design-cycle', category: 'design', severity: 'warning', message: 'Files that depend on each other in a cycle', note: 'Tarjan strongly connected components over file imports and calls.' },
  { id: 'design-folder-cycle', category: 'design', severity: 'warning', message: 'Folders that depend on each other', note: 'Cycles between folders, from file dependencies rolled up.' },
  { id: 'design-layer-skip', category: 'design', severity: 'info', message: 'A dependency that skips a layer in between', note: 'With 3+ layers and no explicit allow for the layer: ISO/IEC 5055 layer-skipping call.', setting: 'layers / allow' },
  { id: 'design-forbidden', category: 'design', severity: 'error', message: 'A dependency the project forbids', note: 'From codeatlas/design.yml forbid: (path globs), e.g. a rule the project docs state.', setting: 'forbid' },
  { id: 'design-layer', category: 'design', severity: 'error', message: 'A dependency the layer rules do not allow', note: 'Layers and allowed dependencies come from codeatlas/design.yml (layers, allow).', setting: 'layers / allow' },
  { id: 'design-long-function', category: 'design', severity: 'info', message: 'Function longer than the threshold', note: `Default ${DEFAULT_THRESHOLDS.functionLines} lines.`, setting: 'thresholds.functionLines' },
  { id: 'design-many-params', category: 'design', severity: 'info', message: 'Function with many parameters', note: `Default ${DEFAULT_THRESHOLDS.params} parameters.`, setting: 'thresholds.params' },
  { id: 'design-large-class', category: 'design', severity: 'info', message: 'Class with many members', note: `Default ${DEFAULT_THRESHOLDS.classMembers} members.`, setting: 'thresholds.classMembers' },
  { id: 'design-large-file', category: 'design', severity: 'info', message: 'File with many symbols', note: `Default ${DEFAULT_THRESHOLDS.fileSymbols} symbols.`, setting: 'thresholds.fileSymbols' },
  { id: 'design-high-fan-out', category: 'design', severity: 'info', message: 'File that depends on many other files', note: `Default ${DEFAULT_THRESHOLDS.fanOut} files.`, setting: 'thresholds.fanOut' },
  { id: 'design-zone-of-pain', category: 'design', severity: 'info', message: 'Concrete and heavily depended on (hard to change)', note: 'Martin metrics: low abstractness and low instability.' },
  { id: 'health-complexity', category: 'health', severity: 'info', message: 'Function with many paths', note: `Cyclomatic complexity (McCabe) over ${DEFAULT_THRESHOLDS.cyclomatic}.`, setting: 'thresholds.cyclomatic' },
  { id: 'health-cognitive', category: 'health', severity: 'info', message: 'Function that is hard to understand', note: `Cognitive complexity (SonarSource) over ${DEFAULT_THRESHOLDS.cognitive}; warning at twice that.`, setting: 'thresholds.cognitive' },
  { id: 'health-crap', category: 'health', severity: 'warning', message: 'Complex and not tested enough (CRAP)', note: `CRAP = cc² · (1 − coverage)³ + cc over ${DEFAULT_THRESHOLDS.crap}; needs a coverage report.`, setting: 'thresholds.crap' },
  { id: 'health-maintainability', category: 'health', severity: 'info', message: 'Low Maintainability Index', note: `Visual Studio 0–100 scale; below ${DEFAULT_THRESHOLDS.maintainability}.`, setting: 'thresholds.maintainability' },
  { id: 'health-big-o', category: 'health', severity: 'hint', message: 'Grows fast with input (estimated)', note: 'O(n³) and worse, O(n² log n), or branching recursion, from loop nesting, sorting in loops and recursion.' },
  { id: 'health-duplicate', category: 'health', severity: 'info', message: 'Copied code', note: 'Copies of 40+ tokens with names normalized (winnowing fingerprints).' },
  { id: 'health-hotspot', category: 'health', severity: 'warning', message: 'Complex file that changes often', note: 'Git churn (12 months) × complexity (Tornhill hotspots).' },
  { id: 'health-change-coupling', category: 'health', severity: 'info', message: 'Files that change together with no dependency', note: 'Temporal coupling from git history: half or more of their commits are shared.' },
  { id: 'health-dead-code', category: 'health', severity: 'info', message: 'A private / unexported function nothing uses', note: 'No edge points to it and its name appears nowhere else in its file (or Go package). ISO/IEC 5055 maintainability (CWE-561).' },
  { id: 'docs-folder-missing', category: 'docs', severity: 'info', message: 'Folder has no README or package documentation', note: 'README.md, or the language package doc (doc.go, __init__.py, package-info.java, mod.rs, index.ts header).' },
  { id: 'docs-missing', category: 'docs', severity: 'info', message: 'Missing documentation (docstring extractor)', note: 'For languages without a docs rule pack.' },
];

/** Read codeatlas/rules.yml (empty config when absent). Reads `commitMessage` (the regex is checked). Reads `enable`. */
export function loadRuleConfig(root: string): RuleConfig {
  const file = path.join(root, RULES_CONFIG);
  const cfg: RuleConfig = { disabled: [], severity: {} };
  if (!fs.existsSync(file)) return cfg;
  try {
    const doc = (YAML.parse(fs.readFileSync(file, 'utf8')) || {}) as { disabled?: unknown; severity?: unknown; commitMessage?: { pattern?: unknown; example?: unknown; name?: unknown } };
    if (Array.isArray(doc.disabled)) cfg.disabled = doc.disabled.map(String);
    if (Array.isArray((doc as { enable?: unknown }).enable)) cfg.enable = ((doc as { enable: unknown[] }).enable).map(String);
    const cm = doc.commitMessage;
    if (cm && typeof cm === 'object' && typeof cm.pattern === 'string') {
      try { new RegExp(cm.pattern); cfg.commitMessage = { pattern: cm.pattern, example: typeof cm.example === 'string' ? cm.example : undefined, name: typeof cm.name === 'string' ? cm.name : undefined }; }
      catch { cfg.errors = [`${RULES_CONFIG}: commitMessage.pattern is not a valid regular expression`]; }
    }
    if (doc.severity && typeof doc.severity === 'object') {
      for (const [k, v] of Object.entries(doc.severity as Record<string, unknown>)) if ((SEVERITIES as readonly string[]).includes(String(v))) cfg.severity[k] = String(v) as Severity;
    }
  } catch (e) { cfg.errors = [`${RULES_CONFIG}: ${(e as Error).message}`]; }
  return cfg;
}

/** Write codeatlas/rules.yml (an explicit user action). Removes the file when the config is empty. Writes `commitMessage`. Writes `enable`. */
export function saveRuleConfig(root: string, cfg: RuleConfig): string {
  const file = path.join(root, RULES_CONFIG);
  const disabled = [...new Set(cfg.disabled)].sort();
  const severity = Object.fromEntries(Object.entries(cfg.severity).filter(([, v]) => (SEVERITIES as readonly string[]).includes(v)).sort());
  if (!disabled.length && !Object.keys(severity).length && !cfg.commitMessage && !(cfg.enable && cfg.enable.length)) { fs.rmSync(file, { force: true }); return RULES_CONFIG; }
  const body: Record<string, unknown> = {};
  if (cfg.enable && cfg.enable.length) body.enable = [...new Set(cfg.enable)].sort();
  if (disabled.length) body.disabled = disabled;
  if (Object.keys(severity).length) body.severity = severity;
  if (cfg.commitMessage) body.commitMessage = cfg.commitMessage;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, '# Code Atlas rule settings for this project: standards packs turned on, rules turned off, severity overrides and the commit-message convention.\n' + YAML.stringify(body));
  return RULES_CONFIG;
}

/** Change one rule's setting: disable / enable it, or set (null: reset) its severity. */
export function setRuleConfig(root: string, change: { id: string; disabled?: boolean; severity?: Severity | null }): RuleConfig {
  const cfg = loadRuleConfig(root);
  if (cfg.errors && cfg.errors.length) throw new Error(cfg.errors[0]);
  if (change.disabled === true && !cfg.disabled.includes(change.id)) cfg.disabled.push(change.id);
  if (change.disabled === false) cfg.disabled = cfg.disabled.filter((x) => x !== change.id);
  if (change.severity === null) delete cfg.severity[change.id];
  else if (change.severity) cfg.severity[change.id] = change.severity;
  saveRuleConfig(root, cfg);
  return loadRuleConfig(root);
}

/** One parsed rule document and where it came from. */
interface Doc { id: string; data: Record<string, unknown>; yaml: string; file: string; origin: RuleOrigin; docsInFile: number }

/** Read every rule document from a project's rule folders (language packs are skipped). */
function readDocs(root: string, extraDirs?: string[], docs: DocsMode = 'on'): Doc[] {
  const { ruleDirs } = ruleSources(root, extraDirs, docs);
  const bundled = path.join(APP_ROOT, 'rules') + path.sep;
  const project = path.join(root, PROJECT_RULES) + path.sep;
  const out: Doc[] = [];
  for (const dir of ruleDirs) {
    const origin: RuleOrigin = (dir + path.sep).startsWith(bundled) ? 'default' : (dir + path.sep).startsWith(project) ? 'project' : 'extra';
    for (const file of yamlFilesIn(dir)) {
      let parsed: YAML.Document.Parsed[];
      try { parsed = YAML.parseAllDocuments(fs.readFileSync(file, 'utf8')) as YAML.Document.Parsed[]; } catch { continue; }
      const ruleDocs = parsed.map((d) => ({ d, data: d.toJS() as Record<string, unknown> })).filter((x) => x.data && typeof x.data === 'object' && x.data.id && !x.data.rules);
      for (const { d, data } of ruleDocs) {
        const rel = origin === 'default' ? path.relative(APP_ROOT, file) : path.relative(root, file).startsWith('..') ? file : path.relative(root, file);
        out.push({ id: String(data.id), data, yaml: d.toString(), file: rel.split(path.sep).join('/'), origin, docsInFile: ruleDocs.length });
      }
    }
  }
  return out;
}

/** YAML files under a folder (recursive, skipping test folders). */
function yamlFilesIn(dir: string): string[] {
  const out: string[] = [];
  /** Collect YAML files below `d`, skipping test folders. */
  const walk = (d: string) => {
    let entries: fs.Dirent[] = [];
    try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (e.isDirectory()) { if (!['languages', 'lang', '__tests__', 'tests', 'rule-tests'].includes(e.name)) walk(path.join(d, e.name)); }
      else if (/\.ya?ml$/.test(e.name)) out.push(path.join(d, e.name));
    }
  };
  walk(dir);
  return out.sort();
}

/** Every rule of a project with its origin, override and disabled state, plus the built-in checks. */
export function listRules(root: string, extraDirs?: string[], docs: DocsMode = 'on'): RuleEntry[] {
  const cfg = loadRuleConfig(root);
  const all = readDocs(root, extraDirs, docs);
  const projectIds = new Set(all.filter((d) => d.origin === 'project').map((d) => d.id));
  const defaultIds = new Set(all.filter((d) => d.origin === 'default').map((d) => d.id));
  const seen = new Set<string>();
  const out: RuleEntry[] = [];
  for (const d of all) {
    const key = `${d.origin}:${d.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const meta = ((d.data.metadata as Record<string, unknown> | undefined)?.codeatlas || {}) as Record<string, unknown>;
    const langs = Array.isArray(d.data.languages) ? (d.data.languages as unknown[]).map(String) : d.data.language ? [String(d.data.language)] : [];
    const sev = String(d.data.severity || 'hint');
    out.push({
      id: d.id, kind: String(meta.kind || 'finding'), category: typeof meta.category === 'string' ? meta.category : undefined,
      severity: sev, effectiveSeverity: cfg.severity[d.id] || sev, message: String(d.data.message || ''), note: d.data.note ? String(d.data.note) : undefined,
      languages: langs, origin: d.origin, file: d.file, yaml: d.yaml,
      overrides: d.origin === 'project' && defaultIds.has(d.id) ? true : undefined,
      overridden: d.origin !== 'project' && projectIds.has(d.id) ? true : undefined,
      disabled: cfg.disabled.includes(d.id), editable: d.origin === 'project' && d.docsInFile === 1,
      examples: d.data.examples && typeof d.data.examples === 'object' ? d.data.examples as { bad?: string; good?: string } : undefined,
    });
  }
  for (const b of BUILTIN_CHECKS) {
    if (b.category === 'docs' && docs === 'off') continue;
    out.push({ id: b.id, kind: 'finding', category: b.category, severity: b.severity, effectiveSeverity: cfg.severity[b.id] || b.severity, message: b.message, note: b.note,
      languages: [], origin: 'builtin', file: b.setting ? 'codeatlas/design.yml' : '(built-in)', yaml: '', disabled: cfg.disabled.includes(b.id), editable: false, setting: b.setting });
  }
  return out;
}

/** Apply codeatlas/rules.yml to a built index: drop findings of disabled rules and apply severity overrides. */
export function applyRuleConfig(index: CodeAtlasIndex, root: string): void {
  const cfg = loadRuleConfig(root);
  if (cfg.errors && cfg.errors.length) index.meta.ruleErrors = [...(index.meta.ruleErrors || []), ...cfg.errors];
  if (!cfg.disabled.length && !Object.keys(cfg.severity).length) return;
  const off = new Set(cfg.disabled);
  index.findings = (index.findings || []).filter((f) => !off.has(f.rule)).map((f): Finding => (cfg.severity[f.rule] ? { ...f, severity: cfg.severity[f.rule] } : f));
  index.rules = (index.rules || []).filter((r) => !off.has(r.id)).map((r) => (cfg.severity[r.id] ? { ...r, severity: cfg.severity[r.id] } : r));
}

const ID = /^[a-z0-9][a-z0-9@._-]{0,79}$/;

/** The project file of a rule id. */
const projectFile = (root: string, id: string) => path.join(root, PROJECT_RULES, `${id.replace(/[^a-z0-9._-]/gi, '-')}.yml`);

/** Copy a default (or extra) rule into codeatlas/rules/<id>.yml so the project can change it. Returns the relative path. */
export function customizeRule(root: string, id: string, extraDirs?: string[], docs: DocsMode = 'on'): string {
  const rule = listRules(root, extraDirs, docs).find((r) => r.id === id && r.origin !== 'project' && r.origin !== 'builtin');
  if (!rule) throw new Error(`No default rule "${id}" to customize.`);
  const abs = projectFile(root, id);
  if (fs.existsSync(abs)) throw new Error(`${path.relative(root, abs)} already exists.`);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, `# Project override of the default rule "${id}" (${rule.file}). Same id: this one runs instead.\n${rule.yaml.endsWith('\n') ? rule.yaml : rule.yaml + '\n'}`);
  return path.relative(root, abs).split(path.sep).join('/');
}

/** Check a rule document: YAML, one rule, an id, a language and a rule body. Returns the parsed id. */
export function checkRuleYaml(yaml: string): string {
  const docs = YAML.parseAllDocuments(yaml);
  const errs = docs.flatMap((d) => d.errors.map((e) => e.message));
  if (errs.length) throw new Error(`Invalid YAML: ${errs[0]}`);
  const data = docs.map((d) => d.toJS() as Record<string, unknown>).filter(Boolean);
  if (data.length !== 1) throw new Error('Write exactly one rule per file.');
  const r = data[0];
  if (!r.id || !ID.test(String(r.id))) throw new Error('The rule needs an id (lowercase letters, digits and dashes).');
  if (!r.language && !(Array.isArray(r.languages) && r.languages.length)) throw new Error('The rule needs a language (or languages: [..]).');
  if (!r.rule || typeof r.rule !== 'object') throw new Error('The rule needs a rule: block (pattern, kind, …).');
  return String(r.id);
}

/**
 * Run a rule on its own examples: it must flag `examples.bad` and not `examples.good` (the same check as
 * `npm run rules:check`, in process). Returns the problems; none when the rule has no examples.
 */
export function selfTest(yaml: string): string[] {
  let r: { language?: string; languages?: string[]; examples?: { bad?: string; good?: string } } | null = null;
  try { r = YAML.parse(yaml); } catch (e) { return [`Invalid YAML: ${(e as Error).message}`]; }
  if (!r || !r.examples || (!r.examples.bad && !r.examples.good)) return [];
  const lang = (r.languages && r.languages[0]) || r.language || '';
  const problems: string[] = [];
  try {
    if (r.examples.bad && !testRule(lang, r.examples.bad, { rule: yaml }).matches.length) problems.push('It does not flag its examples.bad.');
    if (r.examples.good && testRule(lang, r.examples.good, { rule: yaml }).matches.length) problems.push('It flags its examples.good.');
  } catch (e) { problems.push(`It does not run on its examples: ${(e as Error).message}`); }
  return problems;
}

/** Write (create or replace) a project rule file for `id` after checking it. Returns the relative path. */
export function writeProjectRule(root: string, id: string, yaml: string): string {
  const got = checkRuleYaml(yaml);
  if (got !== id) throw new Error(`The rule id is "${got}"; it must stay "${id}" (rename by creating a new rule).`);
  const existing = listRules(root).find((r) => r.id === id && r.origin === 'project');
  const abs = existing ? path.join(root, existing.file) : projectFile(root, id);
  if (existing && !existing.editable) throw new Error(`${existing.file} holds several rules; edit it in the editor.`);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, yaml.endsWith('\n') ? yaml : yaml + '\n');
  return path.relative(root, abs).split(path.sep).join('/');
}

/** Delete a project rule (a default rule with the same id then runs again). Returns the relative path removed. */
export function deleteProjectRule(root: string, id: string): string {
  const existing = listRules(root).find((r) => r.id === id && r.origin === 'project');
  if (!existing) throw new Error(`No project rule "${id}".`);
  if (!existing.editable) throw new Error(`${existing.file} holds several rules; edit it in the editor.`);
  fs.rmSync(path.join(root, existing.file));
  return existing.file;
}

/** Markdown list (or one rule's detail) for the CLI and the agent's atlas_rules tool. */
export function rulesMarkdown(rules: RuleEntry[], id?: string): string {
  if (id) {
    const hits = rules.filter((r) => r.id === id);
    if (!hits.length) return `No rule "${id}".\n`;
    return hits.map((r) => `## ${r.id} (${r.origin}${r.overrides ? ', overrides the default' : ''}${r.overridden ? ', replaced by the project rule' : ''}${r.disabled ? ', turned off' : ''})\n\n` +
      `${r.message}${r.note ? `\n\n${r.note}` : ''}\n\nFile: ${r.file} · severity ${r.effectiveSeverity}${r.effectiveSeverity !== r.severity ? ` (rule: ${r.severity})` : ''}${r.setting ? ` · tuned by codeatlas/design.yml ${r.setting}` : ''}\n` +
      (r.yaml ? `\n\`\`\`yaml\n${r.yaml.trimEnd()}\n\`\`\`\n` : '')).join('\n');
  }
  const lines = rules.filter((r) => r.kind === 'finding').map((r) => `- ${r.id} [${r.origin}${r.overrides ? ', override' : ''}${r.overridden ? ', replaced' : ''}${r.disabled ? ', off' : ''}] ${r.category || 'project'} · ${r.effectiveSeverity} — ${r.message}`);
  return `${lines.length} finding rules. Project rules live in ${PROJECT_RULES}/ (same id replaces a default rule); ${RULES_CONFIG} turns rules off (disabled: [ids]) or changes severity (severity: {id: level}).\n\n${lines.join('\n')}\n`;
}

