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

/** Read codeatlas/design.yml; defaults when absent, with errors listed when it is invalid. */
export function loadDesignConfig(root: string): DesignConfig {
  const file = path.join(root, DESIGN_FILE);
  if (!fs.existsSync(file)) return { ...DEFAULT_CONFIG };
  const errors: string[] = [];
  let doc: Record<string, unknown> = {};
  try { doc = (YAML.parse(fs.readFileSync(file, 'utf8')) || {}) as Record<string, unknown>; } catch (e) { return { ...DEFAULT_CONFIG, source: DESIGN_FILE, errors: [`${DESIGN_FILE}: ${(e as Error).message}`] }; }
  const layers = Array.isArray(doc.layers) ? (doc.layers as Record<string, unknown>[]).flatMap((l, i) => {
    const name = typeof l?.name === 'string' ? l.name : '';
    const paths = Array.isArray(l?.paths) ? (l.paths as unknown[]).map(String) : typeof l?.paths === 'string' ? [l.paths] : [];
    if (!name || !paths.length) { errors.push(`layers[${i}] needs a name and paths`); return []; }
    return [{ name, paths }];
  }) : [];
  const names = new Set(layers.map((l) => l.name));
  const allow = Array.isArray(doc.allow) ? (doc.allow as Record<string, unknown>[]).flatMap((a, i) => {
    const from = String(a?.from || ''); const to = Array.isArray(a?.to) ? (a.to as unknown[]).map(String) : a?.to ? [String(a.to)] : [];
    for (const x of [from, ...to]) if (!names.has(x)) errors.push(`allow[${i}]: unknown layer "${x}"`);
    return from ? [{ from, to }] : [];
  }) : undefined;
  const th = (doc.thresholds || {}) as Record<string, unknown>;
  const thresholds = { ...DEFAULT_THRESHOLDS };
  for (const k of Object.keys(thresholds) as (keyof typeof thresholds)[]) if (typeof th[k] === 'number' && th[k] as number > 0) thresholds[k] = th[k] as number;
  const ignore = Array.isArray(doc.ignore) ? (doc.ignore as unknown[]).map(String) : [];
  return { layers, allow: allow && allow.length ? allow : undefined, thresholds, ignore, source: DESIGN_FILE, errors };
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
