/*
 * Code Atlas renderer — appearance: theme (light, dark, system), accent colour, density, colour scheme
 * for the graph and proposal colours, and the display language. Applied live; stored in settings.appearance.
 *
 *   html[data-theme]    light | dark (System follows prefers-color-scheme)
 *   html[data-accent]   a preset id, or "custom" with the variables set inline
 *   html[data-density]  comfortable | compact
 *   html[lang][dir]     the display language (see i18n.ts)
 */
import { h, toast, errText } from './util.js';
import { icon } from './icons.js';
import * as palette from './palette.js';
import * as i18n from './i18n.js';
import { t } from './i18n.js';
import { ACCENTS, DEFAULT_APPEARANCE, customAccentVars, isHex, normalizeAppearance, schemeVars, type Appearance, type ColorScheme } from '../../shared/theme.js';

let current: Appearance = { ...DEFAULT_APPEARANCE };
let schemes: ColorScheme[] = [];
let inlineVars: string[] = [];
let onChange: (() => void) | null = null;
const media = typeof window.matchMedia === 'function' ? window.matchMedia('(prefers-color-scheme: dark)') : null;

/** The current appearance. */
export const get = (): Appearance => ({ ...current });
/** The imported colour schemes (as last loaded). */
export const schemeList = (): ColorScheme[] => schemes;
/** Is the dark theme showing? */
export const isDark = (): boolean => resolveTheme(current.theme) === 'dark';
/** Light or dark for a theme setting. */
const resolveTheme = (theme: Appearance['theme']): 'light' | 'dark' => (theme === 'system' ? (media && media.matches ? 'dark' : 'light') : theme);

/** Set what runs after the appearance changed (restyle the graph, the editor, the views). */
export function setOnChange(fn: () => void): void { onChange = fn; }

/** Apply an appearance to the document (no saving). Returns when the language is loaded. */
export async function apply(a: Appearance): Promise<void> {
  const prevLang = current.language;
  current = normalizeAppearance(a);
  const root = document.documentElement;
  const dark = resolveTheme(current.theme) === 'dark';
  root.dataset.theme = dark ? 'dark' : 'light';
  root.dataset.themeSetting = current.theme;
  root.dataset.density = current.density;
  for (const v of inlineVars) root.style.removeProperty(v);
  inlineVars = [];
  const preset = ACCENTS.find((x) => x.id === current.accent);
  const vars: Record<string, string> = {};
  if (preset) root.dataset.accent = preset.id;
  else { root.dataset.accent = 'custom'; Object.assign(vars, customAccentVars(isHex(current.accent) ? current.accent : '#18181b', dark)); }
  const scheme = schemes.find((s) => s.name === current.scheme) || null;
  Object.assign(vars, schemeVars(scheme, dark));
  for (const [k, v] of Object.entries(vars)) { root.style.setProperty(k, v); inlineVars.push(k); }
  palette.setScheme(scheme && scheme.base !== (dark ? 'light' : 'dark') ? scheme.kinds : {}, scheme && scheme.base !== (dark ? 'light' : 'dark') ? scheme.relations : {});
  if (current.language !== prevLang || i18n.lang() !== i18n.nearest(langTag(current.language))) await i18n.apply(langTag(current.language));
  if (onChange) onChange();
}

/** The language tag for a setting ('system' → the system's). */
export const langTag = (l: string): string => (l === 'system' ? (navigator.languages && navigator.languages[0]) || navigator.language || 'en' : l);

/** Load the imported schemes, then apply an appearance (start-up). Follows the system theme while it is set to System. */
export async function init(a: Appearance | undefined, legacyTheme?: string): Promise<void> {
  try { schemes = await window.atlas.themeList(); } catch { schemes = []; }
  if (media) media.addEventListener('change', () => { if (current.theme === 'system') void apply(current); });
  await apply(normalizeAppearance(a, a ? undefined : legacyTheme));
}

/** Change part of the appearance: apply it and save it. */
export async function update(patch: Partial<Appearance>): Promise<Appearance> {
  await apply({ ...current, ...patch });
  try { await window.atlas.setSettings({ appearance: current, ...(patch.theme && patch.theme !== 'system' ? { theme: patch.theme } : {}) }); } catch { /* not saved */ }
  return get();
}

/** Import a colour scheme (from a file the user picks, or from text) and use it. */
export async function importScheme(text?: string): Promise<ColorScheme | null> {
  const r = await window.atlas.themeImport(text);
  if (!r) return null;
  if (!r.ok) { toast(t('Not imported: {error}', { error: r.error }), 'error', 6000); return null; }
  schemes = await window.atlas.themeList();
  await update({ scheme: r.scheme.name, ...(r.scheme.accent ? { accent: r.scheme.accent } : {}) });
  toast(t('Colour scheme “{name}” imported', { name: r.scheme.name }));
  return r.scheme;
}

