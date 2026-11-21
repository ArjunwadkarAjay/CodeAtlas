/*
 * Code Atlas renderer — VS Code-style bottom dock:
 *   Files     lazy file explorer of the opened codebase + read-only viewer
 *             with syntax highlighting, jumping to a symbol's line range
 *   Terminal  integrated shells (xterm.js; node-pty or script(1) backend)
 */
import { $, h, toast } from './util.js';
import { state, actions } from './context.js';
import type { DirEntry, TerminalInfo } from '../../shared/ipc.js';
import type { ITerminalAddon, Terminal as XTerm } from '@xterm/xterm';

interface TermTab { kind: 'terminal'; info: TerminalInfo; term: XTerm; fit: { fit(): void } & ITerminalAddon; pane: HTMLElement; tab: HTMLElement; exited: boolean; onExit?: (code: number | null) => void }

const terms = new Map<number, TermTab>();
/** 'files' | 'patterns' | 'ai' or a terminal id */
type Tab = 'files' | 'patterns' | 'ai' | number;
const PANES: Record<string, string> = { files: '#filesPane', patterns: '#patternsPane', ai: '#aiPane' };
let active: Tab = 'files';
let height = 300;
let termCount = 0;
let currentFile: { path: string; from?: number; to?: number } | null = null;
const expanded = new Set<string>();
let rootLoadedFor: string | null = null;

const dock = () => $('#dock');
const isOpen = () => !dock().hidden;

const LANG_BY_EXT: Record<string, string> = {
  ts: 'typescript', tsx: 'typescript', mts: 'typescript', cts: 'typescript', js: 'javascript', jsx: 'javascript', mjs: 'javascript', cjs: 'javascript',
  py: 'python', go: 'go', rs: 'rust', java: 'java', kt: 'kotlin', kts: 'kotlin', swift: 'swift', m: 'objectivec', mm: 'objectivec',
  rb: 'ruby', cs: 'csharp', cpp: 'cpp', cc: 'cpp', cxx: 'cpp', hpp: 'cpp', h: 'c', c: 'c', scala: 'scala', php: 'php', dart: 'dart',
  pl: 'perl', pm: 'perl', lua: 'lua', ex: 'elixir', exs: 'elixir', sh: 'bash', bash: 'bash', zsh: 'bash', sql: 'sql', r: 'r',
  groovy: 'groovy', gradle: 'groovy', json: 'json', yml: 'yaml', yaml: 'yaml', toml: 'ini', ini: 'ini', md: 'markdown', xml: 'xml',
  html: 'xml', vue: 'xml', svelte: 'xml', css: 'css', scss: 'scss', less: 'less', proto: 'protobuf', dockerfile: 'dockerfile', makefile: 'makefile',
};
const langOf = (p: string) => {
  const base = p.split('/').pop() || '';
  if (/^dockerfile$/i.test(base)) return 'dockerfile';
  if (/^makefile$/i.test(base)) return 'makefile';
  const m = /\.([^.]+)$/.exec(base);
  return m ? LANG_BY_EXT[m[1].toLowerCase()] : undefined;
};

// ------------------------------------------------------------ layout

function applyHeight(): void {
  const open = isOpen();
  dock().style.height = `${height}px`;
  $('#cy').style.bottom = open ? `${height + 4}px` : '26px';
  $('.hint').style.display = open ? 'none' : '';
  $('#progress').style.bottom = open ? `${height + 14}px` : '36px';
  const cy = (window.CA as { graph?: { cy?: { resize(): void } } } | undefined)?.graph?.cy;
  if (cy) cy.resize();
  if (typeof active === 'number') fitTerm(active);
}

export function toggle(force?: boolean): void {
  const show = force == null ? !isOpen() : force;
  dock().hidden = !show;
  syncButtons();
  applyHeight();
  if (show && active === 'files') void ensureExplorer();
  if (!show) syncButtons();
}

function syncButtons(): void {
  const open = isOpen();
  $('#btnFiles').classList.toggle('on', open && active === 'files');
  $('#btnTerminal').classList.toggle('on', open && typeof active === 'number');
  $('#btnPatterns').classList.toggle('on', open && active === 'patterns');
  $('#btnAI').classList.toggle('on', open && active === 'ai');
}

