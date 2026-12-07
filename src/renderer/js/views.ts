/*
 * Code Atlas renderer — the views of the center area: Graph (the drill-down graph) and three views of the files and
 * their dependencies, after Flare (https://github.com/AlgoNoRhythm/Flare, MIT licence), re-implemented here:
 *
 *   Canvas      a card per file in columns by dependency depth; hover shows what it imports and what imports it,
 *               Shift+click two files for the path between them
 *   Wheel       files on a ring grouped by folder, dependencies as chords; click pins a file's chords
 *   Districts   a treemap of folders and files, area = lines of code; double-click a folder to open it
 *
 * Every view shows the files of the scope (Settings ▸ Views: scope): the current level (follows the breadcrumb) or
 * the full repository, and is coloured by the lens (lens.ts). Clicking a file selects it (Inspector), double-click
 * opens it in the editor. The layout math is in src/shared/views.ts.
 */
import { $, h } from './util.js';
import { icon, type IconName } from './icons.js';
import { state } from './context.js';
import * as lens from './lens.js';
import { canvasLayout, fileGraph, symbolGraph, folderTree, polar, shortestPath, treemap, wheelLayout, type FileGraph, type Tile } from '../../shared/views.js';

/** A view of the center area. Flow is the AI SDLC view. */
export type View = 'graph' | 'canvas' | 'wheel' | 'districts' | 'flow';
export const VIEWS: [View, string, string][] = [
  ['graph', 'Graph', 'The drill-down graph of folders, files and symbols'],
  ['canvas', 'Canvas', 'Files in columns by dependency depth: hover a file to see what it imports and what imports it'],
  ['wheel', 'Wheel', 'Files on a ring grouped by folder, dependencies as chords across it'],
  ['districts', 'Districts', 'A treemap of folders and files: area is lines of code'],
  ['flow', 'Flow', 'The AI SDLC of a change: understand, ask, plan, implement, test, verify, document, commit'],
];

/** The icon of each view in the view bar. */
const VIEW_ICON: Record<View, IconName> = { graph: 'graph', canvas: 'columns', wheel: 'wheel', districts: 'treemap', flow: 'flow' };

const SVG = 'http://www.w3.org/2000/svg';
/** Create an SVG element with attributes. */
function s(tag: string, attrs: Record<string, string | number> = {}, ...kids: (SVGElement | string)[]): SVGElement {
  const el = document.createElementNS(SVG, tag) as SVGElement;
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  for (const k of kids) el.append(k);
  return el;
}

let view: View = 'graph';
/** Draws the Flow view (set by the app, so the views stay free of the AI modules; absent in the IDE's graph webview). */
let flowRenderer: ((host: HTMLElement) => void | Promise<void>) | null = null;
/** Set what draws the Flow view. */
export function setFlowRenderer(fn: typeof flowRenderer): void { flowRenderer = fn; }
let handlers: {
  /** select a file (Inspector), or clear the selection */
  select(id: string | null): void;
  /** open a file in the editor */
  open(id: string): void;
  /** open a folder (path) as the level */
  openFolder(dir: string): void;
  /** the view or lens changed: redraw */
  changed(): void;
} | null = null;
/** Pan and zoom per view. */
const xf: Record<string, { x: number; y: number; k: number } | null> = { canvas: null, wheel: null, districts: null };
let lastKey = '';
let pinned: string | null = null;
let pathFrom: string | null = null;

/** The current view. */
export const current = (): View => view;

