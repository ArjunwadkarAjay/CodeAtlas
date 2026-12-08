/*
 * Code Atlas renderer — the graph inside Code Atlas on Code OSS (ADR 0043): the entry module of the IDE's graph
 * webview. It reuses the app's graph modules unchanged (graphview, views, lens, filters, hovercard, designoverlay)
 * and only replaces the app around them: the index, settings and findings feedback arrive as messages from the
 * extension; selecting or opening a node, the level and the view go back as messages (the extension opens files in
 * VS Code's editor, which drives the Inspector). Commands of the extension (views, lenses, layouts, zoom, Back /
 * Forward, reveal, highlights, design overlays) arrive as messages too. Colours come from the VS Code theme.
 *
 * Messages in:  index {index, settings, dismissed} · command {name, arg} · highlight {ids} · highlightAt {places} · impact {heat}
 * Messages out: ready · select {id, path, line, endLine} · open {...} · state {view, lens, layout, container}
 */
import { $, h } from './util.js';
import { icon } from './icons.js';
import { state } from './context.js';
import * as graph from './graphview.js';
import * as views from './views.js';
import * as lens from './lens.js';
import * as filters from './filters.js';
import * as hover from './hovercard.js';
import * as overlays from './designoverlay.js';
import { createModel } from '../../shared/model.js';
import { computeLevel, changeBadges, findingBadges, filterFindings } from '../../shared/aggregate.js';
import { apply as applyProposals } from '../../shared/proposal.js';
import type { Proposal, ReviewDecision } from '../../shared/types.js';
import type { CodeAtlasIndex } from '../../shared/types.js';
import type { AppSettings } from '../../shared/ipc.js';

/** The webview API VS Code gives the page. */
declare function acquireVsCodeApi(): { postMessage(msg: unknown): void; getState(): unknown; setState(s: unknown): void };
const vscode = acquireVsCodeApi();

/** Relations drawn as cross-project links. */
const CROSS = new Set(['http_calls', 'messages', 'depends_on']);
/** Show the name-only (ambiguous) links even over the link budget. */
let showNameOnly = false;

/** What the page remembers across reloads of the webview. */
interface Saved { view?: views.View; lens?: lens.Lens; layout?: string; container?: string; innerDepth?: number; linksMode?: 'strongest' | 'all'; showTests?: boolean }
const saved = (vscode.getState() as Saved | undefined) || {};

/** Tell the extension and remember the view, lens, layout and level. */
function persist(): void {
  const s: Saved = { view: views.current(), lens: lens.current(), layout: state.layout, container: state.container, innerDepth: state.innerDepth, linksMode: state.linksMode, showTests: state.filters.showTests };
  vscode.setState(s);
  vscode.postMessage({ type: 'state', ...s, selected: state.selected });
}

/** A node's place in the code, for the extension to open. */
function where(id: string): { id: string; path?: string; line?: number; endLine?: number; kind?: string } {
  const n = state.model && state.model.get(id);
  return n ? { id, path: n.path, line: n.kind === 'file' ? undefined : n.line, endLine: n.kind === 'file' ? undefined : n.endLine, kind: n.kind } : { id };
}

// ------------------------------------------------------------ render cycle (as the app's renderLevel)

/** The proposals shown on the graph and their review decisions (sent by the Proposals view). */
let shown: { proposals: Proposal[]; review: Record<string, ReviewDecision> } = { proposals: [], review: {} };

/** Rebuild the model from the base index with the shown proposals overlaid (added, changed and deleted nodes coloured; rejected changes skipped), as the app's recompute does. */
function recompute(): void {
  if (!state.base) return;
  state.overlay = shown.proposals.length ? applyProposals(state.base, shown.proposals, { review: shown.review }) : { index: state.base, warnings: [], anchors: [], touched: new Map() };
  state.model = createModel(state.overlay.index);
  if (state.container && !state.model.get(state.container)) state.container = '';
  if (state.selected && !state.model.get(state.selected)) state.selected = null;
}