/** Show a dock tab ('files', 'patterns', 'ai' or a terminal id). */
export function select(tab: Tab): void {
  active = tab;
  for (const el of document.querySelectorAll<HTMLElement>('#dockTabs .dtab')) el.classList.toggle('active', el.dataset.tab === String(tab));
  for (const [name, sel] of Object.entries(PANES)) { const el = document.querySelector<HTMLElement>(sel); if (el) el.hidden = tab !== name; }
  for (const t of terms.values()) t.pane.hidden = t.info.id !== tab;
  syncButtons();
  if (typeof tab === 'number') { fitTerm(tab); const t = terms.get(tab); if (t) t.term.focus(); }
  else if (tab === 'files') void ensureExplorer();
}

/** Open the dock on a tab, or close it when that tab is already showing. */
export function toggleTab(tab: 'files' | 'patterns' | 'ai'): void {
  if (isOpen() && active === tab) { toggle(false); return; }
  toggle(true);
  select(tab);
}

function setupResize(): void {
  const handle = $('#dockResize');
  handle.addEventListener('mousedown', (e) => {
    e.preventDefault();
    const startY = e.clientY, startH = height;
    const wrap = $('.canvas-wrap');
    const move = (ev: MouseEvent) => {
      height = Math.max(120, Math.min(wrap.clientHeight - 80, startH + (startY - ev.clientY)));
      applyHeight();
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

async function dirList(rel: string): Promise<HTMLElement> {
  const ul = h('ul.tree');
  let entries: DirEntry[] = [];
  try { entries = await window.atlas.listDir(state.root!, rel); } catch (e) { ul.appendChild(h('li.muted.small', (e as Error).message)); return ul; }
  const indexed = state.model;
  for (const e of entries) {
    const known = !!(indexed && indexed.get(e.path));
    const row = h('div.row-item' + (e.dir ? '.dir' : '') + (known ? '.indexed' : ''), { title: e.path + (known ? '\n(in the code graph)' : '') },
      h('span.twisty', e.dir ? '▸' : ''), h('span.fname', e.name));
    const li = h('li', row);
    row.dataset.path = e.path;
    if (e.dir) {
      row.onclick = async () => {
        const open = expanded.has(e.path);
        if (open) { expanded.delete(e.path); row.querySelector('.twisty')!.textContent = '▸'; li.querySelector('ul')?.remove(); return; }
        expanded.add(e.path);
        row.querySelector('.twisty')!.textContent = '▾';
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
  if (!isOpen()) toggle(true);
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

function termTheme(): Record<string, string> {
  const dark = document.documentElement.dataset.theme === 'dark';
  return dark
    ? { background: '#12151a', foreground: '#e3e6eb', cursor: '#8ea2ff', selectionBackground: '#33406b' }
    : { background: '#fbfbfc', foreground: '#22262d', cursor: '#3b4f9a', selectionBackground: '#cfd8f3' };
}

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
  if (!isOpen()) toggle(true);
  const pane = h('div.term-pane');
  $('#dockBody').appendChild(pane);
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
  tab.onclick = () => select(info.id);
  $('#dockTabs').insertBefore(tab, $('#newTerm'));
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

function closeTerminal(id: number): void {
  const t = terms.get(id);
  if (!t) return;
  if (!t.exited) void window.atlas.termKill(id);
  t.term.dispose();
  t.pane.remove();
  t.tab.remove();
  terms.delete(id);
  if (active === id) select(terms.size ? [...terms.keys()].pop()! : 'files');
}

// ------------------------------------------------------------ init

export function init(): void {
  setupResize();
  $('#filesTab').onclick = () => select('files');
  $('#patternsTab').onclick = () => select('patterns');
  $('#aiTab').onclick = () => select('ai');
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
    if (isOpen() && typeof active === 'number') { toggle(false); return; }
    if (terms.size) { toggle(true); select([...terms.keys()].pop()!); } else void openTerminal();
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
  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.shiftKey && (e.key === 'F' || e.key === 'f')) { e.preventDefault(); toggleTab('patterns'); }
    if ((e.ctrlKey || e.metaKey) && e.key === '`') { e.preventDefault(); $('#btnTerminal').click(); }
    if ((e.ctrlKey || e.metaKey) && e.shiftKey && (e.key === 'E' || e.key === 'e')) { e.preventDefault(); $('#btnFiles').click(); }
  });
  window.addEventListener('resize', () => applyHeight());
}

/** Called when a new index (repository) is loaded. */
export function onIndexChanged(): void {
  rootLoadedFor = null;
  if (isOpen() && active === 'files') void ensureExplorer();
}