/** Hook the app's actions and wire the view bar (icon tabs per view, the lens picker chip and its key) and pan / zoom. Moves the graph layout picker into the bar, next to the Graph tab. The layout picker goes where the lens picker is. The Flow view handles its own clicks (no pan, zoom or selection). */
export function init(h0: NonNullable<typeof handlers>): void {
  handlers = h0;
  const bar = $('#viewBar');
  bar.textContent = '';
  bar.append(
    h('div.view-seg', { role: 'tablist', 'aria-label': 'View' }, ...VIEWS.map(([v, t, tip], i) => h('button.view-tab', { 'data-view': v, title: `${tip} (Ctrl/Cmd+Shift+${i + 1})`, role: 'tab', onclick: () => setView(v) }, icon(VIEW_ICON[v]), h('span', t)))),
    h('span.view-sep'),
    h('label.lens-pick.view-pick', { title: 'Lens: colour the view by a measure (Ctrl/Cmd+Shift+K)' }, icon('lens'),
      h('select#lensSelect', { 'aria-label': 'Lens', onchange: (e: Event) => setLens((e.target as HTMLSelectElement).value as lens.Lens) },
        ...lens.LENSES.map(([v, t, , , tip]) => h('option', { value: v, title: tip }, v === 'none' ? 'No lens' : t))),
      icon('chevron-down', 'lens-caret')),
    h('span#lensKey'),
  );
  // the graph layout (Auto, Layered…) belongs to the Graph view: it sits next to its tab and shows only there
  const lay = document.getElementById('layout');
  if (lay) {
    const wrap = (lay.closest('.sel') as HTMLElement | null) || lay;
    const pick = h('div.view-pick.view-layout', { title: 'Graph layout' }, icon('layout'), wrap);
    bar.querySelector('.view-sep')?.after(pick);
  }
  const host = $('#altView');
  let drag: { x: number; y: number } | null = null;
  host.addEventListener('mousedown', (e) => { if (view === 'flow') return; if (e.button === 0 && !(e.target as Element).closest('[data-id]')) drag = { x: e.clientX, y: e.clientY }; });
  window.addEventListener('mousemove', (e) => {
    const t = xf[view];
    if (!drag || !t) return;
    t.x += e.clientX - drag.x; t.y += e.clientY - drag.y; drag = { x: e.clientX, y: e.clientY };
    applyXf();
  });
  window.addEventListener('mouseup', () => { drag = null; });
  host.addEventListener('wheel', (e) => {
    const t = xf[view];
    if (!t) return;
    e.preventDefault();
    const r = host.getBoundingClientRect(), mx = e.clientX - r.left, my = e.clientY - r.top;
    const k = Math.max(0.05, Math.min(8, t.k * Math.exp(-e.deltaY * 0.0015)));
    t.x = mx - ((mx - t.x) * k) / t.k; t.y = my - ((my - t.y) * k) / t.k; t.k = k;
    applyXf();
  }, { passive: false });
  host.addEventListener('click', (e) => {
    // the Flow view's cards handle their own clicks (a card's button may already have switched the view to the graph)
    if (view === 'flow' || (e.target as Element).closest('#flowView') || !(e.target as Element).isConnected) return;
    const el = (e.target as Element).closest('[data-id]') as SVGElement | null;
    if (!el) { pinned = null; pathFrom = null; mark(null); handlers!.select(null); return; }
    const id = el.dataset.id!;
    if (el.dataset.dir) return;
    if (view === 'canvas' && e.shiftKey) { showPath(id); return; }
    pinned = view === 'wheel' && pinned !== id ? id : null;
    pathFrom = id;
    handlers!.select(id);
    mark(id);
  });
  host.addEventListener('dblclick', (e) => {
    if (view === 'flow') return;
    const el = (e.target as Element).closest('[data-id]') as SVGElement | null;
    if (!el) { fit(); return; }
    if (el.dataset.dir) handlers!.openFolder(el.dataset.id!);
    else handlers!.open(el.dataset.id!);
  });
  host.addEventListener('mouseover', (e) => {
    if (view === 'flow') return;
    const el = (e.target as Element).closest('[data-id]') as SVGElement | null;
    if (!pinned) mark(el && !el.dataset.dir ? el.dataset.id! : state.selected);
  });
  syncBar();
}

/** Switch the view. Reports the change (atlas:view) so the Flow view knows when the user left it. */
export function setView(v: View): void {
  const prev = view;
  view = VIEWS.some((x) => x[0] === v) ? v : 'graph';
  if (prev !== view) window.dispatchEvent(new CustomEvent('atlas:view', { detail: { view, prev } }));
  syncBar();
  handlers && handlers.changed();
}
/** The next view (wraps). */
export function nextView(): void { setView(VIEWS[(VIEWS.findIndex((x) => x[0] === view) + 1) % VIEWS.length][0]); }

