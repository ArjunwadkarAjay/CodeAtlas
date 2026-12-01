/*
 * Code Atlas renderer — lenses: recolour every view (Graph, Canvas, Wheel, Districts) by one measure.
 *
 *   hotspots     long, large or highly coupled symbols in the file (design report)
 *   activity     commits touching the file (git history)
 *   risk         the file's most complex function (cyclomatic complexity)
 *   coverage     uncovered share of the file's lines (coverage report)
 *   instability  Ce / (Ca + Ce) of the file
 *   cycles       in a dependency cycle or breaking a layer rule
 *   findings     findings in the file
 *   docs         share of the file's symbols without a docstring
 *
 * Values are per file, 0 (green) to 1 (red); files without a value are not coloured.
 * Everything comes from the open index: no new data is computed in the main process.
 */
import { h } from './util.js';
import { state } from './context.js';
import * as graph from './graphview.js';
import { fileOfId } from '../../shared/model.js';
import { DOCUMENTABLE_KINDS, filterFindings } from '../../shared/aggregate.js';

/** A lens of the views. */
export type Lens = 'none' | 'hotspots' | 'activity' | 'risk' | 'coverage' | 'instability' | 'cycles' | 'findings' | 'docs';
/** The lenses with their name, what green and red mean, and a tooltip. */
export const LENSES: [Lens, string, string, string, string][] = [
  ['none', 'None', '', '', 'No lens: boxes keep their kind colours; Canvas, Wheel and Districts colour files by folder'],
  ['hotspots', 'Hotspots', 'none', 'many', 'Long, large or highly coupled symbols in the file'],
  ['activity', 'Activity', 'quiet', 'busy', 'Commits that touched the file (git history)'],
  ['risk', 'Risk', 'simple', 'complex', 'The cyclomatic complexity of the file\'s most complex function'],
  ['coverage', 'Coverage', 'covered', 'uncovered', 'Lines not covered by tests (needs a coverage report)'],
  ['instability', 'Instability', 'stable', 'unstable', 'Ce / (Ca + Ce): depends on others (red) or others depend on it (green)'],
  ['cycles', 'Cycles', '', 'in a cycle', 'In a dependency cycle or breaking a layer rule'],
  ['findings', 'Findings', 'few', 'many', 'Findings in the file (with the Findings filters)'],
  ['docs', 'Docs', 'documented', 'undocumented', 'Symbols in the file without a docstring'],
];

let lens: Lens = 'none';
let cache: { key: unknown; lens: Lens; values: Map<string, number> } | null = null;

/** The current lens. */
export const current = (): Lens => lens;
/** Set the lens (the caller redraws). */
export function set(l: Lens): void { lens = LENSES.some((x) => x[0] === l) ? l : 'none'; }

/** Green (0) → amber → red (1). */
export const ramp = (v: number): string => `hsl(${Math.round(130 - 130 * Math.max(0, Math.min(1, v)))}, 70%, 45%)`;

/** A colour per folder (a stable hue from its path). */
export function folderColor(dir: string): string {
  let x = 0;
  for (let i = 0; i < dir.length; i++) x = (x * 31 + dir.charCodeAt(i)) >>> 0;
  return `hsl(${x % 360}, 45%, 55%)`;
}

