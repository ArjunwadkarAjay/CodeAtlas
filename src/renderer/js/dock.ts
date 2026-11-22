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
import { $, h, toast } from './util.js';
import { state, actions } from './context.js';
import * as layout from './layout.js';
import { icon } from './icons.js';
import type { DirEntry, TerminalInfo } from '../../shared/ipc.js';
import type { ITerminalAddon, Terminal as XTerm } from '@xterm/xterm';

/** A terminal tab. */
interface TermTab { kind: 'terminal'; info: TerminalInfo; term: XTerm; fit: { fit(): void } & ITerminalAddon; pane: HTMLElement; tab: HTMLElement; exited: boolean; onExit?: (code: number | null) => void }

const terms = new Map<number, TermTab>();
/** 'files' | 'patterns' | 'ai' or a terminal id */
type Tab = 'files' | 'patterns' | 'ai' | 'inspector' | number;
/** A panel area. */
type Area = 'bottom' | 'right';
const PANES: Record<string, string> = { files: '#filesPane', patterns: '#patternsPane', ai: '#aiPane', inspector: '#inspectorPane' };
const TAB_EL: Record<string, string> = { files: '#filesTab', patterns: '#patternsTab', ai: '#aiTab', inspector: '#inspectorTab' };
/** active tab of the bottom area (`active`) and of the right area */
let active: Tab = 'files';
let rightActive: Tab = 'inspector';
let height = 300;
let termCount = 0;
let currentFile: { path: string; from?: number; to?: number } | null = null;
const expanded = new Set<string>();
let rootLoadedFor: string | null = null;

/** The dock element. */
const dock = () => $('#dock');
/** Is the dock open? */
const isOpen = () => !dock().hidden;

const LANG_BY_EXT: Record<string, string> = {
  ts: 'typescript', tsx: 'typescript', mts: 'typescript', cts: 'typescript', js: 'javascript', jsx: 'javascript', mjs: 'javascript', cjs: 'javascript',
  py: 'python', go: 'go', rs: 'rust', java: 'java', kt: 'kotlin', kts: 'kotlin', swift: 'swift', m: 'objectivec', mm: 'objectivec',
  rb: 'ruby', cs: 'csharp', cpp: 'cpp', cc: 'cpp', cxx: 'cpp', hpp: 'cpp', h: 'c', c: 'c', scala: 'scala', php: 'php', dart: 'dart',
  pl: 'perl', pm: 'perl', lua: 'lua', ex: 'elixir', exs: 'elixir', sh: 'bash', bash: 'bash', zsh: 'bash', sql: 'sql', r: 'r',
  groovy: 'groovy', gradle: 'groovy', json: 'json', yml: 'yaml', yaml: 'yaml', toml: 'ini', ini: 'ini', md: 'markdown', xml: 'xml',
  html: 'xml', vue: 'xml', svelte: 'xml', css: 'css', scss: 'scss', less: 'less', proto: 'protobuf', dockerfile: 'dockerfile', makefile: 'makefile',
};
/** Syntax-highlight language of a path. */
const langOf = (p: string) => {
  const base = p.split('/').pop() || '';
  if (/^dockerfile$/i.test(base)) return 'dockerfile';
  if (/^makefile$/i.test(base)) return 'makefile';
  const m = /\.([^.]+)$/.exec(base);
  return m ? LANG_BY_EXT[m[1].toLowerCase()] : undefined;
};

// ------------------------------------------------------------ layout

const AREA = {
  bottom: { tabs: () => $('#dockTabs'), body: () => $('#dockBody'), anchor: () => $('#newTerm') },
  right: { tabs: () => $('#rightTabs'), body: () => $('#rightBody'), anchor: () => $('#rightTabs .spacer') },
};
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
  return el && el.closest('#rightTabs') ? 'right' : 'bottom';
}
/** Is the right panel visible? */
const rightVisible = () => !document.body.classList.contains('no-right');
/** Hook set by the workbench to show / hide the right panel. */
export const hooks: { showRight(show: boolean): void } = { showRight: () => undefined };

/** The tabs of an area in order. */
function tabsIn(area: Area): Tab[] {
  return [...AREA[area].tabs().querySelectorAll<HTMLElement>('.dtab')].map((e) => tabOf(e.dataset.tab || ''));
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
  }
  select(tab);
  persistTabs();
}

