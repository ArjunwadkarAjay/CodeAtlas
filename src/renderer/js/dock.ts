/*
 * Code Atlas renderer — VS Code-style panel areas with movable tabs.
 *
 *   bottom  the dock under the graph (Files, Patterns, AI, terminals)
 *   right   the right panel (Inspector by default)
 *
 * Any tab can be dragged to reorder it or to move it to the other area; the
 * placement, order, active tab, sizes and visibility are saved (layout.ts).
 *   Files     lazy file explorer of the opened codebase + read-only viewer
 *   Terminal  integrated shells (xterm.js; node-pty / python pty / script / pipes)
 */
import * as editor from './editor.js';
import { $, h, toast, choose, errText } from './util.js';
import { state, actions } from './context.js';
import * as layout from './layout.js';
import { icon, iconButton } from './icons.js';
import type { DirEntry, TerminalInfo } from '../../shared/ipc.js';
import type { ITerminalAddon, Terminal as XTerm } from '@xterm/xterm';

/** A terminal tab. */
interface TermTab { kind: 'terminal'; info: TerminalInfo; term: XTerm; fit: { fit(): void } & ITerminalAddon; pane: HTMLElement; tab: HTMLElement; exited: boolean; onExit?: (code: number | null) => void }

const terms = new Map<number, TermTab>();
/** 'files' | 'patterns' | 'ai' or a terminal id */
type Tab = 'files' | 'patterns' | 'ai' | 'inspector' | 'graph' | number;
/** A panel area. */
type Area = 'bottom' | 'right' | 'center';
const PANES: Record<string, string> = { files: '#filesPane', patterns: '#patternsPane', ai: '#aiPane', inspector: '#inspectorPane' };
const TAB_EL: Record<string, string> = { files: '#filesTab', patterns: '#patternsTab', ai: '#aiTab', inspector: '#inspectorTab', graph: '#graphTab' };
/** active tab of the bottom area (`active`) and of the right area */
let active: Tab = 'files';
let rightActive: Tab = 'inspector';
/** active tab of the center area: the graph or a panel placed there */
let centerActive: Tab = 'graph';
let height = 300;
let termCount = 0;
let currentFile: { path: string; from?: number; to?: number } | null = null;
const expanded = new Set<string>();
let rootLoadedFor: string | null = null;

/** The dock element. */
const dock = () => $('#dock');
/** Is the dock open? */
const isOpen = () => !dock().hidden;


// ------------------------------------------------------------ layout

const AREA = {
  bottom: { tabs: () => $('#dockTabs'), body: () => $('#dockBody'), anchor: () => $('#newTerm') },
  right: { tabs: () => $('#rightTabs'), body: () => $('#rightBody'), anchor: () => $('#rightTabs .spacer') },
  center: { tabs: () => $('#centerTabs'), body: () => $('#centerBody'), anchor: () => $('#centerTabs .spacer') },
};
const AREAS: Area[] = ['bottom', 'right', 'center'];
/** The tab button of a tab. */
const tabEl = (tab: Tab): HTMLElement | null => (typeof tab === 'number' ? (terms.get(tab) || { tab: null }).tab : document.querySelector<HTMLElement>(TAB_EL[tab]));
/** The pane element of a tab. */
const paneEl = (tab: Tab): HTMLElement | null => (typeof tab === 'number' ? (terms.get(tab) || { pane: null }).pane : document.querySelector<HTMLElement>(PANES[tab]));
/** The storage key of a tab. */
const keyOf = (tab: Tab) => String(tab);
/** The tab of a storage key. */
const tabOf = (key: string): Tab => (/^\d+$/.test(key) ? Number(key) : key as Tab);
/** The area a tab is in. */
export function areaOf(tab: Tab): Area {
  const el = tabEl(tab);
  return el && el.closest('#rightTabs') ? 'right' : el && el.closest('#centerTabs') ? 'center' : 'bottom';
}
/** Is the right panel visible? */
const rightVisible = () => !document.body.classList.contains('no-right');
/** Hook set by the workbench to show / hide the right panel. */
export const hooks: { showRight(show: boolean): void } = { showRight: () => undefined };

/** The tabs of an area in order. */
function tabsIn(area: Area): Tab[] {
  return [...AREA[area].tabs().querySelectorAll<HTMLElement>('.dtab')].map((e) => tabOf(e.dataset.tab || '')).filter((t) => t !== 'graph');
}

