/*
 * Code Atlas renderer — VS Code / IntelliJ-style workbench shell:
 *
 *   activity bar   view items open a side-bar view (click the active one to
 *                  hide the side bar); panel items toggle their panel tab;
 *                  items can be dragged to reorder
 *   side bar       Project, Graph filters, Findings, Proposals, Wiki views;
 *                  sections collapse; resizable
 *   right panel    tabbed (Inspector by default); resizable; hideable
 *   status bar     index stats
 *
 * Everything is persisted through layout.ts.
 */
import { $ } from './util.js';
import { iconButton, type IconName } from './icons.js';
import * as layout from './layout.js';
import * as dock from './dock.js';

/** The side views of the activity bar: files (explorer), graph filters, findings, tests, source control, proposals, design and docs wiki. The project itself is in the top bar. */
export type SideView = 'explorer' | 'graph' | 'findings' | 'tests' | 'scm' | 'proposals' | 'design' | 'wiki';
const TITLES: Record<SideView, string> = { explorer: 'Files', tests: 'Tests', graph: 'Graph filters', findings: 'Findings', scm: 'Source control', proposals: 'Proposals', design: 'Design', wiki: 'Docs wiki' };
let current: SideView | null = 'graph';
const viewHooks: Partial<Record<SideView, () => void>> = {};

/** Run something whenever a side view is shown (e.g. render the wiki view). */
export function onView(v: SideView, fn: () => void): void { viewHooks[v] = fn; }

/** Resize the graph after a layout change. */
const resizeGraph = () => {
  const cy = (window.CA as { graph?: { cy?: { resize(): void } } } | undefined)?.graph?.cy;
  if (cy) requestAnimationFrame(() => cy.resize());
};

/** Show a side view (its title, count and actions), or hide the side bar with null. */
export function showView(v: SideView | null): void {
  current = v;
  document.body.classList.toggle('no-side', !v);
  for (const el of document.querySelectorAll<HTMLElement>('#side .view')) el.hidden = el.dataset.view !== v;
  for (const b of document.querySelectorAll<HTMLElement>('#activity .act[data-kind="view"]')) b.classList.toggle('on', b.dataset.act === v);
  if (v) { $('#sideTitle').textContent = TITLES[v]; const hook = viewHooks[v]; if (hook) hook(); }
  renderHeader();
  $('#toggleSide').classList.toggle('on', !!v);
  layout.save({ side: v });
  resizeGraph();
}

/** Show a view, or hide the side bar when it is already showing. */
export function toggleView(v: SideView): void { showView(current === v ? null : v); }
/** Toggle the side bar, reopening the last view. A saved view that no longer exists (the old Project view) falls back to the last one. */
export function toggleSide(): void { const saved = layout.get().side as string; showView(current ? null : ((saved && saved in TITLES ? saved as SideView : null) || lastView)); }
let lastView: SideView = 'graph';
/** The current side view. */
export const currentView = () => current;

/** One icon action in a view's title bar. */
export interface ViewAction { icon: IconName; title: string; run: () => void; id?: string; on?: boolean; disabled?: boolean }
const actionsOf: Partial<Record<SideView, () => ViewAction[]>> = {};
const badges: Partial<Record<SideView, string>> = {};

/** Set the icon actions a view shows in the side bar's title bar (re-read each time the header renders). */
export function setViewActions(v: SideView, fn: () => ViewAction[]): void { actionsOf[v] = fn; if (current === v) renderHeader(); }
/** Set (or clear with '') the count shown next to a view's title. */
export function setViewBadge(v: SideView, text: string): void { badges[v] = text; if (current === v) renderHeader(); }
/** Re-render the title bar of the current view (after its state changed). */
export function refreshHeader(): void { renderHeader(); }

/** Title bar: the view's count, its actions, a help toggle when the view has an explanation, and close. */
function renderHeader(): void {
  const box = document.getElementById('sideActions');
  const badge = document.getElementById('sideBadge');
  if (!box || !badge) return;
  box.textContent = '';
  badge.textContent = current ? badges[current] || '' : '';
  badge.hidden = !badge.textContent;
  if (!current) return;
  const fn = actionsOf[current];
  for (const a of fn ? fn() : []) box.appendChild(iconButton(a.icon, a.title, () => { a.run(); renderHeader(); }, { id: a.id, cls: a.on ? 'on' : '', disabled: a.disabled }));
  const view = document.querySelector<HTMLElement>(`#side .view[data-view="${current}"]`);
  if (view && view.querySelector('.view-intro')) {
    const open = view.classList.contains('show-help');
    box.appendChild(iconButton('help', open ? 'Hide the explanation' : 'What is this view?', () => { view.classList.toggle('show-help'); renderHeader(); }, { cls: open ? 'on' : '', id: 'sideHelp' }));
  }
}