/** Persist the tab placement. */
function persistTabs(): void {
  const named = (area: Area) => tabsIn(area).filter((t) => typeof t !== 'number').map(keyOf);
  layout.save({ areas: { bottom: named('bottom'), right: named('right') }, active: { bottom: keyOf(active), right: keyOf(rightActive) } });
}

/** Drag & drop: reorder tabs in a strip or move them to the other area. */
function setupDrag(): void {
  let dragging: Tab | null = null;
  const clear = () => document.querySelectorAll('.drop-before, .drop-target').forEach((e) => e.classList.remove('drop-before', 'drop-target'));
  document.addEventListener('dragstart', (e) => {
    const t = (e.target as HTMLElement).closest<HTMLElement>('.area-tabs .dtab');
    if (!t) return;
    dragging = tabOf(t.dataset.tab || '');
    e.dataTransfer!.effectAllowed = 'move';
    e.dataTransfer!.setData('text/x-codeatlas-tab', t.dataset.tab || '');
  });
  for (const area of ['bottom', 'right'] as Area[]) {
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
      if (area === 'bottom') toggle(true); else hooks.showRight(true);
      moveTab(t, area, over && tabOf(over.dataset.tab || '') !== t ? over : null);
    });
  }
  document.addEventListener('dragend', () => { dragging = null; clear(); });
}

/** Put every tab back in its default area and order (Reset Layout). */
export function resetTabs(): void {
  for (const t of ['files', 'patterns', 'ai'] as Tab[]) { const te = tabEl(t), pe = paneEl(t); if (te && pe) { AREA.bottom.tabs().insertBefore(te, AREA.bottom.anchor()); AREA.bottom.body().appendChild(pe); } }
  for (const id of [...terms.keys()]) { const t = terms.get(id)!; AREA.bottom.tabs().insertBefore(t.tab, AREA.bottom.anchor()); AREA.bottom.body().appendChild(t.pane); }
  const it = tabEl('inspector'), ip = paneEl('inspector');
  if (it && ip) { AREA.right.tabs().insertBefore(it, AREA.right.anchor()); AREA.right.body().appendChild(ip); }
  height = 300;
  selectIn('right', 'inspector');
  selectIn('bottom', 'files');
  toggle(false);
  persistTabs();
}

