/* Code Atlas renderer — Cytoscape graph for one drill-down level, with inner contents drawn inside their boxes. */
import type { Core, ElementDefinition, LayoutOptions, StylesheetStyle, NodeSingular } from 'cytoscape';
import { css } from './util.js';
import { kindColor, kindTint, relColor } from './palette.js';
import type { Model } from '../../shared/model.js';
import type { Badge, FindingBadge, Level, LevelLink } from '../../shared/aggregate.js';
import type { IndexNode } from '../../shared/types.js';
import { anchorShift, nearestTo } from '../../shared/views.js';

/** Callbacks the graph reports to. `onToggle` is the expand / collapse button of a box. */
export interface GraphHandlers {
  onSelect(id: string | null): void;
  onOpen(id: string): void;
  onEdge(link: LevelLink): void;
  /** the expand / collapse button in a box's top-right corner was clicked */
  onToggle?(id: string): void;
  /** hover (after the delay is applied by the card): anchor in canvas pixels */
  onHover?(target: { node?: string; link?: LevelLink }, anchor: { x: number; y: number; w: number; h: number }): void;
  onHoverEnd?(): void;
}

let cy: Core | null = null;
let handlers: GraphHandlers | null = null;
let measureCtx: CanvasRenderingContext2D | null = null;
let lastLevelKey: string | null = null;

/** Width of text at the node font. */
function textWidth(s: string, bold?: boolean): number {
  if (!measureCtx) measureCtx = document.createElement('canvas').getContext('2d');
  if (!measureCtx) return s.length * 7;
  measureCtx.font = `${bold ? '600 ' : ''}11px ${css('--font') || 'sans-serif'}`;
  return measureCtx.measureText(s).width;
}

/** Is the dark theme active? */
const isDark = () => document.documentElement.dataset.theme === 'dark';

/** Size of the expand / collapse button in a box's corner, and the corner area that counts as a click on it. */
const BTN = 13, HIT = 20;

