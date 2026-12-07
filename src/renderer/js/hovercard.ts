/*
 * Code Atlas renderer — hover cards on graph nodes and edges.
 *
 * After a short hover a small card describes the thing: for a node its kind,
 * location, signature, docstring, contents, relation counts, findings and the
 * proposal changes touching it; for an edge its relation, confidence mix and
 * underlying links. The card never takes pointer events, hides on pan, zoom or
 * drag, and can be turned off (command "Toggle Hover Cards").
 */
import * as graph from './graphview.js';
import { $, h } from './util.js';
import { state } from './context.js';
import { kindColor, relColor } from './palette.js';
import { describeNode, describeEdgeText, filterFindings } from '../../shared/aggregate.js';
import { designLine } from './designoverlay.js';
import type { LevelLink } from '../../shared/aggregate.js';

const DELAY = 350;
let timer: ReturnType<typeof setTimeout> | undefined;
let card: HTMLElement | null = null;
let on = true;

// Cytoscape does not always report the pointer leaving the canvas (e.g. a jump to another panel).
document.addEventListener('mousemove', (e) => {
  if (!card && !timer) return;
  const cy = document.getElementById('cy');
  if (cy && !cy.contains(e.target as Node)) hide();
}, true);
document.addEventListener('mouseleave', () => hide());

/** Are hover cards enabled? */
export const enabled = () => on;
/** Enable or disable hover cards. */
export function setEnabled(v: boolean): void { on = v; if (!v) hide(); }

/** Hide the hover card. */
export function hide(): void {
  clearTimeout(timer);
  if (card) { card.remove(); card = null; }
}

/** Where a card is anchored in the canvas. */
export interface Anchor { x: number; y: number; w: number; h: number }

/** Show `build()` next to `anchor` (canvas pixel box) after the hover delay. */
export function schedule(anchor: Anchor, build: () => HTMLElement | null): void {
  clearTimeout(timer);
  if (!on) return;
  timer = setTimeout(() => {
    const content = build();
    if (!content) return;
    hide();
    const wrap = $('.canvas-wrap');
    card = h('div.hovercard', { role: 'tooltip' }, content);
    wrap.appendChild(card);
    const W = wrap.clientWidth, H = wrap.clientHeight, cw = card.offsetWidth, ch = card.offsetHeight;
    // Prefer the right of the box, then the left; keep inside the canvas.
    let x = anchor.x + anchor.w + 10;
    if (x + cw > W - 8) x = Math.max(8, anchor.x - cw - 10);
    let y = Math.min(Math.max(8, anchor.y), Math.max(8, H - ch - 8));
    card.style.left = `${x}px`;
    card.style.top = `${y}px`;
  }, DELAY);
}

/** A tag with the colour dot of a kind. */
const tag = (kind: string) => h('span.kind-tag', h('span.dot', { style: { background: kindColor(kind) } }), kind.replace('_', ' '));
/** A labelled row of the card. */
const row = (label: string, value: string | HTMLElement | null) => (value ? h('div.hc-row', h('span.hc-k', label), h('span.hc-v', value)) : null);
/** Format relation counts. */
const counts = (list: [string, number][]) => list.slice(0, 5).map(([r, n]) => `${r.replace('_', ' ')} ${n}`).join(' · ');

/** Build the hover card of a node. */
export function nodeCard(id: string): HTMLElement | null {
  const model = state.model;
  if (!model) return null;
  const find = (key: string) => {
    const i = key.indexOf('/');
    const p = state.proposals.find((x) => x.id === key.slice(0, i));
    const c = p && p.changes.find((x) => x.id === key.slice(i + 1));
    return c ? { op: c.op, seq: c.seq, rationale: c.rationale } : null;
  };
  const d = describeNode(model, id, { findings: filterFindings((state.base && state.base.findings) || undefined, state.filters), change: find });
  if (!d) return null;
  return h('div',
    h('div.hc-head', tag(d.kind), d.test ? h('span.badge.n', 'test') : null, d.status ? h('span.status-tag.status-' + d.status, d.status) : null),
    h('div.hc-name', d.name),
    d.location ? h('div.hc-loc.mono', d.location) : h('div.hc-loc.mono', d.id),
    d.signature ? h('pre.hc-sig', d.signature.length > 220 ? d.signature.slice(0, 219) + '…' : d.signature) : null,
    d.doc ? h('div.hc-doc', d.doc) : d.documentable ? h('div.hc-doc.muted', 'No documentation — click to add') : null,
    row('contains', d.contains.join(', ') || null),
    row('routes', d.routes.join(', ') || null),
    row('out', counts(d.out) || null),
    row('in', counts(d.in) || null),
    designLine(id) ? row('design', designLine(id)) : null,
    d.findings.total ? row('findings', `${d.findings.total}${d.findings.docs ? ` (${d.findings.docs} docs)` : ''}${d.findings.top ? ` · ${d.findings.top}` : ''}`) : null,
    ...d.changes.slice(0, 3).map((c) => h('div.hc-change', h('b', `${c.seq ? '#' + c.seq + ' ' : ''}${c.op || 'change'}`), c.rationale ? ' — ' + c.rationale : '')),
    h('div.hc-hint', 'click: inspect · double-click: open'));
}

/** Build the hover card of a link. Underlying links are matched to the innermost drawn boxes. */
export function edgeCard(link: LevelLink): HTMLElement | null {
  const model = state.model;
  if (!model || !link) return null;
  const name = (id: string) => (model.get(id) || { name: id }).name;
  /** The drawn box that holds a node. */
  const under = (id: string) => graph.boxOf(model, id);
  const links = model.edges.filter((e) => e.relation === link.relation && under(e.from) === link.from && under(e.to) === link.to).slice(0, 4);
  const conf = Object.entries(link.byConfidence).map(([c, n]) => `${c} ${n}`).join(' · ');
  return h('div',
    h('div.hc-head', h('span.kind-tag', h('span.dot', { style: { background: relColor(link.relation) } }), link.relation.replace('_', ' ')), link.status ? h('span.status-tag.status-' + link.status, link.status) : null),
    h('div.hc-name', `${name(link.from)} → ${name(link.to)}`),
    row('links', `${link.edges} underlying${link.count > link.edges ? ` · ${link.count} references` : ''}`),
    row('confidence', conf),
    ...links.map((e) => h('div.hc-link', describeEdgeText(model, e), e.resolution && /^(ai|rule:)/.test(e.resolution) ? h('span.muted', `  [${e.resolution}]`) : null)),
    links.length < link.edges ? h('div.muted.small', `… ${link.edges - links.length} more`) : null,
    link.cross ? h('div.hc-hint', 'cross-service link') : null);
}