/** Set the lens and redraw. */
export function setLens(l: lens.Lens): void {
  lens.set(l);
  syncBar();
  handlers && handlers.changed();
}

/** Reflect the view and lens in the bar (selected tab, lens picker tinted when a lens is set, the key); show the graph or the other view. The layout picker shows only in the Graph view. One picker: layout in the Graph, lens in the other views. The lens picker in every view, the layout picker in the Graph. The lens picker hides in the Flow view. */
function syncBar(): void {
  for (const b of document.querySelectorAll<HTMLElement>('#viewBar [data-view]')) { b.classList.toggle('on', b.dataset.view === view); b.setAttribute('aria-selected', String(b.dataset.view === view)); }
  const sel = document.getElementById('lensSelect') as HTMLSelectElement | null;
  if (sel) { sel.value = lens.current(); sel.closest('.lens-pick')?.classList.toggle('on', lens.current() !== 'none'); }
  const k = document.getElementById('lensKey');
  if (k) { k.textContent = ''; k.append(lens.key()); }
  document.body.classList.toggle('alt-on', view !== 'graph');
  const lay = document.querySelector<HTMLElement>('#viewBar .view-layout');
  if (lay) lay.hidden = view !== 'graph';
  const lp = document.querySelector<HTMLElement>('#viewBar .lens-pick');
  if (lp) lp.hidden = view === 'flow';
  document.body.classList.toggle('flow-on', view === 'flow');
  // both in the Graph (layout and lens); the lens alone in the other views
  $('#altView').hidden = view === 'graph';
}

/** The folder the views show: the current level (as a folder path) or '' for the whole repository. */
function scopeContainer(): string {
  return state.settings.viewScope === 'full' ? '' : state.container || '';
}

/** The file graph of the scope, with the graph's filters. Inside a file or class: its symbols (symbolGraph). */
export function data(): FileGraph {
  const model = state.model!;
  const c = scopeContainer();
  const n = c ? model.get(c) : null;
  // a file or a class is a level too: its symbols and the links between them
  if (n && !/^(dir|package|repository|module|namespace)$/.test(n.kind)) return symbolGraph(model, c);
  return fileGraph(model, c, { showTests: state.filters.showTests, loc: (id) => model.get(id)?.fileMetrics?.loc || 0 });
}

/** Redraw the current view (after the level, filters, selection, lens or scope changed). Graph draws itself. The Flow view renders its stages through the renderer the app set (none in the IDE's graph webview). */
export function render(): void {
  syncBar();
  if (view === 'flow') { if (flowRenderer) void flowRenderer($('#altView')); return; }
  if (view === 'graph' || !state.model) return;
  const g = data();
  const key = view + '|' + scopeContainer() + '|' + g.files.length + '|' + g.links.length;
  const host = $('#altView');
  host.textContent = '';
  const w = host.clientWidth || 800, ht = host.clientHeight || 600;
  const svg = s('svg', { class: 'alt-svg', width: '100%', height: '100%' });
  const root = s('g', { class: 'alt-root' });
  svg.append(root);
  host.append(svg);
  if (!g.files.length) { host.append(h('div.alt-empty.muted', 'No files here. Change the scope in Settings ▸ Views, or go up a level.')); return; }
  let bounds = { w, h: ht };
  if (view === 'canvas') bounds = drawCanvas(root, g);
  else if (view === 'wheel') bounds = drawWheel(root, g);
  else bounds = drawDistricts(root, g, w - 24, ht - 24);
  if (!xf[view] || key !== lastKey) xf[view] = fitXf(bounds, w, ht);
  lastKey = key;
  applyXf();
  mark(pinned || state.selected);
}