/** Show or hide the right panel. */
export function showRight(show: boolean): void {
  document.body.classList.toggle('no-right', !show);
  $('#toggleRight').classList.toggle('on', show);
  layout.save({ rightOpen: show });
  dock.syncButtons();
  resizeGraph();
}
/** Is the right panel open? */
export const rightOpen = () => !document.body.classList.contains('no-right');

/** The narrowest the centre area may get: the view bar with every tab and picker as an icon, plus its gutters. */
export const MIN_CENTER = 380;
/** The centre area's width now. */
const centerWidth = (): number => { const el = document.querySelector('.canvas-wrap'); return el ? el.getBoundingClientRect().width : Infinity; };
/** The widest a side panel may grow from `start` so the centre keeps MIN_CENTER (start = its width when the drag began, centre0 = the centre's then). */
const maxGrow = (start: number, centre0: number): number => start + Math.max(0, centre0 - MIN_CENTER);
/** After the window shrank (or a stored layout is too wide): give the centre back its minimum by narrowing the right panel, then the side bar (not below their own minimums). The centre is computed from the visible width (window), so an overflowing grid still counts. */
function fitCenter(): void {
  const lay = document.querySelector<HTMLElement>('.layout');
  if (!lay) return;
  /** A panel's drawn width (0 when hidden). */
  const panel = (sel: string) => { const el = document.querySelector<HTMLElement>(sel); return el && !el.hidden && getComputedStyle(el).display !== 'none' ? el.getBoundingClientRect().width : 0; };
  const act = panel('#activity');
  let side = panel('#side'), right = panel('#right');
  const avail = Math.min(lay.clientWidth, (lay.parentElement || document.documentElement).clientWidth, window.innerWidth);
  let lack = MIN_CENTER - (avail - act - side - right);
  if (!(lack > 0)) return;
  const takeRight = Math.min(lack, Math.max(0, right - 240));
  if (takeRight > 0) { right -= takeRight; lack -= takeRight; setWidth('--right-w', right); }
  const takeSide = Math.min(lack, Math.max(0, side - 180));
  if (takeSide > 0) { side -= takeSide; setWidth('--side-w', side); }
}

/** Set a panel width CSS variable. */
function setWidth(name: '--side-w' | '--right-w', px: number): void {
  $('.layout').style.setProperty(name, `${Math.round(px)}px`);
  resizeGraph();
}

/** Make a handle draggable: report horizontal movement until release. */
function dragResize(handle: HTMLElement, onMove: (dx: number) => void, onEnd: () => void): void {
  handle.addEventListener('mousedown', (e) => {
    e.preventDefault();
    const x0 = e.clientX;
    document.body.classList.add('resizing');
    const move = (ev: MouseEvent) => onMove(ev.clientX - x0);
    const up = () => { window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up); document.body.classList.remove('resizing'); onEnd(); };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  });
}

/** Activity items can be dragged to reorder them (saved). */
function setupActivityDrag(): void {
  const group = $('#actTop');
  let drag: HTMLElement | null = null;
  group.addEventListener('dragstart', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('.act');
    if (!b) return;
    drag = b;
    b.classList.add('dragging');
    e.dataTransfer!.effectAllowed = 'move';
    e.dataTransfer!.setData('text/x-codeatlas-act', b.id);
  });
  group.addEventListener('dragover', (e) => {
    if (!drag) return;
    e.preventDefault();
    const over = (e.target as HTMLElement).closest<HTMLElement>('.act, .act-sep');
    if (!over || over === drag) return;
    const r = over.getBoundingClientRect();
    group.insertBefore(drag, e.clientY > r.top + r.height / 2 ? over.nextSibling : over);
  });
  group.addEventListener('dragend', () => {
    if (drag) drag.classList.remove('dragging');
    drag = null;
    layout.save({ order: [...group.children].map((c) => (c as HTMLElement).id || 'sep') });
  });
}