/** Draw the current level (of the index with the shown proposals applied): boxes to the default depth within the link budget, finding and proposal badges, heat, the lens or design overlay, the other views, the breadcrumb, the filters and the status line. */
function renderLevel(keepViewport?: boolean, anchor?: string | true): void {
  const model = state.model;
  if (!model || !state.base) return;
  const budget = state.settings.graphLinkBudget ?? 150;
  const full = state.settings.viewScope === 'full';
  const open = full && state.container ? new Set([...state.boxOpen, ...model.ancestors(state.container), state.container]) : state.boxOpen;
  const level = computeLevel(model, full ? '' : state.container, { ...state.filters, strongestOnly: state.linksMode === 'strongest', depth: full ? 5 : state.innerDepth, open, closed: state.boxClosed, linkBudget: budget, trimAmbiguous: !showNameOnly });
  for (const l of level.links) if (CROSS.has(l.relation)) l.cross = true;
  const fb = state.filters.findingBadges && state.base.findings ? findingBadges(model, level.nodes.map((n) => n.id), filterFindings(state.base.findings, state.filters)) : undefined;
  const badges = state.overlay && state.overlay.anchors.length ? changeBadges(model, level.nodes.map((n) => n.id), state.overlay.anchors) : undefined;
  graph.render(level, model, { badges, findings: fb, layout: state.layout, keepViewport, anchor });
  applyHeat();
  if (!lens.applyGraph()) overlays.applyOverlay();
  if (state.selected && graph.has(state.selected)) graph.select(state.selected);
  if (full && state.container && !keepViewport && !anchor && graph.has(state.container)) graph.fitTo([state.container]);
  views.render();
  const at = full ? 'full repository' : state.container ? `in ${model.get(state.container)!.name}` : 'top level';
  const byLinks = level.folded.filter((id) => level.foldReason[id] === 'links').length;
  $('#statsLine').textContent = `${level.nodes.length} shown (${at}) · ${level.links.length} of ${level.totalLinks} links · ${model.nodes.size} nodes`
    + (byLinks ? ` · ${byLinks} box${byLinks > 1 ? 'es' : ''} kept closed to stay under ${budget} links` : '')
    + (level.hiddenAmbiguous ? ` · ${level.hiddenAmbiguous} name-only links hidden` : '');
  renderCrumbs();
  filters.render(state, () => renderLevel(true));
  syncToolbar();
  persist();
}

/** Paint impact heat and highlights on the innermost drawn boxes. */
function applyHeat(): void {
  const r = state.impact, hl = state.highlight;
  if ((!r && !hl) || !state.model) { graph.setHeat(null); return; }
  const vis = new Map<string, number>();
  /** Raise a drawn box's heat to this depth. */
  const put = (id: string, d: number) => { const a = graph.boxOf(state.model!, id); if (a) vis.set(a, Math.min(vis.has(a) ? vis.get(a)! : 99, d)); };
  if (r) for (const [id, d] of r.heat) put(id, d);
  if (hl) for (const id of hl) put(id, 2);
  graph.setHeat(vis);
}

// ------------------------------------------------------------ navigation

/** Levels and selections visited, for Back / Forward. */
const nav: { list: { container: string; selected: string | null }[]; at: number; moving: boolean } = { list: [], at: -1, moving: false };

/** Remember the current level and selection (not while going back or forward). */
function recordNav(): void {
  if (nav.moving) return;
  const here = { container: state.container || '', selected: state.selected };
  const cur = nav.list[nav.at];
  if (cur && cur.container === here.container && cur.selected === here.selected) return;
  if (cur && cur.container === here.container && !cur.selected) nav.list[nav.at] = here;
  else { nav.list = nav.list.slice(0, nav.at + 1); nav.list.push(here); nav.at = nav.list.length - 1; }
  if (nav.list.length > 100) { nav.list.shift(); nav.at--; }
}

/** Go back (-1) or forward (+1). */
function goNav(step: number): void {
  const e = nav.list[nav.at + step];
  if (!e || !state.model) return;
  nav.at += step;
  nav.moving = true;
  try {
    if (e.container && !state.model.get(e.container)) return;
    if (e.container !== (state.container || '')) openContainer(e.container);
    if (e.selected && state.model.get(e.selected)) reveal(e.selected, false); else if (!e.selected && state.selected) select(null);
  } finally { nav.moving = false; renderCrumbs(); }
}

/** Open a box as the level. */
function openContainer(id: string): void {
  state.container = id || '';
  state.selected = null;
  recordNav();
  renderLevel(false);
}

/** Select a node (or nothing): the graph and views mark it, and the extension shows it in the editor (keeping focus here). Clicking away clears heat and highlights. */
function select(id: string | null): void {
  state.selected = id;
  if (id) recordNav();
  else if (state.impact || state.highlight) { state.impact = null; state.highlight = null; applyHeat(); }
  graph.select(id);
  views.showSelection(id);
  if (id) vscode.postMessage({ type: 'select', ...where(id) });
  persist();
}

