/*
 * Code Atlas renderer — commands, keybindings and the command palette.
 *
 *   register()      every feature is a command { id, title, category, keys, run }
 *   keybindings     defaults per command; user overrides in settings.keybindings
 *                   ('' unbinds). "Mod" is Cmd on macOS, Ctrl elsewhere.
 *   palette         Ctrl/Cmd+Shift+P: fuzzy search over all commands and settings
 *   shortcuts       Keyboard Shortcuts editor (Ctrl/Cmd+Alt+K): search, rebind, reset
 *
 * The renderer is the single key dispatcher (menu accelerators are display only).
 */
import { t } from './i18n.js';
import { $, h, toast } from './util.js';
import { state } from './context.js';

/** A command of the palette. */
export interface Command {
  id: string;
  title: string;
  category: string;
  /** default keybinding, e.g. 'Mod+Shift+P', 'Mod+`', '/' */
  keys?: string;
  /** extra search words */
  keywords?: string;
  when?: () => boolean;
  run: () => unknown;
}

const commands = new Map<string, Command>();
/** Several bindings are separated by ', ' (comma + space), so 'Mod+,' stays one combo. */
const KEY_SEP = /,\s+/;
export const isMac = navigator.platform.toUpperCase().includes('MAC');

/** Register commands. */
export function register(list: Command[]): void { for (const c of list) commands.set(c.id, c); }
/** All registered commands. */
export function all(): Command[] { return [...commands.values()]; }
/** Run a command by id. */
export function run(id: string): void {
  const c = commands.get(id);
  if (!c) return;
  if (c.when && !c.when()) { toast(`${c.title}: not available right now`); return; }
  try { const r = c.run(); if (r && typeof (r as Promise<unknown>).catch === 'function') (r as Promise<unknown>).catch((e: Error) => toast(e.message, 'error')); } catch (e) { toast((e as Error).message, 'error'); }
}

// ------------------------------------------------------------ keybindings

const overrides = (): Record<string, string> => (state.settings.keybindings || {}) as Record<string, string>;
/** The key combos of a command (user override or default). */
export function keysOf(c: Command): string { const o = overrides(); return Object.prototype.hasOwnProperty.call(o, c.id) ? o[c.id] : c.keys || ''; }

const CODE_KEYS: Record<string, string> = { Backquote: '`', Comma: ',', Period: '.', Slash: '/', Backslash: '\\', BracketLeft: '[', BracketRight: ']', Semicolon: ';', Quote: "'", Minus: '-', Equal: '=', Space: 'Space' };

/** Canonical combo for a keyboard event, e.g. 'Mod+Shift+P'. */
export function comboOf(e: KeyboardEvent): string | null {
  let key: string;
  if (/^Key[A-Z]$/.test(e.code)) key = e.code.slice(3);
  else if (/^Digit\d$/.test(e.code)) key = e.code.slice(5);
  else if (CODE_KEYS[e.code]) key = CODE_KEYS[e.code];
  else if (['Shift', 'Control', 'Alt', 'Meta'].includes(e.key)) return null;
  else key = e.key.length === 1 ? e.key.toUpperCase() : e.key;
  const mod = isMac ? e.metaKey : e.ctrlKey;
  const parts = [mod ? 'Mod' : '', isMac && e.ctrlKey ? 'Ctrl' : '', e.altKey ? 'Alt' : '', e.shiftKey ? 'Shift' : '', key].filter(Boolean);
  return parts.join('+');
}

/** Pretty form for display: ⌘⇧P on macOS, Ctrl+Shift+P elsewhere. */
export function pretty(combo: string): string {
  if (!combo) return '';
  if (!isMac) return combo.replace(/\bMod\b/g, 'Ctrl').replace(/Arrow(Right|Left|Up|Down)/g, (_m, d: string) => ({ Right: '→', Left: '←', Up: '↑', Down: '↓' } as Record<string, string>)[d]);
  return combo.split('+').map((p) => ({ Mod: '⌘', Ctrl: '⌃', Alt: '⌥', Shift: '⇧', ArrowRight: '→', ArrowLeft: '←', ArrowUp: '↑', ArrowDown: '↓' } as Record<string, string>)[p] || p).join('');
}

/** Is the element a text input? */
const editable = (el: Element | null) => !!el && (/INPUT|TEXTAREA|SELECT/.test(el.tagName) || (el as HTMLElement).isContentEditable || !!el.closest('.xterm'));