/** Wire up the collapsible sections of the side views. */
function setupSections(): void {
  const collapsed = new Set(layout.get().collapsed || []);
  for (const sec of document.querySelectorAll<HTMLElement>('#side .side-sec')) {
    const id = sec.dataset.sec || '';
    sec.classList.toggle('collapsed', collapsed.has(id));
    const head = sec.querySelector<HTMLElement>('.sec-head');
    if (!head) continue;
    head.addEventListener('click', (e) => {
      if ((e.target as HTMLElement).closest('button, select, input')) return;
      sec.classList.toggle('collapsed');
      if (sec.classList.contains('collapsed')) collapsed.add(id); else collapsed.delete(id);
      layout.save({ collapsed: [...collapsed] });
    });
  }
}

const DEFAULT_ORDER = ['actProject', 'actGraph', 'actFindings', 'actProposals', 'btnWiki', 'sep', 'btnFiles', 'btnTerminal', 'btnPatterns', 'btnAI'];

/** Back to the default arrangement (side bar 320px; in place, the window does not reload). The side bar goes back to 380 px. */
export function reset(): void {
  const group = $('#actTop');
  const byId = new Map([...group.children].map((c) => [(c as HTMLElement).id || 'sep', c]));
  for (const id of DEFAULT_ORDER) { const el = byId.get(id); if (el) group.appendChild(el); }
  setWidth('--side-w', 380);
  setWidth('--right-w', 360);
  for (const sec of document.querySelectorAll('#side .side-sec')) sec.classList.remove('collapsed');
  layout.load({});
  dock.resetTabs();
  showRight(true);
  showView('graph');
  layout.save({ side: 'graph', rightOpen: true, dockOpen: false, sideW: 380, rightW: 360, order: DEFAULT_ORDER, collapsed: [] });
}

/** Wire the shell and apply the saved layout (default side bar 320px). The side bar starts at 380 px (a stored 320, the old default, counts as unset). The side and right panels keep the centre at MIN_CENTER or wider. */
export function init(): void {
  const l = layout.get();
  dock.hooks.showRight = showRight;
  // Activity order
  if (l.order && l.order.length) {
    const group = $('#actTop');
    const byId = new Map([...group.children].map((c) => [(c as HTMLElement).id || 'sep', c]));
    for (const id of l.order) { const el = byId.get(id); if (el) group.appendChild(el); }
    for (const [, el] of byId) if (!group.contains(el)) group.appendChild(el);
  }
  for (const b of document.querySelectorAll<HTMLElement>('#activity .act[data-kind="view"]')) {
    b.addEventListener('click', () => { lastView = b.dataset.act as SideView; toggleView(b.dataset.act as SideView); });
  }
  setupActivityDrag();
  setupSections();
  $('#sideClose').onclick = () => showView(null);
  $('#rightClose').onclick = () => showRight(false);
  $('#toggleSide').onclick = () => toggleSide();
  $('#toggleRight').onclick = () => showRight(!rightOpen());
  $('#toggleBottom').onclick = () => dock.toggle();
  // Sizes
  setWidth('--side-w', l.sideW && l.sideW !== 320 ? l.sideW : 380); // 320 was the old default, not a choice
  setWidth('--right-w', l.rightW || 360);
  const width = (sel: string) => $(sel).getBoundingClientRect().width;
  let s0 = 0, r0 = 0, c0 = 0, sideW = 0, rightW = 0;
  $('#sideResize').addEventListener('mousedown', () => { s0 = width('#side'); c0 = centerWidth(); }, true);
  $('#rightResize').addEventListener('mousedown', () => { r0 = width('#right'); c0 = centerWidth(); }, true);
  // the centre never gets narrower than MIN_CENTER (the view bar fully collapsed to icons)
  dragResize($('#sideResize'), (dx) => { sideW = Math.max(180, Math.min(560, maxGrow(s0, c0), s0 + dx)); setWidth('--side-w', sideW); }, () => { if (sideW) layout.save({ sideW }); });
  dragResize($('#rightResize'), (dx) => { rightW = Math.max(240, Math.min(760, maxGrow(r0, c0), r0 - dx)); setWidth('--right-w', rightW); }, () => { if (rightW) layout.save({ rightW }); });
  window.addEventListener('resize', () => fitCenter());
  requestAnimationFrame(() => fitCenter());
  // Visibility
  const side = l.side === undefined ? 'graph' : l.side;
  if (side) lastView = side as SideView;
  showView(side as SideView | null);
  showRight(l.rightOpen !== false);
  dock.restore();
}
