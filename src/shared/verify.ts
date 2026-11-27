/*
 * The standards check: which findings a change introduces. "Standards" are the project's rules —
 * the ast-grep rules (bundled packs, project rules, codeatlas/rules.yml) and codeatlas/design.yml
 * (layers, allowed dependencies, limits). A change is checked by comparing findings before and
 * after it, so only what the change adds counts, never what was already there.
 *
 *   introduced()    findings in `after` that `before` does not have (matched without line numbers)
 *   designDelta()   design analysis of two indexes (e.g. the code and the code with a proposal) → new design findings
 *   configOf()      the design config a report was made with (to analyse another index the same way)
 */
import { analyzeDesign, designFindings, DEFAULT_THRESHOLDS, type DesignConfig, type DesignReport } from './design.js';
import type { CodeAtlasIndex, Finding } from './types.js';

/** A finding without its position: rule, file, then the symbol, or else the matched code with spacing collapsed. Lines move; these do not. */
export function findingKey(f: Finding): string {
  const what = f.node || (f.text || f.message).replace(/\s+/g, ' ').trim().slice(0, 300);
  return `${f.rule}\u0000${f.file}\u0000${what}`;
}

/**
 * Findings of `after` that `before` does not have. Counted per key, so a second copy of an
 * existing problem is new; a finding that only moved or changed its numbers (a function that was
 * already too long grew) is not.
 */
export function introduced(before: Finding[], after: Finding[], key: (f: Finding) => string = findingKey): Finding[] {
  const left = new Map<string, number>();
  for (const f of before) left.set(key(f), (left.get(key(f)) || 0) + 1);
  const out: Finding[] = [];
  for (const f of after) {
    const k = key(f);
    const n = left.get(k) || 0;
    if (n > 0) left.set(k, n - 1); else out.push(f);
  }
  return out;
}

/** The design config a report was made with. */
export function configOf(r: DesignReport | undefined): DesignConfig {
  const c = r && r.config;
  if (!c) return { layers: [], thresholds: DEFAULT_THRESHOLDS, ignore: [] };
  return { layers: c.layerDefs || [], allow: c.allow, thresholds: c.thresholds || DEFAULT_THRESHOLDS, ignore: c.ignore || [] };
}

/** Design findings are matched by rule and symbol (their messages carry numbers). */
const designKey = (f: Finding) => `${f.rule}\u0000${f.node || f.file}\u0000${f.rule === 'design-layer' || f.rule === 'design-folder-cycle' ? f.message.replace(/\d+/g, '#') : ''}`;

/**
 * New design findings (layer violations, cycles, limits from design.yml) of `after` compared with
 * `before`, analysed with the same config. With `files`, only findings in those files.
 */
export function designDelta(before: CodeAtlasIndex, after: CodeAtlasIndex, cfg: DesignConfig, files?: Set<string>): Finding[] {
  const a = designFindings(analyzeDesign(before, cfg), before);
  const b = designFindings(analyzeDesign(after, cfg), after);
  const fresh = introduced(a, b, designKey);
  if (!files) return fresh;
  // A cycle has one finding per file in it, so it is kept when any of its files changed.
  return fresh.filter((f) => files.has(f.file));
}

/** One change's result: pass (checked, nothing new), fail (with the findings it adds) or unchecked (no code and no structure to check). */
export interface ChangeVerdict { status: 'pass' | 'fail' | 'unchecked'; findings: Finding[] }