/** The colours in use, as a scheme file (to export and edit). */
export function currentScheme(): ColorScheme {
  const cs = getComputedStyle(document.documentElement);
  /** A CSS variable of the document. */
  const v = (n: string) => cs.getPropertyValue(n).trim();
  const d = palette.defaults();
  const active = schemes.find((s) => s.name === current.scheme);
  /** The colour if it is a hex colour. */
  const hex = (x: string) => (isHex(x) ? x.toLowerCase() : undefined);
  /** Keep only the defined colours. */
  const pick = <T extends Record<string, string | undefined>>(o: T) => Object.fromEntries(Object.entries(o).filter(([, x]) => !!x)) as Record<string, string>;
  return {
    version: 1, name: active ? active.name : 'My colours', base: 'any', accent: hex(v('--accent')),
    kinds: { ...d.kinds, ...(active?.kinds || {}) }, relations: { ...d.relations, ...(active?.relations || {}) },
    proposal: pick({ added: hex(v('--added')), removed: hex(v('--removed')), modified: hex(v('--modified')), addedBg: hex(v('--added-bg')), removedBg: hex(v('--removed-bg')), modifiedBg: hex(v('--modified-bg')) }),
    severity: pick({ error: hex(v('--sev-error')), warning: hex(v('--sev-warning')), info: hex(v('--sev-info')), hint: hex(v('--sev-hint')), docs: hex(v('--sev-docs')) }),
    impact: pick({ seed: hex(v('--impact-seed')), 1: hex(v('--impact-1')), 2: hex(v('--impact-2')), 3: hex(v('--impact-3')) }),
  };
}

/** Cycle Light → Dark → System. */
export function nextTheme(): Appearance['theme'] { return current.theme === 'light' ? 'dark' : current.theme === 'dark' ? 'system' : 'light'; }

// ------------------------------------------------------------ the Settings ▸ Appearance pane