/** Show a node: open its parent as the level and select it (symbols are shown in the Graph view). */
function reveal(id: string, record = true): void {
  const model = state.model;
  const n = model && model.get(id);
  if (!model || !n) return;
  state.filters.hiddenKinds.delete(n.kind);
  if (n.test) state.filters.showTests = true;
  const parent = n.parent && model.get(n.parent) ? n.parent : '';
  if (views.current() !== 'graph' && n.kind !== 'file') views.setView('graph');
  const changed = parent !== state.container;
  state.container = parent;
  state.selected = id;
  if (record) recordNav();
  renderLevel(!changed);
  graph.select(id);
  graph.center(id);
}

/** Show the change being reviewed: for a link, open the lowest container holding both ends; highlight the change's node (or both ends) and fit the view to them. */
function focusChange(c: { ends: string[]; edge: boolean }): void {
  const model = state.model;
  if (!model) return;
  const ends = c.ends.filter((x) => !!model.get(x));
  if (!ends.length) return;
  if (views.current() !== 'graph') views.setView('graph');
  if (c.edge && ends.length > 1) {
    const a = model.ancestors(ends[0]), b = model.ancestors(ends[1]);
    let lca = '';
    for (let k = 0; k < Math.min(a.length, b.length) && a[k] === b[k]; k++) lca = a[k];
    state.container = lca;
  } else {
    const n = model.get(ends[0])!;
    state.container = n.parent && model.get(n.parent) ? n.parent : '';
  }
  state.selected = ends[0];
  renderLevel(false);
  state.highlight = new Set(ends);
  applyHeat();
  graph.fitTo([...new Set(ends.map((id) => graph.boxOf(model, id)).filter((x): x is string => !!x))]);
}

/** Open a box in place, or close an open one (zoom and pan stay). */
function toggleBox(id: string): void {
  const cy = graph.instance();
  const n = cy && cy.getElementById(id);
  if (!n || n.empty() || !state.model || !state.model.hasChildren(id)) return;
  if (n.isParent()) { state.boxOpen.delete(id); state.boxClosed.add(id); } else { state.boxClosed.delete(id); state.boxOpen.add(id); }
  renderLevel(false, id);
}

/** Fit, re-layout, clear the selection, heat and highlights. */
function resetView(): void {
  state.selected = null; state.impact = null; state.highlight = null;
  hover.hide();
  renderLevel(false);
  graph.fit();
}

/** The breadcrumb: Back / Forward, Up, Home and the path to the level. */
function renderCrumbs(): void {
  const c = $('#crumbs');
  const model = state.model;
  c.textContent = '';
  if (!model) return;
  c.append(
    h('button.ibtn', { title: 'Back (Alt+Left)', 'aria-label': 'Back', disabled: nav.at <= 0 ? '' : null, onclick: () => goNav(-1) }, icon('arrow-left')),
    h('button.ibtn', { title: 'Forward (Alt+Right)', 'aria-label': 'Forward', disabled: nav.at >= nav.list.length - 1 ? '' : null, onclick: () => goNav(1) }, icon('arrow-right')),
    h('button.ibtn', { title: 'Up one level', 'aria-label': 'Up one level', disabled: state.container ? null : '', onclick: () => goUp() }, icon('arrow-up')),
    h('a.crumb-home', { title: 'Top level', onclick: () => openContainer('') }, icon('home'), 'Home'));
  if (!state.container) return;
  const chain = model.ancestors(state.container).concat([state.container]);
  chain.forEach((id, i) => {
    c.append(h('span.sep', icon('chevron-right')));
    const n = model.get(id)!;
    c.append(i === chain.length - 1 ? h('span.current', n.name) : h('a', { onclick: () => openContainer(id) }, n.name));
  });
}

/** Up one level. */
function goUp(): void { if (state.container && state.model) openContainer(state.model.get(state.container)!.parent || ''); }

// ------------------------------------------------------------ toolbar

