/*
 * Code Atlas renderer — the display language.
 *
 * Strings are keyed by their English text (gettext style): `t('Show Design View')`. A catalog
 * (src/renderer/i18n/<code>.json, built to i18n/<code>.js) maps each English string to its translation;
 * a value may be an object of plural forms ({ one, other, few, many, … }, by Intl.PluralRules).
 * Missing strings fall back to English, so nothing ever shows a key.
 *
 * Besides explicit `t()` calls, a DOM translator (`watch`) translates text nodes and the `title`,
 * `placeholder`, `aria-label` and `data-tip` attributes whose whole text is a catalog string, or matches a
 * catalog template such as "{n} rules checked". Code, paths, the editor, the terminal, the graph and
 * chat messages are never touched (see SKIP). The English originals are kept, so switching back restores them.
 */

/** The supported languages: code, native name, English name, writing direction. */
export const LANGUAGES: { code: string; native: string; english: string; dir: 'ltr' | 'rtl' }[] = [
  { code: 'en', native: 'English', english: 'English', dir: 'ltr' },
  { code: 'zh-CN', native: '简体中文', english: 'Chinese (Simplified)', dir: 'ltr' },
  { code: 'es', native: 'Español', english: 'Spanish', dir: 'ltr' },
  { code: 'hi', native: 'हिन्दी', english: 'Hindi', dir: 'ltr' },
  { code: 'ar', native: 'العربية', english: 'Arabic', dir: 'rtl' },
  { code: 'fr', native: 'Français', english: 'French', dir: 'ltr' },
  { code: 'pt-BR', native: 'Português (Brasil)', english: 'Portuguese (Brazil)', dir: 'ltr' },
  { code: 'ru', native: 'Русский', english: 'Russian', dir: 'ltr' },
  { code: 'ja', native: '日本語', english: 'Japanese', dir: 'ltr' },
  { code: 'de', native: 'Deutsch', english: 'German', dir: 'ltr' },
  { code: 'ko', native: '한국어', english: 'Korean', dir: 'ltr' },
  { code: 'id', native: 'Bahasa Indonesia', english: 'Indonesian', dir: 'ltr' },
  { code: 'tr', native: 'Türkçe', english: 'Turkish', dir: 'ltr' },
];

/** A catalog: English → translation (or plural forms). */
export type Catalog = Record<string, string | Record<string, string>>;

let code = 'en';
let cat: Catalog = {};
let plural = new Intl.PluralRules('en');
/** Templates of the catalog ("{n} files"), as regular expressions, grouped by their first literal word. */
let templates: { re: RegExp; names: string[]; key: string }[] = [];

/** The current language code. */
export const lang = (): string => code;
/** The current language's entry. */
export const info = () => LANGUAGES.find((l) => l.code === code) || LANGUAGES[0];

/** The supported language nearest to a BCP 47 tag ('pt-PT' → 'pt-BR', 'zh-TW' → 'zh-CN', 'xx' → 'en'). */
export function nearest(tag: string | undefined | null): string {
  const t = String(tag || '').trim();
  if (!t) return 'en';
  const exact = LANGUAGES.find((l) => l.code.toLowerCase() === t.toLowerCase());
  if (exact) return exact.code;
  const base = t.split(/[-_]/)[0].toLowerCase();
  const same = LANGUAGES.find((l) => l.code.split('-')[0].toLowerCase() === base);
  return same ? same.code : 'en';
}

/** Fill `{name}` placeholders. */
const fill = (s: string, vars?: Record<string, unknown>): string => (vars ? s.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m)) : s);

/** Translate an English string (with `{name}` placeholders; `vars.n` picks the plural form). */
export function t(en: string, vars?: Record<string, unknown>): string {
  const v = Object.prototype.hasOwnProperty.call(cat, en) ? cat[en] : undefined;
  if (v === undefined) return fill(en, vars);
  if (typeof v === 'string') return fill(v, vars);
  const n = vars && typeof vars.n === 'number' ? vars.n : 0;
  return fill(v[plural.select(n)] ?? v.other ?? en, vars);
}

/** Format a number for the current language. */
export const fmtNum = (n: number, o?: Intl.NumberFormatOptions): string => new Intl.NumberFormat(code, o).format(n);
/** Format a date for the current language. */
export const fmtDate = (d: Date | number, o: Intl.DateTimeFormatOptions = { dateStyle: 'medium' }): string => new Intl.DateTimeFormat(code, o).format(d);

/** Escape a string for a regular expression. */
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Use a catalog (for tests and after loading). */
export function setCatalog(c: string, catalog: Catalog): void {
  code = c;
  cat = catalog;
  try { plural = new Intl.PluralRules(c); } catch { plural = new Intl.PluralRules('en'); }
  templates = [];
  for (const key of Object.keys(catalog)) {
    if (!/\{\w+\}/.test(key) || key.startsWith('_')) continue;
    const names: string[] = [];
    const src = key.split(/(\{\w+\})/).map((p) => { const m = /^\{(\w+)\}$/.exec(p); if (m) { names.push(m[1]); return '(.+?)'; } return esc(p); }).join('');
    templates.push({ re: new RegExp('^' + src + '$'), names, key });
  }
}