/** Show the center tab strip when the center holds panels (or while a tab is dragged) and lay out the graph. */
function syncCenter(): void {
  const on = tabsIn('center').length > 0;
  AREA.center.tabs().hidden = !on && !document.body.classList.contains('dragging-tab');
  document.body.classList.toggle('center-on', on);
  AREA.center.body().hidden = !on || centerActive === 'graph';
  const cy = (window.CA as { graph?: { cy?: { resize(): void } } } | undefined)?.graph?.cy;
  if (cy) requestAnimationFrame(() => cy.resize());
}

/** Move a tab (and its pane) to an area, before another tab or at the end. */
export function moveTab(tab: Tab, area: Area, before?: HTMLElement | null): void {
  const t = tabEl(tab), p = paneEl(tab);
  if (!t || !p) return;
  const from = areaOf(tab);
  const a = AREA[area];
  a.tabs().insertBefore(t, before && before.parentElement === a.tabs() ? before : a.anchor());
  a.body().appendChild(p);
  if (from !== area) {
    const rest = tabsIn(from);
    if (from === 'bottom' && active === tab) { if (rest.length) select(rest[0]); else toggle(false); }
    if (from === 'right' && rightActive === tab) { if (rest.length) select(rest[0]); else hooks.showRight(false); }
    if (from === 'center' && centerActive === tab) selectIn('center', rest.length ? rest[0] : 'graph');
  }
  select(tab);
  syncCenter();
  persistTabs();
}

/** Persist the tab placement. */
function persistTabs(): void {
  const named = (area: Area) => tabsIn(area).filter((t) => typeof t !== 'number').map(keyOf);
  layout.save({ areas: { bottom: named('bottom'), right: named('right'), center: named('center') }, active: { bottom: keyOf(active), right: keyOf(rightActive), center: keyOf(centerActive) } });
}

/** Drag & drop: reorder tabs in a strip or move them to the other area. */
function setupDrag(): void {
  let dragging: Tab | null = null;
  const clear = () => document.querySelectorAll('.drop-before, .drop-target').forEach((e) => e.classList.remove('drop-before', 'drop-target'));
  document.addEventListener('dragstart', (e) => {
    const t = (e.target as HTMLElement).closest<HTMLElement>('.area-tabs .dtab');
    if (!t) return;
    dragging = tabOf(t.dataset.tab || '');
    if (dragging === 'graph') { dragging = null; e.preventDefault(); return; }
    document.body.classList.add('dragging-tab');
    syncCenter();
    e.dataTransfer!.effectAllowed = 'move';
    e.dataTransfer!.setData('text/x-codeatlas-tab', t.dataset.tab || '');
  });
  for (const area of AREAS) {
    const strip = AREA[area].tabs();
    strip.addEventListener('dragover', (e) => {
      if (dragging == null) return;
      e.preventDefault();
      clear();
      strip.classList.add('drop-target');
      const over = (e.target as HTMLElement).closest<HTMLElement>('.dtab');
      if (over && tabOf(over.dataset.tab || '') !== dragging) over.classList.add('drop-before');
    });
    strip.addEventListener('dragleave', (e) => { if (!strip.contains(e.relatedTarget as Node)) clear(); });
    strip.addEventListener('drop', (e) => {
      if (dragging == null) return;
      e.preventDefault();
      const over = (e.target as HTMLElement).closest<HTMLElement>('.dtab');
      const t = dragging;
      dragging = null;
      clear();
      if (area === 'bottom') toggle(true); else if (area === 'right') hooks.showRight(true);
      moveTab(t, area, over && tabOf(over.dataset.tab || '') !== t ? over : null);
    });
  }
  document.addEventListener('dragend', () => { dragging = null; clear(); document.body.classList.remove('dragging-tab'); syncCenter(); });
  // Right-click a tab: move it to another area without dragging.
  document.addEventListener('contextmenu', (e) => {
    const t = (e.target as HTMLElement).closest<HTMLElement>('.area-tabs .dtab');
    if (!t || t.dataset.tab === 'graph') return;
    e.preventDefault();
    const tab = tabOf(t.dataset.tab || '');
    const here = areaOf(tab);
    document.getElementById('tabMenu')?.remove();
    const names: Record<Area, string> = { bottom: 'Bottom panel', right: 'Right panel', center: 'Center (next to the graph)' };
    const menu = h('div.popup-menu.tab-menu#tabMenu', { style: { position: 'fixed', left: `${e.clientX}px`, top: `${e.clientY}px` } },
      h('div.menu-head', 'Move to'),
      ...AREAS.filter((a) => a !== here).map((a) => h('button.menu-item', { onclick: () => { menu.remove(); if (a === 'bottom') toggle(true); else if (a === 'right') hooks.showRight(true); moveTab(tab, a); } }, names[a])));
    document.body.appendChild(menu);
    const away = (ev: Event) => { if (!menu.contains(ev.target as Node)) { menu.remove(); document.removeEventListener('mousedown', away, true); } };
    setTimeout(() => document.addEventListener('mousedown', away, true));
  });
}