/** The lens value of every file (0–1), from the open index. */
export function values(): Map<string, number> {
  const base = state.base, model = state.model;
  if (!base || !model || lens === 'none') return new Map();
  const key = [base, state.filters.hiddenSeverities, state.filters.hiddenCategories, state.filters.hiddenRules, state.filters.showBaselined];
  if (cache && cache.lens === lens && cache.key instanceof Array && cache.key.every((k, i) => k === key[i])) return cache.values;
  const v = new Map<string, number>();
  /** Normalise counts to 0–1 by the largest. */
  const scaled = (m: Map<string, number>, floor = 0.15) => { const mx = Math.max(1, ...m.values()); for (const [k, n] of m) if (n > 0) v.set(k, floor + (1 - floor) * (n / mx)); };
  const d = base.design, hr = base.health;
  if (lens === 'hotspots' && d) {
    const c = new Map<string, number>();
    for (const hs of d.hotspots) if (hs.metric !== 'fanIn') { const f = fileOfId(hs.id); c.set(f, (c.get(f) || 0) + 1); }
    scaled(c);
  } else if (lens === 'activity' && hr && hr.history) {
    scaled(new Map(hr.history.hotspots.map((x) => [x.file, x.commits])), 0.05);
  } else if (lens === 'risk') {
    for (const n of model.nodes.values()) if (n.kind === 'file' && n.fileMetrics && n.fileMetrics.functions) v.set(n.id, Math.min(1, Math.max(0, (n.fileMetrics.maxCc - 1) / 24)));
  } else if (lens === 'coverage') {
    for (const n of model.nodes.values()) if (n.kind === 'file' && n.fileMetrics && n.fileMetrics.cov != null) v.set(n.id, 1 - n.fileMetrics.cov / 100);
  } else if (lens === 'instability' && d) {
    for (const [f, c] of Object.entries(d.fileCoupling)) if (c.ca + c.ce) v.set(f, c.ce / (c.ca + c.ce));
  } else if (lens === 'cycles' && d) {
    for (const c of d.cycles) for (const id of c.nodes) v.set(fileOfId(id), 1);
    for (const x of d.violations) v.set(fileOfId(x.from), 1);
  } else if (lens === 'findings') {
    const c = new Map<string, number>();
    for (const f of filterFindings(base.findings, state.filters)) if (f.file) c.set(f.file, (c.get(f.file) || 0) + 1);
    scaled(c);
  } else if (lens === 'docs') {
    const all = new Map<string, number>(), missing = new Map<string, number>();
    for (const n of model.nodes.values()) {
      if (!DOCUMENTABLE_KINDS.has(n.kind) || n.test || n.proposed) continue;
      const f = fileOfId(n.id);
      all.set(f, (all.get(f) || 0) + 1);
      if (!n.doc) missing.set(f, (missing.get(f) || 0) + 1);
    }
    for (const [f, t] of all) v.set(f, (missing.get(f) || 0) / t);
  }
  cache = { key, lens, values: v };
  return v;
}

/** The lens value of a node: its file's value, or for a folder the highest value of a file under it. */
export function valueOf(id: string): number | undefined {
  const v = values();
  if (!v.size) return undefined;
  const direct = v.get(fileOfId(id));
  if (direct !== undefined) return direct;
  let best: number | undefined;
  for (const [f, x] of v) if (f.startsWith(id + '/') && (best === undefined || x > best)) best = x;
  return best;
}

/** Colour the graph's drawn boxes by the lens (each box gets the highest value inside it). Returns false with no lens. */
export function applyGraph(): boolean {
  const model = state.model;
  if (lens === 'none' || !model) return false;
  const best = new Map<string, number>();
  for (const [f, x] of values()) { const a = graph.boxOf(model, f); if (a) best.set(a, Math.max(best.get(a) ?? -1, x)); }
  graph.setOverlay(new Map([...best].map(([id, x]) => [id, ramp(x)])));
  return true;
}

/** The colour key of the lens: a green-to-red gradient between its two labels (a dot for one-sided lenses); empty for none. */
export function key(): HTMLElement {
  const el = h('div.lens-key');
  const l = LENSES.find((x) => x[0] === lens);
  if (!l || lens === 'none') return el;
  if (l[2]) el.append(h('span', l[2]), h('span.lens-ramp', { style: { background: `linear-gradient(90deg, ${ramp(0)}, ${ramp(0.5)}, ${ramp(1)})` } }), h('span', l[3]));
  else el.append(h('span.lens-dot', { style: { background: ramp(1) } }), h('span', l[3]));
  if (!values().size) el.append(h('span.muted', lens === 'coverage' ? ' No coverage report found' : lens === 'activity' ? ' No git history' : ' Nothing to show'));
  return el;
}