/** Fit a content box in the host. */
function fitXf(b: { w: number; h: number }, w: number, ht: number): { x: number; y: number; k: number } {
  const k = Math.min(1.4, Math.max(0.05, Math.min((w - 40) / Math.max(1, b.w), (ht - 70) / Math.max(1, b.h))));
  return { k, x: (w - b.w * k) / 2, y: 50 + (ht - 70 - b.h * k) / 2 };
}
/** Fit the current view in the window. */
export function fit(): void {
  if (view === 'graph') return;
  xf[view] = null;
  render();
}
/** Apply the current pan and zoom. */
function applyXf(): void {
  const t = xf[view], g = document.querySelector('#altView .alt-root');
  if (t && g) g.setAttribute('transform', `translate(${t.x},${t.y}) scale(${t.k})`);
}

/** The fill of a file: its lens colour, or its folder's colour with no lens. */
function fillOf(id: string, dir: string): string {
  if (lens.current() === 'none') return lens.folderColor(dir);
  const v = lens.valueOf(id);
  return v === undefined ? 'var(--chip)' : lens.ramp(v);
}

/** Show the selection in the current view (with what it imports and what imports it). */
export function showSelection(id: string | null): void { if (view !== 'graph' && !pinned) mark(id); }

/** Highlight a file with what it imports and what imports it (null clears). */
function mark(id: string | null): void {
  const root = document.querySelector('#altView .alt-root');
  if (!root) return;
  root.classList.toggle('has-hl', !!id && !!root.querySelector(`[data-id="${cssEsc(id)}"]`));
  for (const el of root.querySelectorAll('.hl, .hl-in, .hl-out, .is-sel, .on-path')) el.classList.remove('hl', 'hl-in', 'hl-out', 'is-sel', 'on-path');
  if (!id) return;
  const me = root.querySelector(`[data-id="${cssEsc(id)}"]`);
  if (!me) return;
  me.classList.add('hl', 'is-sel');
  for (const l of root.querySelectorAll<SVGElement>('[data-from]')) {
    if (l.dataset.from === id) { l.classList.add('hl-out'); root.querySelector(`[data-id="${cssEsc(l.dataset.to!)}"]`)?.classList.add('hl'); }
    if (l.dataset.to === id) { l.classList.add('hl-in'); root.querySelector(`[data-id="${cssEsc(l.dataset.from!)}"]`)?.classList.add('hl'); }
  }
}

/** Highlight the shortest dependency path from the last clicked file to this one (Canvas, Shift+click). */
function showPath(to: string): void {
  const root = document.querySelector('#altView .alt-root');
  if (!root || !pathFrom) { pathFrom = to; mark(to); return; }
  const p = shortestPath(data(), pathFrom, to);
  mark(null);
  if (!p) { root.classList.remove('has-hl'); return; }
  root.classList.add('has-hl');
  const on = new Set(p);
  for (const id of p) root.querySelector(`[data-id="${cssEsc(id)}"]`)?.classList.add('hl', 'on-path');
  for (const l of root.querySelectorAll<SVGElement>('[data-from]')) {
    const i = p.indexOf(l.dataset.from!);
    if (on.has(l.dataset.from!) && on.has(l.dataset.to!) && (p[i + 1] === l.dataset.to || p[i - 1] === l.dataset.to)) l.classList.add('hl-out', 'on-path');
  }
}