/** Re-apply saved tab placement (called once the settings are loaded). */
export function restore(): void {
  const l = layout.get();
  if (typeof l.dockH === 'number') height = l.dockH;
  for (const area of ['bottom', 'right'] as Area[]) {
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

/** Show, hide or toggle the bottom panel. */
export function toggle(force?: boolean): void {
  const show = force == null ? !isOpen() : force;
  dock().hidden = !show;
  applyHeight();
  if (show && active === 'files') void ensureExplorer();
  syncButtons();
  layout.save({ dockOpen: show });
}

/** Is this tab currently on screen (its area visible and it is the active tab there)? */
function showing(tab: Tab): boolean {
  return areaOf(tab) === 'bottom' ? isOpen() && active === tab : rightVisible() && rightActive === tab;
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
  if (area === 'bottom') active = tab; else rightActive = tab;
  for (const el of AREA[area].tabs().querySelectorAll<HTMLElement>('.dtab')) el.classList.toggle('active', el.dataset.tab === String(tab));
  for (const el of [...AREA[area].body().children] as HTMLElement[]) el.hidden = el !== paneEl(tab);
}

/** Show a tab ('files', 'patterns', 'ai', 'inspector' or a terminal id) in whichever area holds it. */
export function select(tab: Tab): void {
  const area = areaOf(tab);
  selectIn(area, tab);
  if (area === 'bottom') { if (!isOpen()) toggle(true); } else if (!rightVisible()) hooks.showRight(true);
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
  if (area === 'bottom' ? !isOpen() : !rightVisible()) return;
  // Don't pull the user away from the pane they just clicked in (e.g. a Patterns match).
  if (Date.now() - lastPointer.t < 800 && lastPointer.el && AREA[area].body().contains(lastPointer.el)) return;
  if ((area === 'bottom' ? active : rightActive) !== tab) select(tab);
}

/** Show a tab, or hide its area when that tab is already showing. */
export function toggleTab(tab: 'files' | 'patterns' | 'ai' | 'inspector'): void {
  if (showing(tab)) { if (areaOf(tab) === 'bottom') toggle(false); else hooks.showRight(false); return; }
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

async function ensureExplorer(): Promise<void> {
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
    const row = h('div.row-item' + (e.dir ? '.dir' : '') + (known ? '.indexed' : ''), { title: e.path + (known ? '\n(in the code graph)' : '') },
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

/** Open a file in the viewer, optionally highlighting lines from–to. */
export async function openFile(rel: string, from?: number, to?: number): Promise<void> {
  if (!state.root) { toast('Open a repository first', 'error'); return; }
  select('files');
  currentFile = { path: rel, from, to };
  for (const el of document.querySelectorAll('#explorer .row-item.active')) el.classList.remove('active');
  const row = document.querySelector<HTMLElement>(`#explorer .row-item[data-path="${CSS.escape(rel)}"]`);
  if (row) row.classList.add('active');
  const head = $('#viewerHead');
  const body = $('#viewerBody');
  head.textContent = '';
  head.append(h('span.vpath', rel), from ? h('span.muted', ` :${from}${to && to !== from ? '-' + to : ''}`) : '',
    state.model && state.model.get(rel) ? h('button.tiny', { onclick: () => actions.reveal(rel) }, 'Show in graph') : '',
    h('button.tiny', { onclick: () => window.atlas.openInEditor(state.root!, rel, from || 1).catch((e: Error) => toast(e.message, 'error')) }, 'Open in editor'),
    h('button.tiny', { onclick: () => { void openTerminal(rel); } }, 'Terminal here'));
  body.textContent = 'Loading…';
  try {
    const res = await window.atlas.readSource(state.root, rel);
    if (currentFile.path !== rel) return;
    if (res.text == null) { body.textContent = 'File too large to display (> 4 MB).'; return; }
    if (/\u0000/.test(res.text.slice(0, 8000))) { body.textContent = 'Binary file.'; return; }
    renderCode(body, res.text, rel, from, to);
  } catch (e) {
    body.textContent = (e as Error).message;
  }
}

/** Render highlighted code with line numbers. */
function renderCode(body: HTMLElement, text: string, rel: string, from?: number, to?: number): void {
  const lang = langOf(rel);
  let html: string;
  if (lang && text.length < 400_000 && window.hljs && window.hljs.getLanguage(lang)) {
    html = window.hljs.highlight(text, { language: lang, ignoreIllegals: true }).value;
  } else {
    html = text.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c] as string));
  }
  // Split highlighted HTML into lines, re-opening spans that cross line breaks.
  const lines: string[] = [];
  const open: string[] = [];
  for (const raw of html.split('\n')) {
    let line = open.join('') + raw;
    const tags = raw.match(/<span[^>]*>|<\/span>/g) || [];
    for (const t of tags) { if (t === '</span>') open.pop(); else open.push(t); }
    line += '</span>'.repeat(open.length);
    lines.push(line);
  }
  const gutter = String(lines.length).length;
  const pre = h('pre.code.hljs');
  pre.innerHTML = lines.map((l, i) => {
    const n = i + 1;
    const hl = from && n >= from && n <= (to || from) ? ' hl' : '';
    return `<span class="cl${hl}" data-line="${n}"><span class="ln" style="width:${gutter + 1}ch">${n}</span>${l || ' '}</span>`;
  }).join('');
  body.textContent = '';
  body.appendChild(pre);
  if (from) {
    const target = pre.querySelector<HTMLElement>(`[data-line="${Math.max(1, from - 3)}"]`);
    if (target) body.scrollTop = target.offsetTop - 4;
  }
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

/** Terminal colours for the current theme. */
function termTheme(): Record<string, string> {
  const dark = document.documentElement.dataset.theme === 'dark';
  return dark
    ? { background: '#12151a', foreground: '#e3e6eb', cursor: '#8ea2ff', selectionBackground: '#33406b' }
    : { background: '#fbfbfc', foreground: '#22262d', cursor: '#3b4f9a', selectionBackground: '#cfd8f3' };
}

/** Re-apply the theme to all terminals. */
export function retheme(): void {
  for (const t of terms.values()) t.term.options.theme = termTheme();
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

export function init(): void {
  setupResize();
  $('#filesTab').onclick = () => select('files');
  $('#patternsTab').onclick = () => select('patterns');
  $('#aiTab').onclick = () => select('ai');
  $('#inspectorTab').onclick = () => select('inspector');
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

/** Called when a new index (repository) is loaded. */
export function onIndexChanged(): void {
  rootLoadedFor = null;
  if (isOpen() && active === 'files') void ensureExplorer();
}