/** Reflect the depth, links and tests toggles in the toolbar. */
function syncToolbar(): void {
  const d = document.getElementById('depth') as HTMLSelectElement | null;
  if (d) d.value = String(state.innerDepth);
  const lm = document.getElementById('linksMode') as HTMLSelectElement | null;
  if (lm) lm.value = state.linksMode;
  const t = document.getElementById('showTests') as HTMLInputElement | null;
  if (t) t.checked = state.filters.showTests;
  const l = document.getElementById('layout') as HTMLSelectElement | null;
  if (l) l.value = state.layout;
  document.getElementById('filtersToggle')?.classList.toggle('on', !document.getElementById('filters')!.hidden);
}

/** Innermost graph node at file:line (falls back to the file), as the app's Code Search does. */
function nodeAt(file: string, line: number): string | null {
  const model = state.model;
  if (!model) return null;
  let best: { id: string; span: number } | null = null;
  for (const n of model.nodes.values()) {
    if (n.path !== file || n.kind === 'file' || !n.line) continue;
    const end = n.endLine || n.line;
    if (n.line <= line && end >= line && (!best || end - n.line < best.span)) best = { id: n.id, span: end - n.line };
  }
  return best ? best.id : model.get(file) ? file : null;
}

/** The graph drawn while its tab was hidden has no size: when it gets one, resize it and frame the selection (or everything). */
function watchSize(): void {
  const el = $('#cy');
  let wasEmpty = el.clientWidth === 0;
  new ResizeObserver(() => {
    const cy = graph.instance();
    const empty = el.clientWidth === 0 || el.clientHeight === 0;
    if (cy && !empty) {
      cy.resize();
      if (wasEmpty) { if (state.selected && graph.has(state.selected)) graph.center(state.selected); else graph.fit(); }
    }
    wasEmpty = empty;
  }).observe(el);
}

/** Run a command of the extension (views, lenses, layouts, zoom, navigation, display options, finding filters, the change under review). `links` without an argument toggles strongest / all; `box` opens or closes the selected box. */
function command(name: string, arg?: unknown): void {
  /** Zoom the current view by a factor. */
  const zoom = (f: number) => (views.current() === 'graph' ? graph.zoomBy(f) : views.zoomBy(f));
  switch (name) {
    case 'view': views.setView(arg as views.View); break;
    case 'nextView': views.nextView(); break;
    case 'lens': views.setLens(arg as lens.Lens); break;
    case 'nextLens': { const ls = lens.LENSES.map((x) => x[0]); views.setLens(ls[(ls.indexOf(lens.current()) + 1) % ls.length]); break; }
    case 'layout': state.layout = String(arg); renderLevel(false); break;
    case 'fit': if (views.current() === 'graph') graph.fit(); else views.fit(); break;
    case 'zoomIn': zoom(1.25); break;
    case 'zoomOut': zoom(0.8); break;
    case 'reset': resetView(); break;
    case 'back': goNav(-1); break;
    case 'forward': goNav(1); break;
    case 'up': goUp(); break;
    case 'home': openContainer(''); break;
    case 'depth': state.innerDepth = Math.max(0, Math.min(3, Number(arg) | 0)); state.boxOpen.clear(); state.boxClosed.clear(); renderLevel(false, true); break;
    case 'expandAll': state.innerDepth = 3; state.boxClosed.clear(); renderLevel(false, true); break;
    case 'collapseAll': state.innerDepth = 0; state.boxOpen.clear(); renderLevel(false, true); break;
    case 'links': state.linksMode = arg === undefined ? (state.linksMode === 'all' ? 'strongest' : 'all') : arg === 'all' ? 'all' : 'strongest'; renderLevel(true); syncToolbar(); break;
    case 'box': if (state.selected) toggleBox(state.selected); break;
    case 'nameOnly': showNameOnly = !showNameOnly; renderLevel(true); break;
    case 'tests': state.filters.showTests = arg === undefined ? !state.filters.showTests : !!arg; renderLevel(true); break;
    case 'scope': state.settings = { ...state.settings, viewScope: arg === 'full' ? 'full' : 'level' }; renderLevel(false); break;
    case 'hover': hover.setEnabled(arg === undefined ? !hover.enabled() : !!arg); break;
    case 'filters': { const f = $('#filters'); f.hidden = arg === undefined ? !f.hidden : !arg; syncToolbar(); break; }
    case 'designOverlay': overlays.set(arg as overlays.Overlay); renderLevel(true); break;
    case 'reveal': reveal(String(arg)); break;
    case 'focusChange': focusChange(arg as { ends: string[]; edge: boolean }); break;
    case 'findingFilters': { const f = arg as { hiddenSeverities?: string[]; hiddenCategories?: string[] }; state.filters.hiddenSeverities = new Set(f.hiddenSeverities || []); state.filters.hiddenCategories = new Set(f.hiddenCategories || []); renderLevel(true); break; }
    case 'clearHeat': state.impact = null; state.highlight = null; applyHeat(); break;
  }
  persist();
}