/** Escape a value for an attribute selector. */
const cssEsc = (v: string) => v.replace(/["\\]/g, '\\$&');
/** Cut a label to a length. */
const cut = (t: string, n: number) => (t.length > n ? t.slice(0, n - 1) + '…' : t);

// ------------------------------------------------------------ Canvas

/** Draw the Canvas view; returns the content size. */
function drawCanvas(root: SVGElement, g: FileGraph): { w: number; h: number } {
  const card = { w: 180, h: 34, gapX: 90, gapY: 10 };
  const pos = canvasLayout(g, card);
  const links = s('g', { class: 'alt-links' }), cards = s('g', { class: 'alt-cards' });
  let W = 0, H = 0;
  for (const l of g.links) {
    const a = pos.get(l.from), b = pos.get(l.to);
    if (!a || !b) continue;
    // from the importer's left side to the imported file's right side (dependencies sit to the left)
    const x1 = a.x, y1 = a.y + card.h / 2, x2 = b.x + card.w, y2 = b.y + card.h / 2, mx = (x1 + x2) / 2;
    links.append(s('path', { d: `M${x1},${y1} C${mx},${y1} ${mx},${y2} ${x2},${y2}`, class: 'alt-link', 'data-from': l.from, 'data-to': l.to }));
  }
  for (const f of g.files) {
    const p = pos.get(f.id)!;
    W = Math.max(W, p.x + card.w); H = Math.max(H, p.y + card.h);
    cards.append(s('g', { class: 'alt-card', 'data-id': f.id, transform: `translate(${p.x},${p.y})` },
      s('title', {}, `${f.path}\n${f.loc} lines${lensNote(f.id)}`),
      s('rect', { width: card.w, height: card.h, rx: 6, class: 'card-bg' }),
      s('rect', { width: 5, height: card.h, rx: 2, fill: fillOf(f.id, f.dir) }),
      s('text', { x: 12, y: 14, class: 'card-name' }, cut(f.name, 24)),
      s('text', { x: 12, y: 27, class: 'card-sub' }, cut(`${f.dir || '/'} · ${f.loc} lines`, 30))));
  }
  const heads = new Map<number, number>();
  for (const p of pos.values()) heads.set(p.col, Math.min(heads.get(p.col) ?? Infinity, p.x));
  for (const [c, x] of heads) root.append(s('text', { x, y: -12, class: 'col-head' }, c === 0 ? 'depends on nothing here' : `depth ${c}`));
  root.append(links, cards);
  return { w: W, h: H + 20 };
}

/** The lens value as a tooltip line. */
function lensNote(id: string): string {
  const v = lens.current() === 'none' ? undefined : lens.valueOf(id);
  const l = lens.LENSES.find((x) => x[0] === lens.current());
  return v === undefined || !l ? '' : `\n${l[1]}: ${Math.round(v * 100)} %`;
}

// ------------------------------------------------------------ Wheel

/** Draw the Wheel view; returns the content size. */
function drawWheel(root: SVGElement, g: FileGraph): { w: number; h: number } {
  const n = g.files.length;
  const R = Math.max(180, Math.min(1400, n * 5.5));
  const pad = n <= 400 ? 170 : 40, cx = R + pad, cy = R + pad;
  const { angle, groups } = wheelLayout(g);
  const links = s('g', { class: 'alt-links' }), dots = s('g', { class: 'alt-dots' }), arcs = s('g', { class: 'alt-arcs' });
  for (const l of g.links) {
    const a = angle.get(l.from), b = angle.get(l.to);
    if (a === undefined || b === undefined) continue;
    const p = polar(cx, cy, R - 8, a), q = polar(cx, cy, R - 8, b);
    links.append(s('path', { d: `M${p.x},${p.y} Q${cx},${cy} ${q.x},${q.y}`, class: 'alt-link chord', 'data-from': l.from, 'data-to': l.to }));
  }
  for (const gr of groups) {
    const a = polar(cx, cy, R + 12, gr.start), b = polar(cx, cy, R + 12, gr.end);
    const large = gr.end - gr.start > Math.PI ? 1 : 0;
    arcs.append(s('path', { d: `M${a.x},${a.y} A${R + 12},${R + 12} 0 ${large} 1 ${b.x},${b.y}`, class: 'wheel-arc', stroke: lens.folderColor(gr.dir), 'data-id': 'dir:' + gr.dir, 'data-dir': '1' }, s('title', {}, gr.dir || '/')));
    const mid = (gr.start + gr.end) / 2, m = polar(cx, cy, R + 26, mid);
    if (gr.end - gr.start > 0.12 || groups.length <= 12) {
      const deg = (mid * 180) / Math.PI;
      const flip = deg > 90 && deg < 270;
      arcs.append(s('text', { x: m.x, y: m.y, class: 'wheel-dir', 'text-anchor': 'middle', transform: `rotate(${flip ? deg + 180 : deg},${m.x},${m.y})` }, cut(gr.dir.split('/').pop() || '/', 22)));
    }
  }
  const showNames = n <= 400;
  for (const f of g.files) {
    const a = angle.get(f.id)!, p = polar(cx, cy, R, a);
    const dot = s('g', { class: 'alt-dot', 'data-id': f.id }, s('title', {}, `${f.path}\n${f.loc} lines${lensNote(f.id)}`), s('circle', { cx: p.x, cy: p.y, r: 4.5, fill: fillOf(f.id, f.dir) }));
    if (showNames) {
      const t = polar(cx, cy, R + 40, a), deg = (a * 180) / Math.PI - 90, flip = deg > 90;
      dot.append(s('text', { x: t.x, y: t.y, class: 'wheel-name', 'text-anchor': flip ? 'end' : 'start', 'dominant-baseline': 'middle', transform: `rotate(${flip ? deg + 180 : deg},${t.x},${t.y})` }, cut(f.name, 28)));
    }
    dots.append(dot);
  }
  root.append(links, arcs, dots);
  return { w: 2 * (R + pad), h: 2 * (R + pad) };
}

// ------------------------------------------------------------ Districts

/** Draw the Districts view; returns the content size. Inside a file the tiles are its symbols, grouped by kind. */
function drawDistricts(root: SVGElement, g: FileGraph, w: number, ht: number): { w: number; h: number } {
  const base = scopeContainer();
  const baseNode = base ? state.model!.get(base) : null;
  // inside a file or class the tiles are its symbols, grouped by kind; otherwise folders and files
  const basePath = baseNode && /^(dir|package|repository|module|namespace)$/.test(baseNode.kind) ? baseNode.path || base : '';
  const t = treemap(folderTree(g, basePath), { x: 0, y: 0, w: Math.max(300, w), h: Math.max(200, ht) });
  const dirOf = new Map(g.files.map((f) => [f.id, f.dir]));
  /** Draw a tile and its children. */
  const draw = (x: Tile) => {
    if (x.dir) {
      if (x.depth > 0) {
        const id = x.id.slice(4);
        root.append(s('g', { class: 'district', 'data-id': id, 'data-dir': '1' }, s('title', {}, `${id || '/'}\n${x.value} lines — double-click to open`),
          s('rect', { x: x.x, y: x.y, width: Math.max(0, x.w), height: Math.max(0, x.h), rx: 3, class: 'district-bg' }),
          ...(x.w > 40 ? [s('text', { x: x.x + 4, y: x.y + 12, class: 'district-name' }, cut(x.label, Math.max(3, Math.floor(x.w / 6.5))))] : [])));
      }
      for (const c of x.children || []) draw(c);
      return;
    }
    const tile = s('g', { class: 'tile', 'data-id': x.id }, s('title', {}, `${x.id}\n${x.value} lines${lensNote(x.id)}`),
      s('rect', { x: x.x + 0.5, y: x.y + 0.5, width: Math.max(0, x.w - 1), height: Math.max(0, x.h - 1), fill: fillOf(x.id, dirOf.get(x.id) || ''), class: 'tile-bg' }));
    if (x.w > 34 && x.h > 14) tile.append(s('text', { x: x.x + 4, y: x.y + 12, class: 'tile-name' }, cut(x.label, Math.max(3, Math.floor(x.w / 6.5)))));
    root.append(tile);
  };
  draw(t);
  return { w: t.w, h: t.h };
}

/** Zoom the current view around its middle. */
export function zoomBy(f: number): void {
  const t = xf[view];
  if (view === 'graph' || !t) return;
  const host = $('#altView'), mx = host.clientWidth / 2, my = host.clientHeight / 2;
  const k = Math.max(0.05, Math.min(8, t.k * f));
  t.x = mx - ((mx - t.x) * k) / t.k; t.y = my - ((my - t.y) * k) / t.k; t.k = k;
  applyXf();
}