/** Put every tab back in its default area and order (Reset Layout). */
export function resetTabs(): void {
  for (const t of ['files', 'patterns', 'ai'] as Tab[]) { const te = tabEl(t), pe = paneEl(t); if (te && pe) { AREA.bottom.tabs().insertBefore(te, AREA.bottom.anchor()); AREA.bottom.body().appendChild(pe); } }
  for (const id of [...terms.keys()]) { const t = terms.get(id)!; AREA.bottom.tabs().insertBefore(t.tab, AREA.bottom.anchor()); AREA.bottom.body().appendChild(t.pane); }
  const it = tabEl('inspector'), ip = paneEl('inspector');
  if (it && ip) { AREA.right.tabs().insertBefore(it, AREA.right.anchor()); AREA.right.body().appendChild(ip); }
  centerActive = 'graph';
  height = 300;
  selectIn('right', 'inspector');
  selectIn('bottom', 'files');
  selectIn('center', 'graph');
  syncCenter();
  toggle(false);
  persistTabs();
}

/** Re-apply saved tab placement (called once the settings are loaded). */
export function restore(): void {
  const l = layout.get();
  if (typeof l.dockH === 'number') height = l.dockH;
  for (const area of AREAS) {
    for (const k of (l.areas && l.areas[area]) || []) {
      const t = tabOf(k);
      if (typeof t !== 'number' && tabEl(t) && paneEl(t)) {
        const a = AREA[area];
        a.tabs().insertBefore(tabEl(t)!, a.anchor());
        a.body().appendChild(paneEl(t)!);
      }
    }
  }
  const act = l.active || {};
  if (act.right && tabEl(tabOf(act.right)) && areaOf(tabOf(act.right)) === 'right') selectIn('right', tabOf(act.right));
  else { const r = tabsIn('right'); if (r.length) selectIn('right', r[0]); }
  if (act.bottom && tabEl(tabOf(act.bottom)) && areaOf(tabOf(act.bottom)) === 'bottom') selectIn('bottom', tabOf(act.bottom));
  else { const b = tabsIn('bottom'); if (b.length) selectIn('bottom', b[0]); }
  selectIn('center', act.center && act.center !== 'graph' && tabEl(tabOf(act.center)) && areaOf(tabOf(act.center)) === 'center' ? tabOf(act.center) : 'graph');
  syncCenter();
  if (l.dockOpen) toggle(true); else applyHeight();
}

/** Apply the saved panel height. */
function applyHeight(): void {
  const open = isOpen();
  dock().style.height = `${height}px`;
  document.body.classList.toggle('dock-open', open);
  document.body.style.setProperty('--dock-h', `${height}px`);
  $('#cy').style.bottom = open ? `${height + 4}px` : '26px';
  $('.hint').style.display = open ? 'none' : '';
  $('#progress').style.bottom = open ? `${height + 14}px` : '36px';
  const cy = (window.CA as { graph?: { cy?: { resize(): void } } } | undefined)?.graph?.cy;
  if (cy) cy.resize();
  if (typeof active === 'number') fitTerm(active);
}

/** Show, hide or toggle the bottom panel. Names the Files view after the open repository. */
export function toggle(force?: boolean): void {
  const show = force == null ? !isOpen() : force;
  dock().hidden = !show;
  applyHeight();
  if (show && active === 'files') void ensureExplorer();
  if (show) document.getElementById('explorerRoot')?.replaceChildren(state.root ? (state.root.split(/[\\/]/).pop() || 'Explorer') : 'Explorer');
  syncButtons();
  layout.save({ dockOpen: show });
}

/** Is this tab currently on screen (its area visible and it is the active tab there)? */
function showing(tab: Tab): boolean {
  const area = areaOf(tab);
  return area === 'bottom' ? isOpen() && active === tab : area === 'center' ? centerActive === tab : rightVisible() && rightActive === tab;
}