/** Build the page: the breadcrumb and toolbar, the graph, the other views, the filters drawer and the status line. */
function buildPage(): void {
  const depthSel = h('select#depth', { title: 'How deep boxes open by default', 'aria-label': 'Box depth', onchange: (e: Event) => command('depth', (e.target as HTMLSelectElement).value) },
    h('option', { value: '0' }, 'Boxes closed'), h('option', { value: '1' }, '1 level open'), h('option', { value: '2' }, '2 levels open'), h('option', { value: '3' }, '3 levels open'));
  const linksSel = h('select#linksMode', { title: 'Links between boxes', 'aria-label': 'Links', onchange: (e: Event) => command('links', (e.target as HTMLSelectElement).value) },
    h('option', { value: 'strongest' }, 'Strongest links'), h('option', { value: 'all' }, 'All links'));
  const layoutSel = h('select#layout', { title: 'Graph layout', 'aria-label': 'Layout', onchange: (e: Event) => command('layout', (e.target as HTMLSelectElement).value) },
    ...[['auto', 'Auto'], ['layered', 'Layered ↓'], ['grid', 'Grid'], ['concentric', 'Concentric'], ['circle', 'Circle']].map(([v, t]) => h('option', { value: v }, t)));
  const tests = h('input#showTests', { type: 'checkbox', onchange: (e: Event) => command('tests', (e.target as HTMLInputElement).checked) });
  document.body.append(
    h('div.ide-top',
      h('nav.crumbs#crumbs', { 'aria-label': 'Breadcrumb' }),
      h('div.ide-tools', depthSel, linksSel, h('label.check', tests, ' Tests'),
        h('button.ibtn#filtersToggle', { title: 'Filters: kinds, relations, confidence, findings', 'aria-label': 'Filters', onclick: () => command('filters') }, icon('filter')))),
    h('div.ide-main',
      h('section.canvas-wrap',
        h('div#cy', { 'aria-label': 'Code graph' }),
        h('div#altView.alt-view', { 'aria-label': 'Files view', hidden: '' }),
        h('div#viewBar.view-bar', { role: 'toolbar', 'aria-label': 'Views and lens' }),
        h('div.canvas-controls', { role: 'toolbar', 'aria-label': 'Zoom' },
          h('button.cc', { title: 'Zoom in', onclick: () => command('zoomIn') }, icon('zoom-in')),
          h('button.cc', { title: 'Zoom out', onclick: () => command('zoomOut') }, icon('zoom-out')),
          h('button.cc', { title: 'Fit to window', onclick: () => command('fit') }, icon('fit')),
          h('button.cc', { title: 'Reset view: fit, re-layout, clear selection and highlights', onclick: () => command('reset') }, icon('reset'))),
        h('div#empty.empty', { hidden: '' }, h('div.empty-card', h('p', 'Indexing… the graph appears when the index is ready.')))),
      h('aside#filters.ide-filters', { hidden: '' },
        h('h4', 'Kinds'), h('div#kindChips.chips'), h('h4', 'Relations'), h('div#relationChips.chips'),
        h('h4', 'Confidence'), h('div#confidenceChips.chips'), h('h4', 'Findings'), h('div#findingChips.chips'))),
    h('footer.statusbar', h('span#statsLine', 'Loading the index…')),
  );
  // the layout picker sits in the view bar next to the Graph tab (views.init moves it there)
  document.body.append(h('div.sel', { hidden: '' }, layoutSel));
}

/** Follow VS Code's theme: the app's dark / light tokens and the graph's colours. */
function syncTheme(): void {
  const dark = document.body.classList.contains('vscode-dark') || document.body.classList.contains('vscode-high-contrast');
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  graph.restyle();
}