/** The expand (+) or collapse (−) button as an SVG image, in the theme's colours. */
function toggleIcon(open: boolean): string {
  const fg = css('--muted') || '#666', bg = css('--canvas') || '#fff';
  const bar = open ? '' : '<path d="M6.5 3.5v6"/>';
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="13" height="13" viewBox="0 0 13 13"><rect x="0.5" y="0.5" width="12" height="12" rx="3" fill="${bg}" stroke="${fg}"/><g stroke="${fg}" stroke-width="1.4" stroke-linecap="round"><path d="M3.5 6.5h6"/>${bar}</g></svg>`;
  return 'data:image/svg+xml;utf8,' + encodeURIComponent(svg);
}

/** The graph stylesheet for the current theme. Open boxes (compound nodes) get a title above and a light fill; boxes with contents get an expand / collapse button. The selected box is outlined in the focus colour. */
function style(): StylesheetStyle[] {
  const v = css;
  /** Style of the expand (closed box) or collapse (open box) button in the top-right corner. */
  const btn = (open: boolean) => ({ 'background-image': toggleIcon(open), 'background-width': BTN, 'background-height': BTN,
    'background-position-x': '100%', 'background-position-y': '0%', 'background-offset-x': -5, 'background-offset-y': 5,
    'background-clip': 'none', 'background-image-containment': 'over', 'background-image-opacity': 0.9 });
  const heat = (cls: string, color: string, pad: number, op: number) =>
    ({ selector: `node.${cls}`, style: { 'underlay-color': v(color), 'underlay-padding': pad, 'underlay-opacity': op, 'underlay-shape': 'round-rectangle' } });
  return [
    { selector: 'node', style: {
      shape: 'round-rectangle',
      'background-color': 'data(tint)',
      'background-fill': 'linear-gradient',
      'background-gradient-direction': 'to-right',
      'background-gradient-stop-colors': 'data(grad)',
      'background-gradient-stop-positions': '0% 5px 5px 100%',
      'border-width': 1,
      'border-color': v('--box-border'),
      label: 'data(label)',
      'text-wrap': 'wrap',
      'text-valign': 'center',
      'text-halign': 'center',
      'font-size': 11,
      'line-height': 1.35,
      color: v('--box-text'),
      width: 'data(w)',
      height: 'data(h)',
      'text-max-width': 'data(w)',
      'corner-radius': 6,
    } },
    { selector: 'node[?test]', style: { 'border-style': 'dashed' } },
    { selector: 'node[toggle = "closed"]', style: btn(false) },
    { selector: 'node[toggle = "open"]', style: { ...btn(true), 'background-offset-x': -6, 'background-offset-y': 6 } },
    // A box drawn open, with its inner contents inside it.
    { selector: 'node:parent', style: {
      'background-fill': 'solid', 'background-color': 'data(tint)', 'background-opacity': 0.45,
      'border-color': 'data(kc)', 'border-width': 1.5, 'border-opacity': 0.7,
      label: 'data(title)', 'text-valign': 'top', 'text-halign': 'center', 'text-margin-y': -3, 'font-weight': 600,
      padding: `${PAD}px`, 'corner-radius': 10, 'min-width': 'data(w)',
    } },
    { selector: 'node[?drill]', style: { 'border-width': 1.5 } },
    { selector: 'node[finding = "error"]', style: { 'border-color': v('--sev-error'), 'border-width': 2 } },
    { selector: 'node[finding = "warning"]', style: { 'border-color': v('--sev-warning'), 'border-width': 2 } },
    { selector: 'node[status = "added"]', style: { 'border-color': v('--added'), 'border-width': 2.5, 'background-gradient-stop-colors': 'data(gradAdded)' } },
    { selector: 'node[status = "removed"]', style: { 'border-color': v('--removed'), 'border-width': 2.5, 'border-style': 'dashed', 'background-gradient-stop-colors': 'data(gradRemoved)' } },
    { selector: 'node[status = "modified"]', style: { 'border-color': v('--modified'), 'border-width': 2.5, 'background-gradient-stop-colors': 'data(gradModified)' } },
    { selector: 'node[?changed]', style: { 'border-color': v('--modified'), 'border-width': 2 } },
    { selector: 'node:selected', style: { 'border-color': v('--focus'), 'border-width': 3 } },
    heat('heat-0', '--impact-seed', 7, 0.55),
    heat('heat-1', '--impact-1', 6, 0.55),
    heat('heat-2', '--impact-2', 5, 0.5),
    heat('heat-3', '--impact-3', 4, 0.5),
    { selector: 'node.ov', style: { 'border-color': 'data(ov)', 'border-width': 4, 'border-opacity': 1 } },
    { selector: 'edge', style: {
      width: 'data(width)',
      'line-color': 'data(color)',
      'target-arrow-color': 'data(color)',
      'target-arrow-shape': 'triangle',
      'arrow-scale': 0.75,
      'curve-style': 'bezier',
      'control-point-step-size': 22,
      label: 'data(label)',
      'font-size': 9,
      color: v('--muted'),
      'text-background-color': v('--canvas'),
      'text-background-opacity': 0.9,
      'text-background-padding': '1',
      'text-rotation': 'autorotate',
      opacity: 0.9,
    } },
    { selector: 'edge[confidence = "ambiguous"]', style: { 'line-style': 'dashed', 'line-color': v('--conf-ambiguous'), 'target-arrow-color': v('--conf-ambiguous') } },
    { selector: 'edge[?cross]', style: { 'line-style': 'dotted', width: 'data(widthCross)' } },
    { selector: 'edge[status = "added"]', style: { 'line-color': v('--added'), 'target-arrow-color': v('--added'), width: 3, 'line-style': 'solid' } },
    { selector: 'edge[status = "removed"]', style: { 'line-color': v('--removed'), 'target-arrow-color': v('--removed'), width: 3, 'line-style': 'dashed' } },
    { selector: 'edge[status = "modified"]', style: { 'line-color': v('--modified'), 'target-arrow-color': v('--modified') } },
    { selector: 'edge.hover', style: { label: 'data(fullLabel)', 'z-index': 10, opacity: 1, color: v('--text') } },
    { selector: 'edge:selected', style: { width: 4, opacity: 1 } },
    { selector: '.faded', style: { opacity: 0.13, 'text-opacity': 0.25 } },
    { selector: 'edge.faded', style: { opacity: 0.06 } },
  ] as unknown as StylesheetStyle[];
}

/** Is this point (graph coordinates) on the expand / collapse button in the box's top-right corner? */
function onButton(n: NodeSingular, p: { x: number; y: number } | undefined): boolean {
  if (!p || !n.data('toggle')) return false; // events sent from code have no position
  const bb = n.boundingBox({ includeLabels: false, includeOverlays: false } as never);
  return p.x >= bb.x2 - HIT && p.y <= bb.y1 + HIT;
}

/** Create the graph in a container. A click on a box's corner button toggles it instead of selecting it; a double-click there does not drill in. */
export function init(container: HTMLElement, h: GraphHandlers): Core {
  handlers = h;
  cy = cytoscape({ container, style: style(), wheelSensitivity: 0.25, minZoom: 0.08, maxZoom: 3, boxSelectionEnabled: false, selectionType: 'single' });
  cy.on('tap', 'node', (e) => {
    if (!handlers) return;
    const n = e.target as NodeSingular;
    if (onButton(n, e.position) && handlers.onToggle) { handlers.onToggle(n.id()); return; }
    handlers.onSelect(n.id());
  });
  // A double-click on the button is two toggles, not a drill-in.
  cy.on('dbltap', 'node', (e) => { if (handlers && !onButton(e.target as NodeSingular, e.position)) handlers.onOpen(e.target.id()); });
  cy.on('tap', 'edge', (e) => handlers && handlers.onEdge(e.target.data('link') as LevelLink));
  cy.on('tap', (e) => { if (e.target === cy && handlers) handlers.onSelect(null); });
  cy.on('dbltap', (e) => { if (cy && e.target === cy) cy.fit(undefined, 40); });
  cy.on('mouseover', 'edge', (e) => {
    e.target.addClass('hover');
    const m = e.target.renderedMidpoint();
    if (handlers && handlers.onHover) handlers.onHover({ link: e.target.data('link') as LevelLink }, { x: m.x, y: m.y, w: 0, h: 0 });
  });
  cy.on('mouseout', 'edge', (e) => { e.target.removeClass('hover'); if (handlers && handlers.onHoverEnd) handlers.onHoverEnd(); });
  cy.on('mouseover', 'node', (e) => {
    container.style.cursor = 'pointer';
    const b = e.target.renderedBoundingBox();
    if (handlers && handlers.onHover) handlers.onHover({ node: e.target.id() }, { x: b.x1, y: b.y1, w: b.w, h: b.h });
  });
  cy.on('mouseout', 'node', () => { container.style.cursor = ''; if (handlers && handlers.onHoverEnd) handlers.onHoverEnd(); });
  cy.on('viewport drag grab tapstart', () => { if (handlers && handlers.onHoverEnd) handlers.onHoverEnd(); });
  return cy;
}

/** Element data of a box. `parent` is the drawn box it sits in. `toggle` marks a box with contents as open or closed (drawn as its button). */
function nodeData(n: IndexNode, model: Model, badge: Badge | undefined, fb?: FindingBadge, parent?: string, toggle?: 'open' | 'closed'): Record<string, unknown> {
  const kids = model.childrenOf(n.id).length;
  const name = n.name || n.id;
  const line1 = kids ? `${name} (${kids})` : name;
  let tag = (n.kind === 'repository' || n.kind === 'package') && n.language ? `${n.kind} · ${n.language}` : n.kind;
  if (n.routes && n.routes.length) tag += ` · ${n.routes[0].method || 'ANY'} ${n.routes[0].path}${n.routes.length > 1 ? ' +' + (n.routes.length - 1) : ''}`;
  let changes = '';
  if (badge && badge.total) {
    const bits: string[] = [];
    if (badge.added) bits.push('+' + badge.added);
    if (badge.removed) bits.push('−' + badge.removed);
    if (badge.modified) bits.push('~' + badge.modified);
    changes = '  ' + bits.join(' ');
  }
  let found = '';
  if (fb && fb.total) {
    const rules = fb.total - fb.docs;
    found = (rules ? `  ⚑${rules}` : '') + (fb.docs ? `  ✎${fb.docs}` : '');
  }
  const line2 = tag + changes + found;
  const w = Math.max(64, Math.min(320, Math.max(textWidth(line1, true), textWidth(line2)) + 30 + (toggle ? 2 * HIT : 0)));
  const tint = kindTint(n.kind, isDark());
  const kc = kindColor(n.kind);
  const g = (c: string) => `${kc} ${kc} ${c} ${c}`;
  return {
    id: n.id, label: `${line1}\n${line2}`, title: `${name} · ${line2}`, kind: n.kind, kc, parent, toggle, status: n.status || null,
    changed: !n.status && badge && badge.total > 0 ? true : undefined,
    finding: fb ? (fb.error ? 'error' : fb.warning ? 'warning' : undefined) : undefined,
    test: n.test ? true : undefined, drill: kids > 0 ? true : undefined,
    tint, grad: g(tint), gradAdded: g(css('--added-bg')), gradRemoved: g(css('--removed-bg')), gradModified: g(css('--modified-bg')),
    w: Math.round(w), h: 38,
  };
}

/** Element data of a link. */
function edgeData(l: LevelLink): Record<string, unknown> {
  const w = 1.2 + Math.min(4, Math.log2(1 + l.count) * 0.9);
  return {
    id: l.id, source: l.from, target: l.to, relation: l.relation, confidence: l.confidence, status: l.status || null,
    color: relColor(l.relation), width: w, widthCross: w + 0.5, cross: l.cross ? true : undefined,
    label: l.count > 1 ? String(l.count) : '',
    fullLabel: `${l.relation.replace('_', ' ')}${l.count > 1 ? ' ×' + l.count : ''}${l.edges > 1 ? ` (${l.edges} links)` : ''}`,
    link: l,
  };
}

/** Layout options for a level. */
function layoutOptions(name: string, nodes: number, links: number): LayoutOptions {
  const base = { animate: false, fit: true, padding: 40 };
  const sortKey = (n: NodeSingular) => ({ repository: 0, package: 1, dir: 1, module: 2, namespace: 2, file: 3 } as Record<string, number>)[n.data('kind') as string] ?? 5;
  if (name === 'grid' || (name === 'auto' && (links === 0 || links < nodes * 0.15))) {
    return { ...base, name: 'grid', avoidOverlap: true, avoidOverlapPadding: 26, condense: false, spacingFactor: 1.05,
      sort: (a: NodeSingular, b: NodeSingular) => sortKey(a) - sortKey(b) || String(a.data('label')).localeCompare(String(b.data('label'))) } as LayoutOptions;
  }
  if (name === 'concentric') return { ...base, name: 'concentric', minNodeSpacing: 30, concentric: (n: NodeSingular) => n.degree(false), levelWidth: () => 2 } as LayoutOptions;
  if (name === 'circle') return { ...base, name: 'circle', avoidOverlap: true, spacingFactor: 1.1 } as LayoutOptions;
  return { ...base, name: 'dagre', rankDir: name === 'layered' ? 'TB' : 'LR', nodeSep: 18, rankSep: 90, edgeSep: 8, ranker: 'network-simplex' } as unknown as LayoutOptions;
}

/** The layered-layout library (loaded as a script next to the graph library). */
interface Dagre { graphlib: { Graph: new () => DagreGraph }; layout(g: DagreGraph): void }
/** A graph for the layered layout. */
interface DagreGraph {
  /** Set the layout options. */
  setGraph(o: object): void;
  /** The label every new edge gets. */
  setDefaultEdgeLabel(f: () => object): void;
  /** Add a box with its size. */
  setNode(id: string, o: { width: number; height: number }): void;
  /** Add a link. */
  setEdge(a: string, b: string): void;
  /** A box's center after layout. */
  node(id: string): { x: number; y: number };
}

/** Space between an open box's edge and its contents (room for its button, clear of the inner boxes' buttons), and above it for its title. */
const PAD = 24, TITLE = 18;

/**
 * Lay out boxes drawn inside boxes without overlaps: each open box's contents are laid out on their own
 * (innermost first, layered by their links, or packed in rows when they have none), the open box takes
 * the size of its contents, and its parent lays it out as one block.
 Lays out twice when the drawn boxes are larger than estimated, so boxes never overlap. */
function nestedLayout(c: Core, parents: Record<string, string>, rankdir: 'LR' | 'TB'): void {
  const dagre = (window as unknown as { dagre?: Dagre }).dagre;
  const kids = new Map<string, string[]>();
  c.nodes().forEach((n) => { const p = parents[n.id()] || ''; const l = kids.get(p); if (l) l.push(n.id()); else kids.set(p, [n.id()]); });
  const pairs = c.edges().map((e) => [e.source().id(), e.target().id()] as [string, string]);
  /** The box directly inside `p` that holds `id`. */
  const under = (id: string, p: string): string | null => { let x: string | undefined = id; while (x && (parents[x] || '') !== p) x = parents[x]; return x || null; };
  const size = new Map<string, { w: number; h: number }>();
  const rel = new Map<string, { x: number; y: number }>();
  /** Sizes measured after a first pass (what was really drawn), when larger than the estimate. */
  const real = new Map<string, { w: number; h: number }>();
  /** Width and height of a box: its contents' size when open, at least what was drawn. */
  const dims = (id: string) => {
    const est = size.get(id) || { w: Number(c.getElementById(id).data('w')) || 80, h: Number(c.getElementById(id).data('h')) || 38 };
    const r = real.get(id);
    return r ? { w: Math.max(est.w, r.w), h: Math.max(est.h, r.h) } : est;
  };
  /** Lay out the contents of one box, innermost boxes first. */
  const arrange = (p: string): void => {
    const ids = kids.get(p) || [];
    for (const id of ids) if (kids.has(id)) arrange(id);
    const links = new Set<string>();
    for (const [s, t] of pairs) { const a = under(s, p), b = under(t, p); if (a && b && a !== b) links.add(a + '\u0000' + b); }
    const pos = new Map<string, { x: number; y: number }>();
    if (dagre && links.size) {
      const g = new dagre.graphlib.Graph();
      g.setGraph({ rankdir, nodesep: 22, ranksep: 70, edgesep: 8, marginx: 0, marginy: 0 });
      g.setDefaultEdgeLabel(() => ({}));
      for (const id of ids) { const d = dims(id); g.setNode(id, { width: d.w, height: d.h }); }
      for (const k of links) { const [a, b] = k.split('\u0000'); g.setEdge(a, b); }
      dagre.layout(g);
      for (const id of ids) { const q = g.node(id); pos.set(id, { x: q.x, y: q.y }); }
    } else {
      // No links among them: pack in rows about as wide as they are tall.
      const area = ids.reduce((t, id) => { const d = dims(id); return t + (d.w + 24) * (d.h + 24); }, 0);
      const width = Math.max(240, Math.sqrt(area) * 1.5);
      let x = 0, y = 0, row = 0;
      for (const id of ids) {
        const d = dims(id);
        if (x > 0 && x + d.w > width) { x = 0; y += row + 24; row = 0; }
        pos.set(id, { x: x + d.w / 2, y: y + d.h / 2 });
        x += d.w + 24; row = Math.max(row, d.h);
      }
    }
    let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
    for (const id of ids) { const q = pos.get(id)!, d = dims(id); x1 = Math.min(x1, q.x - d.w / 2); x2 = Math.max(x2, q.x + d.w / 2); y1 = Math.min(y1, q.y - d.h / 2); y2 = Math.max(y2, q.y + d.h / 2); }
    const cx = (x1 + x2) / 2, cy = (y1 + y2) / 2;
    for (const id of ids) { const q = pos.get(id)!; rel.set(id, { x: q.x - cx, y: q.y - cy }); }
    if (p) size.set(p, { w: Math.max(x2 - x1 + 2 * PAD, Number(c.getElementById(p).data('w')) || 0), h: y2 - y1 + 2 * PAD + TITLE });
  };
  /** Give the drawn boxes absolute positions from their box's center. */
  const place = (p: string, cx: number, cy: number): void => {
    for (const id of kids.get(p) || []) {
      const r = rel.get(id)!;
      if (kids.has(id)) place(id, cx + r.x, cy + r.y + TITLE / 2);
      else c.getElementById(id).position({ x: cx + r.x, y: cy + r.y });
    }
  };
  // Two passes: the drawn size of a box (its title, labels and badges) can be larger than the estimate, which made
  // neighbouring boxes overlap. Measure what was drawn, then lay out again with the real sizes plus a margin.
  for (let pass = 0; pass < 2; pass++) {
    size.clear(); rel.clear();
    arrange('');
    c.batch(() => place('', 0, 0));
    let grew = false;
    c.nodes().forEach((n) => {
      const bb = n.boundingBox({ includeLabels: true, includeOverlays: false });
      const est = size.get(n.id()) || { w: Number(n.data('w')) || 80, h: Number(n.data('h')) || 38 };
      const w = bb.w + 6, h = bb.h + 6;
      if (w > est.w + 2 || h > est.h + 2) { real.set(n.id(), { w: Math.max(w, est.w), h: Math.max(h, est.h) }); grew = true; }
    });
    if (!grew) break;
  }
}

/** Draw a level in the graph. Inner boxes go inside their parent box, laid out with nestedLayout. Boxes with contents get their open / closed button. */
/**
 * Draw a level. `keepViewport` keeps positions when the boxes are the same. `anchor` keeps zoom and pan after a relayout:
 * the anchor box (or, with `true`, the box nearest the middle of the view) stays where it was on screen.
 */
export function render(level: Level, model: Model, opts: { badges?: Map<string, Badge>; findings?: Map<string, FindingBadge>; layout?: string; keepViewport?: boolean; anchor?: string | true }): void {
  if (!cy) return;
  const c = cy;
  const badges = opts.badges || new Map<string, Badge>();
  const els: ElementDefinition[] = [];
  const parents = level.parents || {};
  const isOpen = new Set(Object.values(parents)), openable = new Set(level.openable || []);
  for (const n of level.nodes) {
    const toggle = openable.has(n.id) ? (isOpen.has(n.id) ? 'open' : 'closed') : undefined;
    els.push({ group: 'nodes', data: nodeData(n, model, badges.get(n.id), opts.findings && opts.findings.get(n.id), parents[n.id], toggle) as ElementDefinition['data'] });
  }
  for (const l of level.links) els.push({ group: 'edges', data: edgeData(l) as ElementDefinition['data'] });
  const key = level.container + '|' + level.nodes.map((n) => n.id).join(',');
  const same = key === lastLevelKey && opts.keepViewport;
  const positions = same ? new Map(c.nodes().map((n) => [n.id(), { ...n.position() }])) : null;
  const zoom = c.zoom(), pan = { ...c.pan() };
  // the anchor: where it is now (model coordinates), to put it back there after the layout
  let anchor: { id: string; at: { x: number; y: number } } | null = null;
  if (opts.anchor && c.nodes().length) {
    const ext = c.extent(), mid = { x: (ext.x1 + ext.x2) / 2, y: (ext.y1 + ext.y2) / 2 };
    const pts = c.nodes().map((n) => ({ id: n.id(), ...n.position() }));
    const id = typeof opts.anchor === 'string' && !c.getElementById(opts.anchor).empty() ? opts.anchor
      : nearestTo(pts.filter((p) => level.nodes.some((n) => n.id === p.id)), mid);
    if (id) anchor = { id, at: { ...c.getElementById(id).position() } };
  }
  c.batch(() => {
    c.elements().remove();
    c.add(els);
  });
  if (positions && positions.size) {
    c.nodes().forEach((n) => { const p = positions.get(n.id()); if (p) n.position(p); });
    c.zoom(zoom); c.pan(pan);
  } else {
    if (Object.keys(parents).length) { nestedLayout(c, parents, opts.layout === 'layered' ? 'TB' : 'LR'); if (!anchor) c.fit(undefined, 40); }
    else c.layout({ ...layoutOptions(opts.layout || 'auto', level.nodes.length, level.links.length), fit: !anchor } as LayoutOptions).run();
    const a = anchor && c.getElementById(anchor.id);
    if (anchor && a && !a.empty()) {
      const d = anchorShift(anchor.at, a.position());
      c.nodes().filter((n) => !n.isParent()).shift(d);
      c.zoom(zoom); c.pan(pan);
      // an opened box that now runs off the window is panned (not zoomed) just enough to show it, top-left first
      const bb = a.renderedBoundingBox({ includeLabels: true }), W = c.width(), H = c.height(), m = 24;
      const dx = bb.x2 > W - m ? Math.max(W - m - bb.x2, m - bb.x1) : 0, dy = bb.y2 > H - m ? Math.max(H - m - bb.y2, m - bb.y1) : 0;
      if (a.isParent() && (dx < 0 || dy < 0)) c.panBy({ x: Math.min(0, dx), y: Math.min(0, dy) });
    } else if (c.zoom() > 1.25) { c.zoom(1.25); c.center(); }
  }
  lastLevelKey = key;
}

/** Select a box in the graph. What is inside the box and the boxes around it stay unfaded. */
export function select(id: string | null): void {
  if (!cy) return;
  cy.elements().removeClass('faded');
  cy.$(':selected').unselect();
  if (!id) return;
  const n = cy.getElementById(id);
  if (n.empty()) return;
  n.select();
  // Keep the box, its links, what is inside it and the boxes drawn around any of them.
  let keep = n.closedNeighborhood().union(n.descendants()).union(n.descendants().connectedEdges());
  keep = keep.union(keep.nodes().ancestors());
  cy.elements().not(keep).addClass('faded');
}

/** Design overlay: visible node id → colour (null clears). */
export function setOverlay(colors: Map<string, string> | null): void {
  if (!cy) return;
  cy.nodes('.ov').removeClass('ov');
  if (!colors) return;
  for (const [id, c] of colors) {
    const n = cy.getElementById(id);
    if (!n.empty()) { n.data('ov', c); n.addClass('ov'); }
  }
}

/** heat: visible node id → depth (0 = seed). */
export function setHeat(heat: Map<string, number> | null): void {
  if (!cy) return;
  cy.nodes().removeClass('heat-0 heat-1 heat-2 heat-3');
  if (!heat) return;
  for (const [id, d] of heat) {
    const n = cy.getElementById(id);
    if (!n.empty()) n.addClass('heat-' + Math.min(3, d));
  }
}

/** Fit the view to these nodes (zoom capped so a single box is not blown up). */
export function fitTo(ids: string[]): void {
  if (!cy) return;
  const eles = cy.nodes().filter((n) => ids.includes(n.id()));
  if (eles.empty()) return;
  cy.stop();
  cy.fit(eles, 90);
  if (cy.zoom() > 1.25) { cy.zoom(1.25); cy.center(eles); }
}

/** Re-apply styles (after a theme change). */
export function restyle(): void { if (cy) cy.style(style()); }
/** Fit the graph in the window. */
export function fit(): void { if (cy) cy.fit(undefined, 40); }
/** Zoom by a factor. Around the selected box when there is one. */
export function zoomBy(f: number): void {
  if (!cy) return;
  const z = Math.max(cy.minZoom(), Math.min(cy.maxZoom(), cy.zoom() * f));
  // zoom around the selected box when it is in view, so it stays where you are looking; else around the middle
  let at = { x: cy.width() / 2, y: cy.height() / 2 };
  const sel = cy.$('node:selected');
  if (sel.nonempty()) {
    const p = (sel.first() as unknown as NodeSingular).renderedPosition();
    if (p.x >= 0 && p.y >= 0 && p.x <= cy.width() && p.y <= cy.height()) at = p;
    else { cy.center(sel.first() as unknown as NodeSingular); at = { x: cy.width() / 2, y: cy.height() / 2 }; }
  }
  cy.animate({ zoom: { level: z, renderedPosition: at }, duration: 120 });
}
/** Is a node drawn at this level? */
export function has(id: string): boolean { return !!cy && !cy.getElementById(id).empty(); }
/** Center the view on a node. */
export function center(id: string): void {
  if (!cy) return;
  const n = cy.getElementById(id);
  if (!n.empty()) cy.animate({ center: { eles: n }, duration: 200 });
}
/** The Cytoscape instance. */
export function instance(): Core | null { return cy; }
/** The innermost drawn box that holds a node (the node itself when drawn), or null when it is outside this level. */
export function boxOf(model: Model, id: string): string | null {
  for (let cur: string | undefined = id; cur; cur = model.get(cur)?.parent || undefined) if (has(cur)) return cur;
  return null;
}