/** Update the toggle buttons. */
export function syncButtons(): void {
  $('#btnFiles').classList.toggle('on', showing('files'));
  $('#btnPatterns').classList.toggle('on', showing('patterns'));
  $('#btnAI').classList.toggle('on', showing('ai'));
  $('#btnTerminal').classList.toggle('on', [...terms.keys()].some((id) => showing(id)));
  const tb = document.getElementById('toggleBottom');
  if (tb) tb.classList.toggle('on', isOpen());
}

/** Make `tab` the active one of its area without changing visibility. */
function selectIn(area: Area, tab: Tab): void {
  if (area === 'bottom') active = tab; else if (area === 'right') rightActive = tab; else centerActive = tab;
  for (const el of AREA[area].tabs().querySelectorAll<HTMLElement>('.dtab')) el.classList.toggle('active', el.dataset.tab === String(tab));
  for (const el of [...AREA[area].body().children] as HTMLElement[]) el.hidden = el !== paneEl(tab);
  if (area === 'center') AREA.center.body().hidden = tab === 'graph' || !tabsIn('center').length;
}

/** Show a tab ('files', 'patterns', 'ai', 'inspector' or a terminal id) in whichever area holds it. */
export function select(tab: Tab): void {
  const area = areaOf(tab);
  selectIn(area, tab);
  if (area === 'bottom') { if (!isOpen()) toggle(true); } else if (area === 'right' && !rightVisible()) hooks.showRight(true);
  if (area === 'center') syncCenter();
  syncButtons();
  if (typeof tab === 'number') { fitTerm(tab); const t = terms.get(tab); if (t) t.term.focus(); }
  else if (tab === 'files') void ensureExplorer();
  persistTabs();
}

/** Bring a tab to the front of its area if that area is visible (never opens a hidden panel). */
let lastPointer: { el: Element | null; t: number } = { el: null, t: 0 };
document.addEventListener('pointerdown', (e) => { lastPointer = { el: e.target as Element, t: Date.now() }; }, true);

/** Show a tab in its area. */
export function reveal(tab: Tab): void {
  const area = areaOf(tab);
  if (area === 'bottom' ? !isOpen() : area === 'right' ? !rightVisible() : false) return;
  // Don't pull the user away from the pane they just clicked in (e.g. a Patterns match).
  if (Date.now() - lastPointer.t < 800 && lastPointer.el && AREA[area].body().contains(lastPointer.el)) return;
  if ((area === 'bottom' ? active : area === 'right' ? rightActive : centerActive) !== tab) select(tab);
}

/** Show a tab, or hide its area when that tab is already showing. */
export function toggleTab(tab: 'files' | 'patterns' | 'ai' | 'inspector'): void {
  if (showing(tab)) { const a = areaOf(tab); if (a === 'bottom') toggle(false); else if (a === 'right') hooks.showRight(false); else select('graph'); return; }
  select(tab);
}

/** Wire the panel resize handles. */
function setupResize(): void {
  const handle = $('#dockResize');
  handle.addEventListener('mousedown', (e) => {
    e.preventDefault();
    const startY = e.clientY, startH = height;
    const wrap = $('.canvas-wrap');
    const move = (ev: MouseEvent) => {
      height = Math.max(120, Math.min(wrap.clientHeight - 80, startH + (startY - ev.clientY)));
      applyHeight();
      layout.save({ dockH: height });
    };
    const up = () => { window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up); };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  });
}

// ------------------------------------------------------------ files

/** Fill the file explorer (the Files side view) for the open repository, once per repository. */
export async function ensureExplorer(): Promise<void> {
  if (!state.root) {
    $('#explorer').textContent = '';
    $('#explorer').appendChild(h('p.muted.small', { style: { padding: '8px' } }, 'Open a repository to browse its files.'));
    return;
  }
  if (rootLoadedFor === state.root) return;
  rootLoadedFor = state.root;
  expanded.clear();
  const tree = $('#explorer');
  tree.textContent = '';
  tree.appendChild(await dirList(''));
}

/** List a folder in the file explorer. */
async function dirList(rel: string): Promise<HTMLElement> {
  const ul = h('ul.tree');
  let entries: DirEntry[] = [];
  try { entries = await window.atlas.listDir(state.root!, rel); } catch (e) { ul.appendChild(h('li.muted.small', (e as Error).message)); return ul; }
  const indexed = state.model;
  for (const e of entries) {
    const known = !!(indexed && indexed.get(e.path));
    const row = h('div.row-item' + (e.dir ? '.dir' : '') + (known ? '.indexed' : '') + (e.ignored ? '.ignored' : ''), { title: e.path + (known ? '\n(in the code graph)' : '') + (e.ignored ? '\n(ignored by git)' : '') },
      h('span.twisty', e.dir ? icon('chevron-right') : ''), h('span.fname', e.name));
    const li = h('li', row);
    row.dataset.path = e.path;
    if (e.dir) {
      row.onclick = async () => {
        const open = expanded.has(e.path);
        if (open) { expanded.delete(e.path); row.classList.remove('open'); li.querySelector('ul')?.remove(); return; }
        expanded.add(e.path);
        row.classList.add('open');
        li.appendChild(await dirList(e.path));
      };
    } else {
      row.onclick = () => { void openFile(e.path); };
      row.ondblclick = () => { if (known) actions.reveal(e.path); };
    }
    ul.appendChild(li);
  }
  return ul;
}