/** Start: build the page, hook the graph and views (a picked link goes to the extension to be described), follow the theme, and ask for the index; proposals sent by the extension are applied over it. */
function boot(): void {
  buildPage();
  state.layout = saved.layout || 'auto';
  state.innerDepth = saved.innerDepth ?? 1;
  state.linksMode = saved.linksMode || 'strongest';
  state.filters.showTests = !!saved.showTests;
  graph.init($('#cy'), {
    onSelect: (id) => select(id),
    onOpen: (id) => { if (state.model && state.model.hasChildren(id)) openContainer(id); else vscode.postMessage({ type: 'open', ...where(id) }); },
    // a link picked on the graph: the extension describes each underlying relation in words (both ends' docs, the code at the line, certainty)
    onEdge: (link) => {
      const model = state.model; if (!model) return;
      const under = model.edges.filter((e) => e.relation === link.relation && graph.boxOf(model, e.from) === link.from && graph.boxOf(model, e.to) === link.to).slice(0, 120);
      vscode.postMessage({ type: 'link', from: link.from, to: link.to, relation: link.relation, edges: under.map((e) => ({ from: e.from, to: e.to, relation: e.relation, line: e.line })) });
    },
    onToggle: (id) => toggleBox(id),
    onHover: (t, a) => hover.schedule(a, () => (t.node ? hover.nodeCard(t.node) : t.link ? hover.edgeCard(t.link) : null)),
    onHoverEnd: () => hover.hide(),
  });
  watchSize();
  views.init({
    select: (id) => select(id),
    open: (id) => { const n = state.model && state.model.get(id); if (!n) return; if (state.model!.hasChildren(id) && state.settings.viewScope !== 'full') { openContainer(id); return; } vscode.postMessage({ type: 'open', ...where(id) }); },
    openFolder: (dir) => { const id = state.model && [...state.model.nodes.values()].find((n) => (n.kind === 'dir' || n.kind === 'package') && n.path === dir)?.id; if (id) openContainer(id); },
    changed: () => renderLevel(true),
  });
  if (saved.lens) lens.set(saved.lens);
  if (saved.view && saved.view !== 'flow') views.setView(saved.view);
  syncTheme();
  new MutationObserver(syncTheme).observe(document.body, { attributes: true, attributeFilter: ['class'] });
  document.addEventListener('keydown', (e) => {
    if (e.altKey && e.key === 'ArrowLeft') { e.preventDefault(); goNav(-1); }
    else if (e.altKey && e.key === 'ArrowRight') { e.preventDefault(); goNav(1); }
    else if (e.key === 'Backspace' && !(e.target as Element).closest('input,select,textarea')) { e.preventDefault(); goUp(); }
    else if (e.key === 'Escape') { if (state.selected) select(null); else command('clearHeat'); }
  });
  window.addEventListener('message', (ev: MessageEvent) => {
    const m = ev.data as { type: string; [k: string]: unknown };
    if (m.type === 'index') {
      const first = !state.base;
      const index = m.index as CodeAtlasIndex | null;
      $('#empty').hidden = !!index;
      if (!index) return;
      state.base = index;
      state.root = index.meta.root || null;
      state.settings = { ...state.settings, ...(m.settings as Partial<AppSettings>) };
      state.filters.dismissed = new Set((m.dismissed as string[]) || []);
      recompute();
      if (first && saved.container && state.model!.get(saved.container)) state.container = saved.container;
      if (first) recordNav();
      renderLevel(!first);
    } else if (m.type === 'settings') { state.settings = { ...state.settings, ...(m.settings as Partial<AppSettings>) }; renderLevel(true); }
    else if (m.type === 'proposals') { shown = { proposals: (m.proposals as Proposal[]) || [], review: (m.review as Record<string, ReviewDecision>) || {} }; recompute(); renderLevel(true); vscode.postMessage({ type: 'overlay', warnings: state.overlay ? state.overlay.warnings : [] }); }
    else if (m.type === 'command') command(String(m.name), m.arg);
    else if (m.type === 'highlight') { const ids = m.ids as string[] | null; state.highlight = ids && ids.length ? new Set(ids) : null; applyHeat(); }
    else if (m.type === 'highlightAt') {
      const ids = new Set<string>();
      for (const p of (m.places as { file: string; line: number }[]) || []) { const id = nodeAt(p.file, p.line); if (id) ids.add(id); }
      state.highlight = ids.size ? ids : null; applyHeat();
    } else if (m.type === 'impact') { state.impact = m.heat ? { heat: new Map(m.heat as [string, number][]) } as typeof state.impact : null; applyHeat(); }
  });
  vscode.postMessage({ type: 'ready' });
}

boot();