/** Handle a key press: run the command bound to it. */
function onKey(e: KeyboardEvent): void {
  if (capturing) return;
  const combo = comboOf(e);
  if (!combo) return;
  const hasMod = /\b(Mod|Ctrl|Alt)\b/.test(combo);
  // Plain keys (e.g. '/') never fire while typing, in dialogs or in the terminal.
  if (!hasMod && (editable(document.activeElement) || document.querySelector('dialog[open]'))) return;
  if (document.querySelector('dialog[open]') && combo !== 'Escape') return;
  for (const c of commands.values()) {
    const k = keysOf(c);
    if (!k || k.split(KEY_SEP).indexOf(combo) < 0) continue;
    e.preventDefault();
    e.stopPropagation();
    run(c.id);
    return;
  }
}

// ------------------------------------------------------------ palette

function score(q: string, text: string): number {
  if (!q) return 1;
  const t = text.toLowerCase();
  let s = 0, i = 0, run = 0;
  for (const ch of q.toLowerCase()) {
    const j = t.indexOf(ch, i);
    if (j < 0) return 0;
    run = j === i ? run + 1 : 0;
    s += 1 + run * 2 + (j === 0 || /[\s:/>-]/.test(t[j - 1]) ? 3 : 0);
    i = j + 1;
  }
  return s;
}

const recent: string[] = [];

/** Open the command palette (titles in the display language, searchable in it and in English). */
export function openPalette(prefill = ''): void {
  closePalette();
  const input = h('input', { type: 'text', placeholder: 'Type a command or setting…  (↑↓ to choose, Enter to run, Esc to close)', spellcheck: 'false', 'aria-label': 'Command palette' }) as HTMLInputElement;
  const list = h('div.pal-list');
  const box = h('div.palette#palette', input, list);
  const back = h('div.pal-back#paletteBack', { onclick: (e: Event) => { if (e.target === back) closePalette(); } }, box);
  document.body.appendChild(back);
  let items: Command[] = [];
  let sel = 0;
  /** List the matching commands (by translated and English title). */
  const render = () => {
    const q = input.value.trim().replace(/^>\s*/, '');
    items = all().filter((c) => !c.when || c.when())
      .map((c) => ({ c, s: score(q, `${t(c.category)}: ${t(c.title)} ${c.category}: ${c.title} ${c.keywords || ''}`) + (q ? 0 : recent.includes(c.id) ? 50 - recent.indexOf(c.id) : 0) }))
      .filter((x) => x.s > 0).sort((a, b) => b.s - a.s || a.c.category.localeCompare(b.c.category) || a.c.title.localeCompare(b.c.title))
      .slice(0, 60).map((x) => x.c);
    sel = Math.min(sel, Math.max(0, items.length - 1));
    list.textContent = '';
    items.forEach((c, i) => {
      const k = keysOf(c);
      list.appendChild(h('div.pal-item' + (i === sel ? '.on' : ''), { onmousemove: () => { if (sel !== i) { sel = i; render(); } }, onclick: () => choose(i) },
        h('span.pal-cat', t(c.category) + ': '), h('span.pal-title', t(c.title)), recent.includes(c.id) && !input.value ? h('span.pal-recent', 'recently used') : null,
        k ? h('kbd.pal-keys', pretty(k.split(KEY_SEP)[0])) : null));
    });
    if (!items.length) list.appendChild(h('div.pal-empty', 'No matching commands'));
    const on = list.querySelector('.on');
    if (on) (on as HTMLElement).scrollIntoView({ block: 'nearest' });
  };
  const choose = (i: number) => {
    const c = items[i];
    if (!c) return;
    closePalette();
    recent.splice(recent.indexOf(c.id) >>> 0, recent.includes(c.id) ? 1 : 0);
    recent.unshift(c.id);
    recent.length = Math.min(recent.length, 8);
    run(c.id);
  };
  input.addEventListener('input', () => { sel = 0; render(); });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { sel = Math.min(items.length - 1, sel + 1); render(); e.preventDefault(); }
    else if (e.key === 'ArrowUp') { sel = Math.max(0, sel - 1); render(); e.preventDefault(); }
    else if (e.key === 'Enter') { choose(sel); e.preventDefault(); }
    else if (e.key === 'Escape') { closePalette(); e.preventDefault(); }
  });
  input.value = prefill;
  render();
  input.focus();
}