/** Open a file in the editor, optionally highlighting lines from–to (and bring back an explorer a diff hid). Unsaved edits of a file are kept when it is reopened. The explorer lives in the Files side view; the file opens in the Editor panel. */
export async function openFile(rel: string, from?: number, to?: number): Promise<void> {
  if (!state.root) { toast('Open a repository first', 'error'); return; }
  select('files');
  currentFile = { path: rel, from, to };
  for (const el of document.querySelectorAll('#explorer .row-item.active')) el.classList.remove('active');
  const row = document.querySelector<HTMLElement>(`#explorer .row-item[data-path="${CSS.escape(rel)}"]`);
  if (row) row.classList.add('active');
  renderHead();
  $('#viewerDiff').hidden = true;
  editor.closeDiff();
  viewerMessage('Loading…');
  try {
    const res = await window.atlas.readSource(state.root, rel);
    if (!currentFile || currentFile.path !== rel) return;
    if (res.text == null) { viewerMessage('File too large to display (> 4 MB).'); return; }
    if (/\u0000/.test(res.text.slice(0, 8000))) { viewerMessage('Binary file.'); return; }
    await renderCode(res.text, rel, from, to, res.hash);
    renderHead();
    fileHooks.opened(rel);
  } catch (e) {
    viewerMessage(errText(e));
  }
}

/** Hooks other modules use to follow the editor (git change marks, source control). */
export const fileHooks: { opened: (rel: string) => void; saved: (rel: string) => void; compareWithHead: (rel: string) => void; history: (rel: string) => void } = {
  opened: () => undefined, saved: () => undefined, compareWithHead: () => undefined, history: () => undefined,
};

/** The editor's header: a breadcrumb with the unsaved dot, and an icon toolbar (save, revert, read-only, diff, history, graph, terminal, external editor). */
function renderHead(): void {
  const head = $('#viewerHead');
  if (!head || !currentFile) return;
  const rel = currentFile.path;
  const { from, to } = currentFile;
  const dirty = editor.isDirty(rel);
  const parts = rel.split('/');
  const ro = editor.isReadOnly();
  head.textContent = '';
  head.append(
    h('div.vcrumb', { title: rel }, icon('file'),
      ...parts.slice(0, -1).map((p) => h('span.vdir', p)),
      h('span.vpath', parts[parts.length - 1]),
      h('span.dirty-dot#viewerDirty', { hidden: !dirty, title: 'Unsaved changes' }, '●'),
      from ? h('span.vrange', `:${from}${to && to !== from ? '–' + to : ''}`) : ''),
    h('div.vtools',
      iconButton('save', 'Save (Ctrl/Cmd+S)', () => { void saveFile(rel); }, { id: 'fileSave', disabled: !dirty }),
      ...(dirty ? [iconButton('undo', 'Revert: discard unsaved changes', () => { void revertFile(rel); }, { id: 'fileRevert' })] : []),
      iconButton(ro ? 'lock' : 'unlock', ro ? 'Read-only — click to edit' : 'Editable — click to make read-only', () => { editor.setReadOnly(!editor.isReadOnly()); renderHead(); }, { id: 'fileReadOnly', cls: ro ? 'on' : '' }),
      h('span.vsep'),
      iconButton('diff', 'Compare with the last commit', () => fileHooks.compareWithHead(rel), { id: 'fileDiff' }),
      iconButton('history', 'Commits that changed this file', () => fileHooks.history(rel), { id: 'fileHistory' }),
      ...(state.model && state.model.get(rel) ? [iconButton('graph', 'Show in the graph', () => actions.reveal(rel))] : []),
      iconButton('terminal', 'Terminal in this folder', () => { void openTerminal(rel); }),
      iconButton('external', 'Open in your editor', () => { window.atlas.openInEditor(state.root!, rel, from || 1).catch((e: Error) => toast(e.message, 'error')); })));
}

