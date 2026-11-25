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
import * as layout from './layout.js';
import * as dock from './dock.js';

/** The side views of the activity bar: project, graph filters, findings, source control, proposals, design and docs wiki. */
export type SideView = 'project' | 'graph' | 'findings' | 'scm' | 'proposals' | 'design' | 'wiki';
const TITLES: Record<SideView, string> = { project: 'Project', graph: 'Graph filters', findings: 'Findings', scm: 'Source control', proposals: 'Proposals', design: 'Design', wiki: 'Docs wiki' };
let current: SideView | null = 'graph';
const viewHooks: Partial<Record<SideView, () => void>> = {};

/** Run something whenever a side view is shown (e.g. render the wiki view). */
export function onView(v: SideView, fn: () => void): void { viewHooks[v] = fn; }

/** Resize the graph after a layout change. */
const resizeGraph = () => {
  const cy = (window.CA as { graph?: { cy?: { resize(): void } } } | undefined)?.graph?.cy;
  if (cy) requestAnimationFrame(() => cy.resize());
};

/** Show a side view, or hide the side bar with null. */
export function showView(v: SideView | null): void {
  current = v;
  document.body.classList.toggle('no-side', !v);
  for (const el of document.querySelectorAll<HTMLElement>('#side .view')) el.hidden = el.dataset.view !== v;
  for (const b of document.querySelectorAll<HTMLElement>('#activity .act[data-kind="view"]')) b.classList.toggle('on', b.dataset.act === v);
  if (v) { $('#sideTitle').textContent = TITLES[v]; const hook = viewHooks[v]; if (hook) hook(); }
  $('#toggleSide').classList.toggle('on', !!v);
  layout.save({ side: v });
  resizeGraph();
}

/** Show a view, or hide the side bar when it is already showing. */
export function toggleView(v: SideView): void { showView(current === v ? null : v); }
/** Toggle the side bar, reopening the last view. */
export function toggleSide(): void { showView(current ? null : ((layout.get().side as SideView) || lastView)); }
let lastView: SideView = 'graph';
/** The current side view. */
export const currentView = () => current;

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

/** Back to the default arrangement (in place; the window does not reload). */
export function reset(): void {
  const group = $('#actTop');
  const byId = new Map([...group.children].map((c) => [(c as HTMLElement).id || 'sep', c]));
  for (const id of DEFAULT_ORDER) { const el = byId.get(id); if (el) group.appendChild(el); }
  setWidth('--side-w', 280);
  setWidth('--right-w', 360);
  for (const sec of document.querySelectorAll('#side .side-sec')) sec.classList.remove('collapsed');
  layout.load({});
  dock.resetTabs();
  showRight(true);
  showView('graph');
  layout.save({ side: 'graph', rightOpen: true, dockOpen: false, sideW: 280, rightW: 360, order: DEFAULT_ORDER, collapsed: [] });
}

/** Wire the shell and apply the saved layout. */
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
  setWidth('--side-w', l.sideW || 280);
  setWidth('--right-w', l.rightW || 360);
  const width = (sel: string) => $(sel).getBoundingClientRect().width;
  let s0 = 0, r0 = 0, sideW = 0, rightW = 0;
  $('#sideResize').addEventListener('mousedown', () => { s0 = width('#side'); }, true);
  $('#rightResize').addEventListener('mousedown', () => { r0 = width('#right'); }, true);
  dragResize($('#sideResize'), (dx) => { sideW = Math.max(180, Math.min(560, s0 + dx)); setWidth('--side-w', sideW); }, () => { if (sideW) layout.save({ sideW }); });
  dragResize($('#rightResize'), (dx) => { rightW = Math.max(240, Math.min(760, r0 - dx)); setWidth('--right-w', rightW); }, () => { if (rightW) layout.save({ rightW }); });
  // Visibility
  const side = l.side === undefined ? 'graph' : l.side;
  if (side) lastView = side as SideView;
  showView(side as SideView | null);
  showRight(l.rightOpen !== false);
  dock.restore();
}