/** Translate a whole UI string: an exact catalog entry, a template match ("{n} files"), or itself. */
export function translateText(s: string): string {
  if (code === 'en' || !s) return s;
  const trimmed = s.trim();
  if (!trimmed || trimmed.length > 400) return s;
  let out: string | undefined;
  if (Object.prototype.hasOwnProperty.call(cat, trimmed)) out = t(trimmed);
  else {
    for (const tp of templates) {
      const m = tp.re.exec(trimmed);
      if (!m) continue;
      const vars: Record<string, unknown> = {};
      tp.names.forEach((n, i) => { const raw = m[i + 1]; vars[n] = /^\d+$/.test(raw) ? Number(raw) : translateText(raw); });
      out = t(tp.key, vars);
      break;
    }
  }
  if (out === undefined) return s;
  const lead = s.slice(0, s.indexOf(trimmed)), tail = s.slice(s.indexOf(trimmed) + trimmed.length);
  return lead + out + tail;
}

/** Load a language's catalog (English needs none). Falls back to English when the catalog is missing. */
export async function load(c: string): Promise<void> {
  const want = nearest(c);
  if (want === 'en') { setCatalog('en', {}); return; }
  try {
    const url = `../i18n/${want}.js`;
    const mod = await import(url) as { default: Catalog };
    setCatalog(want, mod.default || {});
  } catch { setCatalog('en', {}); }
}

// ------------------------------------------------------------ the DOM translator

/** Elements whose text is code, data or user content: never translated. */
const SKIP = 'code, pre, kbd, samp, textarea, input, script, style, .mono, .path, .fname, .monaco-editor, .xterm, #cy, .term-pane, .ai-md, .ai-msg .ai-body, .ai-text, .src, .snippet, .find-file, .no-i18n, [translate="no"], [contenteditable]';
const ATTRS = ['title', 'placeholder', 'aria-label', 'data-tip'];
const origText = new WeakMap<Text, { o: string; applied: string }>();
let observer: MutationObserver | null = null;
let busy = false;

/** Is a node inside a part that must stay as it is? */
const skipped = (el: Element | null): boolean => !!el && !!el.closest(SKIP);

/** Translate one text node (from its English original). */
function doText(n: Text): void {
  const parent = n.parentElement;
  if (!parent || skipped(parent)) return;
  const rec = origText.get(n);
  const cur = n.nodeValue || '';
  // the code changed the text since the last pass: that is the new original
  const o = !rec || cur !== rec.applied ? cur : rec.o;
  const next = /[A-Za-z]/.test(o) ? translateText(o) : o;
  origText.set(n, { o, applied: next });
  if (cur !== next) n.nodeValue = next;
}
/** Translate the attributes of one element (originals kept in data-i18n-o-<attr>). */
function doAttrs(el: Element): void {
  if (skipped(el) && !(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)) return;
  for (const a of ATTRS) {
    if (!el.hasAttribute(a)) continue;
    const ko = 'data-i18n-o-' + a, ka = 'data-i18n-a-' + a;
    const cur = el.getAttribute(a) || '';
    const o = el.getAttribute(ka) === cur && el.hasAttribute(ko) ? el.getAttribute(ko)! : cur;
    const next = translateText(o);
    if (code === 'en') { el.removeAttribute(ko); el.removeAttribute(ka); } else { el.setAttribute(ko, o); el.setAttribute(ka, next); }
    if (cur !== next) el.setAttribute(a, next);
  }
}
/** Translate a subtree. */
export function translateTree(root: Node): void {
  if (root.nodeType === Node.TEXT_NODE) { doText(root as Text); return; }
  if (!(root instanceof Element) && !(root instanceof DocumentFragment) && !(root instanceof Document)) return;
  if (root instanceof Element) { if (skipped(root) && root.matches(SKIP)) return; doAttrs(root); }
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
    acceptNode: (n) => (n instanceof Element && n.matches(SKIP) && !(n instanceof HTMLInputElement) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
  });
  for (let n = walker.nextNode(); n; n = walker.nextNode()) { if (n.nodeType === Node.TEXT_NODE) doText(n as Text); else doAttrs(n as Element); }
}

/** Translate the document now and keep translating what the app adds or changes. */
export function watch(root: HTMLElement = document.body): void {
  /** Translate the whole root. */
  const run = () => { busy = true; try { translateTree(root); } finally { busy = false; } };
  run();
  if (observer) return;
  observer = new MutationObserver((muts) => {
    if (busy || code === 'en') return;
    busy = true;
    try {
      for (const m of muts) {
        if (m.type === 'characterData') doText(m.target as Text);
        else if (m.type === 'attributes') { if (m.target instanceof Element) doAttrs(m.target); }
        else m.addedNodes.forEach((n) => translateTree(n));
      }
    } finally { busy = false; }
  });
  observer.observe(root, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ATTRS });
}

/** Switch the language: load its catalog, set `lang` / `dir` on the document and re-translate everything. */
export async function apply(c: string): Promise<void> {
  await load(c);
  const l = info();
  document.documentElement.lang = l.code;
  document.documentElement.dir = l.dir;
  busy = true;
  try { translateTree(document.body); } finally { busy = false; }
  if (!observer) watch();
}