/** Save a file from the editor; on a conflict (changed on disk) ask to overwrite, reload or compare. */
export async function saveFile(rel?: string, opts?: { quiet?: boolean }): Promise<boolean> {
  const path = rel || (currentFile && currentFile.path) || '';
  if (!state.root || !path) return false;
  const text = editor.textOf(path);
  if (text == null) return false;
  if (!editor.isDirty(path)) return true;
  try {
    const res = await window.atlas.fileWrite(state.root, path, text, editor.hashOf(path));
    editor.markSaved(path, res.hash);
  } catch (e) {
    const msg = errText(e);
    if (!/CONFLICT/.test(msg)) { toast(msg, 'error'); return false; }
    const pick = await choose('File changed on disk', `${path} was changed outside the editor since you opened it.`, [
      { value: 'compare', label: 'Compare' }, { value: 'reload', label: 'Reload from disk (discard mine)' }, { value: 'overwrite', label: 'Overwrite', primary: true }]);
    if (pick === 'overwrite') { const res = await window.atlas.fileWrite(state.root, path, text, ''); editor.markSaved(path, res.hash); }
    else if (pick === 'reload') { await revertFile(path, true); return false; }
    else if (pick === 'compare') { const disk = await window.atlas.readSource(state.root, path); await compare(path, disk.text || '', text, 'On disk', 'Yours (unsaved)'); return false; }
    else return false;
  }
  renderHead();
  if (!opts || !opts.quiet) toast(`Saved ${path}`);
  fileHooks.saved(path);
  return true;
}

/** Save every file with unsaved edits; re-index once. */
export async function saveAll(): Promise<void> {
  const list = editor.dirtyFiles();
  if (!list.length) { toast('Nothing to save'); return; }
  let n = 0;
  for (const f of list) if (await saveFile(f, { quiet: true })) n++;
  toast(`Saved ${n} of ${list.length} files`);
}

/** Discard a file's unsaved edits (asks first unless `force`). */
export async function revertFile(rel?: string, force?: boolean): Promise<void> {
  const path = rel || (currentFile && currentFile.path) || '';
  if (!state.root || !path) return;
  if (!force && editor.isDirty(path) && !window.confirm(`Discard your unsaved changes to ${path}?`)) return;
  const res = await window.atlas.readSource(state.root, path);
  editor.revert(path, res.text || '', res.hash || '');
  renderHead();
}

/** Is the open diff shown side by side with both panes visible (tests)? */
export const diffSideBySide = (): boolean => editor.diffSideBySide();

/** Show a diff of two texts of a file in the editor pane (read-only) with a breadcrumb header: side by side even in a narrow panel (or inline, remembered), the explorer can be hidden for room; Close returns to the file. (The explorer is a side view now, so the diff has the whole panel.) */
export async function compare(rel: string, left: string, right: string, leftLabel: string, rightLabel: string): Promise<void> {
  select('files');
  currentFile = currentFile && currentFile.path === rel ? currentFile : { path: rel };
  const head = $('#viewerHead');
  head.textContent = '';
  let inline = false;
  try { inline = localStorage.getItem('codeatlas.diffInline') === '1'; } catch { /* default: side by side */ }
  const pane = $('#filesPane');
  /** The Side by side / Inline switch. */
  const seg = () => h('div.seg.diff-mode', { role: 'group', 'aria-label': 'Diff layout' },
    h('button#diffSplit' + (inline ? '' : '.on'), { title: 'Old on the left, new on the right', onclick: () => setInline(false) }, 'Side by side'),
    h('button#diffInline' + (inline ? '.on' : ''), { title: 'Old and new lines in one column', onclick: () => setInline(true) }, 'Inline'));
  /** Switch the layout and remember it. */
  const setInline = (v: boolean) => { inline = v; try { localStorage.setItem('codeatlas.diffInline', v ? '1' : '0'); } catch { /* per session only */ } editor.setDiffInline(v); head.querySelector('.diff-mode')!.replaceWith(seg()); };
  head.append(h('div.vcrumb', { title: rel }, icon('diff'), h('span.vpath', rel.split('/').pop() || rel), h('span.vrange', `${leftLabel} ↔ ${rightLabel}`)),
    h('div.vtools', seg(),
      h('button.tiny#diffClose', { onclick: () => { void openFile(rel); } }, icon('x'), 'Close diff')));
  $('#viewerMsg').hidden = true;
  $('#viewerEditor').hidden = true;
  $('#viewerDiff').hidden = false;
  await editor.showDiff($('#viewerDiff'), left, right, rel, { inline });
}

