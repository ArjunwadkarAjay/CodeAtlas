/*
 * Design rules of a repository (codeatlas/design.yml) and attaching the design
 * analysis (src/shared/design.ts) to a built index: the report as index.design
 * and its problems as findings of category "design".
 */
import * as fs from 'fs';
import * as path from 'path';
import YAML from 'yaml';
import { analyzeDesign, designFindings, ANALYSIS_RULES, DEFAULT_CONFIG, DEFAULT_THRESHOLDS, type DesignConfig } from '../shared/design.js';
import type { CodeAtlasIndex } from '../shared/types.js';

export const DESIGN_FILE = 'codeatlas/design.yml';

/**
 * Read codeatlas/design.yml of a project.
 * Output: the defaults when the file is absent; otherwise the parsed config (see `parseDesignConfig`), with every problem in `errors`.
 */
export function loadDesignConfig(root: string): DesignConfig {
  const file = path.join(root, DESIGN_FILE);
  if (!fs.existsSync(file)) return { ...DEFAULT_CONFIG };
  return parseDesignConfig(fs.readFileSync(file, 'utf8'));
}

const THRESHOLD_KEYS = Object.keys(DEFAULT_THRESHOLDS) as (keyof typeof DEFAULT_THRESHOLDS)[];

/** Parse design.yml text into a config (defaults filled in) and list every problem in `errors`. Accepts `targets:` (where a limit set looser for now should end up). Accepts `forbid:` (from / to path globs with a reason). */
export function parseDesignConfig(text: string, source = DESIGN_FILE): DesignConfig {
  const errors: string[] = [];
  let doc: Record<string, unknown> = {};
  try { doc = (YAML.parse(text) || {}) as Record<string, unknown>; } catch (e) { return { ...DEFAULT_CONFIG, source, errors: [`${source}: ${(e as Error).message}`] }; }
  if (typeof doc !== 'object' || Array.isArray(doc)) return { ...DEFAULT_CONFIG, source, errors: [`${source}: expected a mapping (layers, allow, thresholds, ignore)`] };
  for (const k of Object.keys(doc)) if (!['description', 'layers', 'allow', 'forbid', 'thresholds', 'targets', 'reasons', 'ignore'].includes(k)) errors.push(`unknown key "${k}" (use description, layers, allow, forbid, thresholds, targets, reasons, ignore)`);
  const layers = Array.isArray(doc.layers) ? (doc.layers as Record<string, unknown>[]).flatMap((l, i) => {
    const name = typeof l?.name === 'string' ? l.name : '';
    const paths = Array.isArray(l?.paths) ? (l.paths as unknown[]).map(String) : typeof l?.paths === 'string' ? [l.paths] : [];
    if (!name || !paths.length) { errors.push(`layers[${i}] needs a name and paths`); return []; }
    return [{ name, paths, description: typeof l.description === 'string' ? l.description : undefined }];
  }) : [];
  if (doc.layers !== undefined && !Array.isArray(doc.layers)) errors.push('layers must be a list');
  const names = new Set(layers.map((l) => l.name));
  if (names.size !== layers.length) errors.push('layer names must be unique');
  const allow = Array.isArray(doc.allow) ? (doc.allow as Record<string, unknown>[]).flatMap((a, i) => {
    const from = String(a?.from || ''); const to = Array.isArray(a?.to) ? (a.to as unknown[]).map(String) : a?.to ? [String(a.to)] : [];
    for (const x of [from, ...to]) if (!names.has(x)) errors.push(`allow[${i}]: unknown layer "${x}"`);
    return from ? [{ from, to }] : [];
  }) : undefined;
  /** A list of strings from a YAML value (a string or a list). */
  const list = (v: unknown) => (Array.isArray(v) ? v.map(String) : typeof v === 'string' ? [v] : []);
  const forbid = Array.isArray(doc.forbid) ? (doc.forbid as Record<string, unknown>[]).flatMap((f, i) => {
    const from = list(f && f.from), to = list(f && f.to);
    if (!from.length || !to.length) { errors.push(`forbid[${i}] needs from and to (path globs)`); return []; }
    return [{ from, to, reason: typeof f.reason === 'string' ? f.reason : undefined }];
  }) : [];
  if (doc.forbid !== undefined && !Array.isArray(doc.forbid)) errors.push('forbid must be a list');
  const th = (doc.thresholds || {}) as Record<string, unknown>;
  const thresholds = { ...DEFAULT_THRESHOLDS };
  const projectThresholds: (keyof typeof thresholds)[] = [];
  for (const [k, v] of Object.entries(th)) {
    if (!(THRESHOLD_KEYS as string[]).includes(k)) { errors.push(`thresholds: unknown "${k}" (${THRESHOLD_KEYS.join(', ')})`); continue; }
    if (typeof v !== 'number' || !(v > 0)) { errors.push(`thresholds.${k} must be a positive number`); continue; }
    thresholds[k as keyof typeof thresholds] = v;
    projectThresholds.push(k as keyof typeof thresholds);
  }
  const targets: Partial<Record<keyof typeof thresholds, number>> = {};
  for (const [k, v] of Object.entries((doc.targets || {}) as Record<string, unknown>)) {
    if (!(THRESHOLD_KEYS as string[]).includes(k)) { errors.push(`targets: unknown "${k}" (${THRESHOLD_KEYS.join(', ')})`); continue; }
    if (typeof v !== 'number' || !(v > 0)) { errors.push(`targets.${k} must be a positive number`); continue; }
    targets[k as keyof typeof thresholds] = v;
  }
  const reasons: Record<string, string> = {};
  for (const [k, v] of Object.entries((doc.reasons || {}) as Record<string, unknown>)) if (typeof v === 'string') reasons[k] = v;
  const ignore = Array.isArray(doc.ignore) ? (doc.ignore as unknown[]).map(String) : [];
  return { description: typeof doc.description === 'string' ? doc.description : undefined, layers, allow: allow && allow.length ? allow : undefined, thresholds, targets: Object.keys(targets).length ? targets : undefined, forbid: forbid.length ? forbid : undefined, reasons, projectThresholds, ignore, source, errors };
}

