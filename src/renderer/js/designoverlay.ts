/*
 * Code Atlas renderer — the Design overlays of the graph (instability, layers, cycles, hotspots, patterns) and the
 * one-line design summary of a node, without the Design view's UI: a leaf module, so the graph, its hover card and
 * the IDE's graph webview use them without the rest of the app. The Design view (design.ts) sets the overlay.
 */
import { state } from './context.js';
import * as graph from './graphview.js';
import type { DesignReport } from '../../shared/design.js';

/** Graph colourings of the Design view. */
export type Overlay = 'off' | 'instability' | 'layers' | 'cycles' | 'hotspots' | 'patterns';
let overlay: Overlay = 'off';

/** The current overlay. */
export const currentOverlay = (): Overlay => overlay;
/** Choose the overlay (applyOverlay draws it). */
export function set(o: Overlay): void { overlay = o; }

/** The design report of the open index. */
const report = (): DesignReport | undefined => state.base?.design;
/** Colours of the layers, in the order design.yml lists them. */
export const LAYER_COLORS = ['#2563eb', '#16a34a', '#d97706', '#0891b2', '#64748b', '#dc2626', '#65a30d', '#c2410c'];
/** Green (0) → amber → red (1). */
export const ramp = (v: number): string => `hsl(${Math.round(130 - 130 * Math.max(0, Math.min(1, v)))}, 70%, 45%)`;

/** Colour the visible boxes for the current overlay (called after every graph render). Colours the innermost drawn box. Patterns use teal. */
export function applyOverlay(): void {
  const r = report(), model = state.model;
  if (!r || !model || overlay === 'off') { graph.setOverlay(null); return; }
  // value per node id, rolled up to the box visible at this level (max wins)
  const vals = new Map<string, number>();
  /** Keep the highest value for the drawn box that holds a node. */
  const put = (id: string, v: number) => { const a = graph.boxOf(model, id); if (a) vals.set(a, Math.max(vals.get(a) ?? -1, v)); };
  const colors = new Map<string, string>();
  if (overlay === 'instability') {
    for (const u of r.units) put(u.id, u.instability);
    for (const [f, c] of Object.entries(r.fileCoupling)) if (c.ca + c.ce) put(f, c.ce / (c.ca + c.ce));
    for (const [id, v] of vals) colors.set(id, ramp(v));
  } else if (overlay === 'layers') {
    const idx = new Map(r.config.layers.map((l, i) => [l, i]));
    for (const [id, l] of Object.entries(r.layerOf)) put(id, idx.get(l) ?? 0);
    for (const [id, v] of vals) colors.set(id, LAYER_COLORS[v % LAYER_COLORS.length]);
  } else if (overlay === 'cycles') {
    for (const c of r.cycles) for (const id of c.nodes) put(id, 1);
    for (const v of r.violations) put(v.from, 1);
    for (const id of vals.keys()) colors.set(id, '#dc2626');
  } else if (overlay === 'hotspots') {
    const count = new Map<string, number>();
    for (const hs of r.hotspots) if (hs.metric !== 'fanIn') { const a = graph.boxOf(model, hs.id); if (a) count.set(a, (count.get(a) || 0) + 1); }
    const max = Math.max(1, ...count.values());
    for (const [id, n] of count) colors.set(id, ramp(0.35 + 0.65 * (n / max)));
  } else if (overlay === 'patterns') {
    for (const p of r.patterns) for (const x of p.participants) put(x.id, 1);
    for (const id of vals.keys()) colors.set(id, '#0d9488');
  }
  graph.setOverlay(colors);
}

/** One-line design summary for the hover card. */
export function designLine(id: string): string | null {
  const r = report();
  if (!r) return null;
  const bits: string[] = [];
  const pats = r.patterns.filter((p) => p.participants.some((x) => x.id === id)).map((p) => `${p.pattern} (${p.participants.find((x) => x.id === id)!.role})`);
  if (pats.length) bits.push(pats.slice(0, 2).join(', '));
  if (r.cycles.some((c) => c.nodes.includes(id))) bits.push('in a dependency cycle');
  const hs = r.hotspots.filter((x) => x.id === id && x.metric !== 'fanIn');
  if (hs.length) bits.push(hs.map((x) => `${x.value} ${x.metric === 'lines' ? 'lines' : x.metric}`).join(', '));
  if (r.layerOf[id]) bits.push(`layer ${r.layerOf[id]}`);
  return bits.length ? bits.join(' · ') : null;
}