/** Viewer state for tests. */
export const viewer = { highlighted: editor.highlighted, current: editor.current, appendText: editor.appendText, dirtyFiles: editor.dirtyFiles, diffChanges: editor.diffChanges };

/** Show a message (loading, too large, binary) in place of the editor. */
function viewerMessage(text: string): void {
  $('#viewerEditor').hidden = true;
  const msg = $('#viewerMsg');
  msg.hidden = false;
  msg.textContent = text;
}

/** Show code in the Monaco editor with lines from–to highlighted. */
async function renderCode(text: string, rel: string, from?: number, to?: number, hash?: string): Promise<void> {
  $('#viewerMsg').hidden = true;
  $('#viewerEditor').hidden = false;
  await editor.show($('#viewerEditor'), text, rel, from, to, { hash });
}

/** Mark files with unsaved edits in the explorer and the header. */
function syncDirty(): void {
  const dirty = new Set(editor.dirtyFiles());
  for (const el of document.querySelectorAll<HTMLElement>('#explorer .row-item[data-path]')) el.classList.toggle('dirty', dirty.has(el.dataset.path || ''));
  const dot = document.getElementById('viewerDirty');
  const cur = currentFile && currentFile.path;
  if (dot && cur) {
    const d = dirty.has(cur);
    if (dot.hidden === d) renderHead();
  }
  const tab = document.querySelector<HTMLElement>('.dtab[data-tab="files"]');
  if (tab) tab.classList.toggle('has-dirty', dirty.size > 0);
}

// ------------------------------------------------------------ terminal

function fitTerm(id: number): void {
  const t = terms.get(id);
  if (!t || t.pane.hidden || !isOpen()) return;
  try {
    t.fit.fit();
    void window.atlas.termResize(id, t.term.cols, t.term.rows);
  } catch { /* not visible yet */ }
}

/** Terminal colours for the current theme (neutral Graphite tones, blue cursor). */
function termTheme(): Record<string, string> {
  const dark = document.documentElement.dataset.theme === 'dark';
  return dark
    ? { background: '#111113', foreground: '#ededef', cursor: '#60a5fa', selectionBackground: '#2c3e5c' }
    : { background: '#fbfbfc', foreground: '#18181b', cursor: '#2563eb', selectionBackground: '#cfe0fb' };
}

/** Re-apply the theme to all terminals. */
export function retheme(): void {
  for (const t of terms.values()) t.term.options.theme = termTheme();
  editor.retheme();
}

/** Open a new terminal tab in the repository root (or the folder of `rel`). */
export function openTerminal(rel?: string): Promise<TerminalInfo | null> {
  return runInTerminal((size) => window.atlas.termCreate(state.root, { ...size, rel }));
}

/**
 * Open a terminal tab for a session the main process starts (a shell, or a
 * command such as `openwiki --update`). `onExit` runs when it ends.
 */
export async function runInTerminal(start: (size: { cols: number; rows: number }) => Promise<TerminalInfo>, onExit?: (code: number | null) => void): Promise<TerminalInfo | null> {
  // New terminals open in the area that already holds terminals (bottom by default).
  const last = [...terms.values()].pop();
  const area: Area = last ? areaOf(last.info.id) : 'bottom';
  if (area === 'bottom' && !isOpen()) toggle(true);
  if (area === 'right' && !rightVisible()) hooks.showRight(true);
  const pane = h('div.term-pane');
  AREA[area].body().appendChild(pane);
  const term = new window.Terminal({
    fontFamily: getComputedStyle(document.documentElement).getPropertyValue('--mono') || 'monospace',
    fontSize: 12, cursorBlink: true, scrollback: 5000, theme: termTheme(), allowProposedApi: false,
  });
  const fit = new window.FitAddon.FitAddon();
  term.loadAddon(fit);
  term.open(pane);
  try { fit.fit(); } catch { /* sized below */ }
  let info: TerminalInfo;
  try {
    info = await start({ cols: term.cols || 100, rows: term.rows || 24 });
  } catch (e) {
    pane.remove();
    term.dispose();
    toast((e as Error).message, 'error');
    return null;
  }
  termCount++;
  const label = info.title || `${info.shell.split(/[\\/]/).pop()} ${termCount}`;
  const tab = h('div.dtab', { title: `${info.shell} in ${info.cwd}\nbackend: ${info.backend}` },
    h('span', '▸ ' + label),
    h('button.x', { title: 'Kill terminal', onclick: (e: Event) => { e.stopPropagation(); closeTerminal(info.id); } }, '×'));
  tab.dataset.tab = String(info.id);
  tab.draggable = true;
  tab.onclick = () => select(info.id);
  AREA[area].tabs().insertBefore(tab, AREA[area].anchor());
  const entry: TermTab = { kind: 'terminal', info, term, fit, pane, tab, exited: false, onExit };
  terms.set(info.id, entry);
  term.onData((d) => {
    if (entry.exited) return;
    // Plain pipes (Windows fallback) have no tty echo.
    if (info.backend === 'pipe') term.write(d === '\r' ? '\r\n' : d);
    void window.atlas.termWrite(info.id, d);
  });
  if (info.backend !== 'pty') term.write(`\x1b[2m[${info.backend === 'python' ? 'pseudo-terminal via python3 pty' : info.backend === 'script' ? 'pseudo-terminal via script(1)' : 'pipe mode'} — node-pty unavailable, so no live resize]\x1b[0m\r\n`);
  new ResizeObserver(() => fitTerm(info.id)).observe(pane);
  select(info.id);
  return info;
}