/** A quick pick in the palette's style: choose one value (null when closed with Esc or a click outside). */
export function pick(title: string, options: { value: string; label: string; on?: boolean }[]): Promise<string | null> {
  closePalette();
  return new Promise((resolve) => {
    let sel = Math.max(0, options.findIndex((o) => o.on));
    const list = h('div.pal-list', { role: 'listbox', 'aria-label': title });
    /** Close and answer. */
    const done = (v: string | null) => { closePalette(); resolve(v); };
    const input = h('input', { type: 'text', placeholder: title, spellcheck: 'false', 'aria-label': title }) as HTMLInputElement;
    let shown = options;
    /** List the matching options. */
    const render = () => {
      const q = input.value.trim();
      shown = options.filter((o) => !q || score(q, `${o.label} ${o.value}`) > 0);
      sel = Math.min(sel, Math.max(0, shown.length - 1));
      list.textContent = '';
      shown.forEach((o, i) => list.appendChild(h('div.pal-item' + (i === sel ? '.on' : ''), { role: 'option', 'aria-selected': String(o.on || false), 'data-value': o.value, onclick: () => done(o.value) },
        h('span.pal-title', o.label), o.on ? h('span.pal-recent', '✓') : null)));
    };
    const box = h('div.palette#palette', input, list);
    const back = h('div.pal-back#paletteBack', { onclick: (e: Event) => { if (e.target === back) done(null); } }, box);
    document.body.appendChild(back);
    input.addEventListener('input', () => { sel = 0; render(); });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown') { sel = Math.min(shown.length - 1, sel + 1); render(); e.preventDefault(); }
      else if (e.key === 'ArrowUp') { sel = Math.max(0, sel - 1); render(); e.preventDefault(); }
      else if (e.key === 'Enter') { if (shown[sel]) done(shown[sel].value); e.preventDefault(); }
      else if (e.key === 'Escape') { done(null); e.preventDefault(); }
    });
    render();
    input.focus();
  });
}

/** Close the command palette. */
export function closePalette(): void { const b = document.getElementById('paletteBack'); if (b) b.remove(); }

// ------------------------------------------------------------ shortcuts editor

let capturing = false;

/** Open the shortcuts editor. */
export function openShortcuts(save: (k: Record<string, string>) => Promise<void>): void {
  const dlg = $('#shortcutsDialog') as HTMLDialogElement;
  const filter = $('#shortcutsFilter') as HTMLInputElement;
  const table = $('#shortcutsTable');
  /** List the commands with their keys. */
  const render = () => {
    const q = filter.value.trim();
    table.textContent = '';
    const rows = all().map((c) => ({ c, k: keysOf(c), s: score(q, `${c.category} ${c.title} ${keysOf(c)} ${pretty(keysOf(c))}`) })).filter((r) => r.s > 0)
      .sort((a, b) => a.c.category.localeCompare(b.c.category) || a.c.title.localeCompare(b.c.title));
    const dup = new Map<string, number>();
    for (const r of rows) for (const k of r.k.split(KEY_SEP).filter(Boolean)) dup.set(k, (dup.get(k) || 0) + 1);
    for (const { c, k } of rows) {
      const custom = Object.prototype.hasOwnProperty.call(overrides(), c.id);
      const clash = k.split(KEY_SEP).some((x) => x && (dup.get(x) || 0) > 1);
      const keyCell = h('td.keys', k ? h('kbd', pretty(k)) : h('span.muted', '—'), clash ? h('span.warn-inline', ' conflict') : null);
      table.appendChild(h('tr' + (custom ? '.custom' : ''),
        h('td', h('span.muted', c.category + ': '), c.title), keyCell,
        h('td.acts',
          h('button.tiny', { title: 'Press the new key combination', onclick: () => capture(c, keyCell) }, 'Change'),
          h('button.tiny', { title: 'Remove the keybinding', onclick: () => { void set(c.id, ''); } }, 'Remove'),
          custom ? h('button.tiny', { title: `Back to the default (${pretty(c.keys || '') || 'none'})`, onclick: () => { void set(c.id, null); } }, 'Reset') : null)));
    }
  };
  const set = async (id: string, value: string | null) => {
    const next = { ...overrides() };
    if (value === null) delete next[id]; else next[id] = value;
    await save(next);
    render();
  };
  const capture = (c: Command, cell: HTMLElement) => {
    capturing = true;
    cell.textContent = 'Press keys… (Esc cancels)';
    const onDown = (e: KeyboardEvent) => {
      const combo = comboOf(e);
      if (!combo) return;
      e.preventDefault();
      e.stopPropagation();
      window.removeEventListener('keydown', onDown, true);
      capturing = false;
      if (combo === 'Escape') { render(); return; }
      void set(c.id, combo);
    };
    window.addEventListener('keydown', onDown, true);
  };
  filter.oninput = render;
  ($('#shortcutsResetAll') as HTMLButtonElement).onclick = () => { void save({}).then(render); };
  filter.value = '';
  render();
  dlg.showModal();
  filter.focus();
}

/** Wire up key handling. */
export function init(): void {
  window.addEventListener('keydown', onKey, true);
}