/** Render the Appearance pane into a container (changes apply and save at once). */
export function renderPane(box: HTMLElement): void {
  /** Draw the pane again (after a change). */
  const draw = () => renderPane(box);
  box.textContent = '';
  /** A section with a title and a line of explanation. */
  const sec = (title: string, desc: string, ...body: (Node | string)[]) => h('section.ap-sec', h('div.ap-h', title), desc ? h('div.ap-d', desc) : null, ...body);

  // language
  const langSel = h('select.ap-lang', { id: 'apLanguage', 'aria-label': t('Display language') }) as HTMLSelectElement;
  const sysName = i18n.LANGUAGES.find((l) => l.code === i18n.nearest(langTag('system')))?.native || 'English';
  langSel.append(h('option', { value: 'system' }, `${t('System')} (${sysName})`));
  for (const l of i18n.LANGUAGES) langSel.append(h('option', { value: l.code, 'data-desc': l.english }, l.native));
  langSel.value = current.language;
  langSel.onchange = () => { void update({ language: langSel.value }).then(draw); };

  // theme
  const themes = h('div.ap-themes', { role: 'radiogroup', 'aria-label': t('Theme') },
    ...(['light', 'dark', 'system'] as const).map((id) => {
      const b = h('button.ap-theme', { type: 'button', role: 'radio', 'aria-checked': String(current.theme === id), 'data-theme-opt': id, class: current.theme === id ? 'ap-theme on' : 'ap-theme' },
        h(`div.ap-prev.${id}`, h('i')), h('span', id === 'light' ? t('Light') : id === 'dark' ? t('Dark') : t('System')));
      b.onclick = () => { void update({ theme: id }).then(draw); };
      return b;
    }));

  // accent
  const dark = isDark();
  const sw = h('div.ap-swatches', { role: 'radiogroup', 'aria-label': t('Accent colour') });
  for (const a of ACCENTS) {
    const on = current.accent === a.id;
    const b = h('button.ap-sw', { type: 'button', role: 'radio', 'aria-checked': String(on), title: t(a.name), 'data-accent-opt': a.id, class: on ? 'ap-sw on' : 'ap-sw', style: { background: dark ? a.dark : a.light } });
    if (on) { const ic = icon('check'); (ic as unknown as HTMLElement).style.color = dark && a.id === 'graphite' ? '#18181b' : '#fff'; b.append(ic); }
    b.onclick = () => { void update({ accent: a.id }).then(draw); };
    sw.append(b);
  }
  const custom = isHex(current.accent) ? current.accent : '';
  const picker = h('input', { type: 'color', id: 'apAccentColor', value: custom || '#2563eb', title: t('Custom colour'), 'aria-label': t('Custom colour') }) as HTMLInputElement;
  const hexIn = h('input', { type: 'text', id: 'apAccentHex', value: custom, placeholder: '#2563eb', spellcheck: 'false', 'aria-label': t('Custom colour (hex)') }) as HTMLInputElement;
  picker.oninput = () => { hexIn.value = picker.value; void apply({ ...current, accent: picker.value }); };
  picker.onchange = () => { void update({ accent: picker.value }).then(draw); };
  hexIn.onchange = () => {
    const v = hexIn.value.trim().toLowerCase();
    if (!isHex(v)) { hexIn.setAttribute('aria-invalid', 'true'); return; }
    hexIn.removeAttribute('aria-invalid');
    void update({ accent: v }).then(draw);
  };
  sw.append(h('span.ap-custom', { class: custom ? 'ap-custom on' : 'ap-custom' }, picker, hexIn));
  const preview = h('div.ap-preview', h('button.primary', { type: 'button', tabindex: -1 }, t('Primary')), h('button', { type: 'button', tabindex: -1 }, t('Secondary')),
    h('span.chip-on', t('Selected')), h('a', { href: '#', onclick: (e: Event) => e.preventDefault() }, t('Link')), h('span.focus-demo', t('Focus')));

  // density
  const dens = h('div.seg', { role: 'radiogroup', 'aria-label': t('Density') }, ...(['comfortable', 'compact'] as const).map((id) => {
    const b = h('button', { type: 'button', role: 'radio', 'aria-checked': String(current.density === id), 'data-density-opt': id, class: current.density === id ? 'on' : '' }, id === 'compact' ? t('Compact') : t('Comfortable'));
    b.onclick = () => { void update({ density: id }).then(draw); };
    return b;
  }));

  // colour scheme
  const schemeSel = h('select', { id: 'apScheme', 'aria-label': t('Colour scheme') }) as HTMLSelectElement;
  schemeSel.append(h('option', { value: '', 'data-desc': t('Calm, distinct colours for kinds and relations') }, t('Default (neutral)')));
  for (const s of schemes) schemeSel.append(h('option', { value: s.name, 'data-desc': s.base === 'any' ? t('Light and dark') : s.base === 'dark' ? t('Dark theme only') : t('Light theme only') }, s.name));
  schemeSel.value = current.scheme;
  schemeSel.onchange = () => { void update({ scheme: schemeSel.value }).then(draw); };
  /** A button with an id. */
  const btn = (label: string, id: string, fn: () => void, disabled = false) => { const b = h('button', { type: 'button', id, disabled }, label); b.onclick = fn; return b; };
  const del = btn(t('Delete'), 'apSchemeDelete', async () => {
    const name = current.scheme;
    if (!name || !window.confirm(t('Delete the colour scheme “{name}”?', { name }))) return;
    try { await window.atlas.themeDelete(name); schemes = await window.atlas.themeList(); await update({ scheme: '' }); draw(); } catch (e) { toast(errText(e), 'error'); }
  }, !current.scheme);
  del.classList.add('danger');
  const dots = h('div.ap-dots');
  const d = palette.defaults();
  for (const k of ['class', 'interface', 'function', 'method', 'field', 'constant', 'file', 'dir']) dots.append(h('span.ap-dot', h('i', { style: { background: palette.kindColor(k) } }), k));
  for (const r of ['calls', 'extends', 'imports']) dots.append(h('span.ap-dot', h('i', { style: { background: palette.relColor(r) } }), r));
  for (const [v, l] of [['--added', t('added')], ['--removed', t('removed')], ['--modified', t('modified')]]) dots.append(h('span.ap-dot', h('i', { style: { background: `var(${v})` } }), l));
  void d;

  box.append(h('div.ap-grid',
    sec(t('Language'), t('The language of menus, views and settings. The assistant replies in it too; code and repository docs keep their own language.'), langSel),
    sec(t('Theme'), t('System follows your operating system’s light or dark setting.'), themes),
    sec(t('Accent colour'), t('Used only for primary buttons, selection, focus and links.'), sw, preview),
    sec(t('Density'), t('Compact fits more rows on screen.'), dens),
    sec(t('Graph and proposal colours'), t('Import a colour scheme file (codeatlas-theme.json) for node kinds, relations and the added / removed / modified colours. Export the current colours as a starting point.'),
      h('div.ap-scheme', schemeSel,
        btn(t('Import scheme…'), 'apSchemeImport', () => { void importScheme().then((s) => { if (s) draw(); }); }),
        btn(t('Export current…'), 'apSchemeExport', () => { const s = currentScheme(); void window.atlas.saveJSON(`${s.name.replace(/\W+/g, '-').toLowerCase() || 'colours'}.codeatlas-theme.json`, s).then((p) => { if (p) toast(t('Saved {path}', { path: p })); }); }),
        del),
      dots),
  ));
  // enhance the new selects like the rest of the settings
  void import('./select.js').then((m) => m.enhanceAll(box));
}