/** Close a terminal tab and end its process. */
function closeTerminal(id: number): void {
  const t = terms.get(id);
  if (!t) return;
  if (!t.exited) void window.atlas.termKill(id);
  t.term.dispose();
  t.pane.remove();
  t.tab.remove();
  terms.delete(id);
  const rest = tabsIn('bottom');
  if (active === id) { if (rest.length) select(rest[rest.length - 1]); else toggle(false); }
  if (rightActive === id) { const r = tabsIn('right'); if (r.length) select(r[0]); else hooks.showRight(false); }
  syncButtons();
}

// ------------------------------------------------------------ init

/** Wire the dock: tabs, panel areas, the explorer (icon refresh), the editor's save hooks and the unsaved-files guard on unload. */
export function init(): void {
  editor.hooks.save = (rel) => { void saveFile(rel); };
  editor.hooks.saveAll = () => { void saveAll(); };
  editor.onChange(syncDirty);
  window.addEventListener('beforeunload', (e) => { if (editor.dirtyFiles().length) { e.preventDefault(); e.returnValue = false; } });
  setupResize();
  $('#filesTab').onclick = () => select('files');
  $('#patternsTab').onclick = () => select('patterns');
  $('#aiTab').onclick = () => select('ai');
  $('#inspectorTab').onclick = () => select('inspector');
  $('#graphTab').onclick = () => select('graph');
  setupDrag();
  $('#newTerm').onclick = () => { void openTerminal(); };
  $('#dockClose').onclick = () => toggle(false);
  $('#dockMax').onclick = () => {
    const wrap = $('.canvas-wrap');
    height = height > wrap.clientHeight * 0.6 ? 300 : wrap.clientHeight - 80;
    applyHeight();
  };
  $('#explorerRefresh').onclick = () => { rootLoadedFor = null; void ensureExplorer(); };
  $('#btnFiles').onclick = () => toggleTab('files');
  $('#btnPatterns').onclick = () => toggleTab('patterns');
  $('#btnAI').onclick = () => toggleTab('ai');
  $('#btnTerminal').onclick = () => {
    const ids = [...terms.keys()];
    const shown = ids.find((id) => showing(id));
    if (shown != null) { if (areaOf(shown) === 'bottom') toggle(false); else hooks.showRight(false); return; }
    if (ids.length) select(ids[ids.length - 1]); else void openTerminal();
  };
  window.atlas.onTermData((e) => { const t = terms.get(e.id); if (t) t.term.write(e.data); });
  window.atlas.onTermExit((e) => {
    const t = terms.get(e.id);
    if (!t) return;
    t.exited = true;
    t.term.write(`\r\n\x1b[2m[process exited${e.code != null ? ` with code ${e.code}` : ''}]\x1b[0m\r\n`);
    t.tab.classList.add('exited');
    if (t.onExit) t.onExit(e.code);
  });
  window.addEventListener('resize', () => applyHeight());
}

/** Called when a new index (repository) is loaded. Refreshes the Files view when it is showing. */
export function onIndexChanged(): void {
  rootLoadedFor = null;
  const name = document.getElementById('explorerRoot');
  if (name) name.textContent = state.root && !state.root.startsWith('workspace:') ? (state.root.split(/[\\/]/).pop() || 'Explorer') : 'Explorer';
  if (!document.querySelector('#side .view[data-view="explorer"]')?.hasAttribute('hidden') || (isOpen() && active === 'files')) void ensureExplorer();
}