/** The project's design.yml text, or null when it has none. */
export function readDesignFile(root: string): string | null {
  try { return fs.readFileSync(path.join(root, DESIGN_FILE), 'utf8'); } catch { return null; }
}

/** Write (create or replace) codeatlas/design.yml after checking it (an explicit user action). */
export function writeDesignConfig(root: string, text: string): string {
  const cfg = parseDesignConfig(text);
  if (cfg.errors && cfg.errors.length) throw new Error(`design.yml is not valid:\n${cfg.errors.join('\n')}`);
  const abs = path.join(root, DESIGN_FILE);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, text.endsWith('\n') ? text : text + '\n');
  return DESIGN_FILE;
}

/** The default design.yml, every value written out and commented (what applies when the project sets nothing). Includes the code health limits (cyclomatic, cognitive, CRAP, Maintainability Index). Mentions `targets:`. Mentions `forbid:`. */
export function defaultDesignYaml(): string {
  const t = DEFAULT_THRESHOLDS;
  return `# Code Atlas design rules for this project (codeatlas/design.yml).
# Every value below is the built-in default; change or remove what you need.
description: >-
  One paragraph on the intended architecture (e.g. "UI → application → domain; adapters at the edge").
# Layers, top (depends on others) to bottom (depended on). A layer may use the layers below it,
# unless "allow" lists the allowed dependencies explicitly. Violations become design-layer findings.
layers: []
#  - name: ui
#    description: Screens and components; may use app and shared.
#    paths: [web/**]
#  - name: domain
#    description: Business rules; depends on nothing above it.
#    paths: [src/domain/**]
# allow:
#   - from: ui
#     to: [domain]
thresholds:
  functionLines: ${t.functionLines}   # design-long-function
  params: ${t.params}           # design-many-params
  classMembers: ${t.classMembers}    # design-large-class
  fileSymbols: ${t.fileSymbols}     # design-large-file
  fanOut: ${t.fanOut}          # design-high-fan-out
  cyclomatic: ${t.cyclomatic}      # health-complexity (independent paths through a function)
  cognitive: ${t.cognitive}       # health-cognitive (how hard a function is to read)
  crap: ${t.crap}            # health-crap (complexity not covered by tests; needs a coverage report)
  maintainability: ${t.maintainability} # health-maintainability (Maintainability Index 0-100; flagged below)
# forbid: dependencies the project rules out (path globs), e.g. a rule your docs state
#   - from: [src/renderer/**]
#     to: [src/main/**]
#     reason: The renderer is sandboxed; it reaches the main process only over IPC.
# targets: where a limit set looser for now should end up (Discover suggests these)
#   cyclomatic: 10
reasons: {}
#  functionLines: Our handlers are long switch statements by design.
ignore: []
#  - "**/generated/**"
`;
}

/** Analyse the index's design and attach the report and its findings. */
export function attachDesign(index: CodeAtlasIndex, root: string): void {
  const cfg = loadDesignConfig(root);
  // Smell-rule findings exist already (the score uses them); drop analysis findings of an earlier run.
  index.findings = (index.findings || []).filter((f) => !ANALYSIS_RULES.has(f.rule));
  index.rules = (index.rules || []).filter((r) => !ANALYSIS_RULES.has(r.id));
  const report = analyzeDesign(index, cfg);
  index.design = report;
  const extra = designFindings(report, index);
  index.findings.push(...extra);
  const rules = index.rules || (index.rules = []);
  const count = new Map<string, number>();
  for (const f of extra) count.set(f.rule, (count.get(f.rule) || 0) + 1);
  for (const [id, n] of count) rules.push({ id, kind: 'finding', category: 'design', severity: extra.find((f) => f.rule === id)!.severity, message: extra.find((f) => f.rule === id)!.note || id, languages: [], source: '(design analysis)', matches: n });
}

/** Write codeatlas/design.yml in the repository (an explicit user action; never overwrites). */
export function saveDesignConfig(root: string, text: string): string {
  const abs = path.join(root, DESIGN_FILE);
  if (fs.existsSync(abs)) throw new Error(`${DESIGN_FILE} already exists.`);
  YAML.parse(text); // refuse invalid YAML
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, text);
  return DESIGN_FILE;
}
