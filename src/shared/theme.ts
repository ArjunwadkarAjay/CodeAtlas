/*
 * Appearance: accent presets, colour helpers (contrast, ink), and colour schemes for the graph and proposal colours.
 *
 * A colour scheme is a small JSON file (`codeatlas-theme.json`, version 1) a user imports in Settings ▸ Appearance:
 *
 *   { "version": 1, "name": "Ocean", "base": "any",
 *     "accent": "#0f766e",
 *     "kinds": { "class": "#2563eb", "function": "#059669" },
 *     "relations": { "calls": "#2563eb" },
 *     "proposal": { "added": "#16a34a", "removed": "#dc2626", "modified": "#d97706" },
 *     "severity": { "error": "#dc2626" },
 *     "impact": { "seed": "#2563eb", "1": "#dc2626" },
 *     "tokens": { "--panel": "#fafafa" } }
 *
 * Only hex colours and known keys are accepted; the file is at most 64 KB. Shared by the main process (validation on
 * import) and the renderer (applying it).
 */

/** The accent presets: id, name, and the accent in light and dark themes. */
export const ACCENTS: { id: string; name: string; light: string; dark: string }[] = [
  { id: 'graphite', name: 'Graphite', light: '#18181b', dark: '#f4f4f5' },
  { id: 'blue', name: 'Blue', light: '#2563eb', dark: '#60a5fa' },
  { id: 'teal', name: 'Teal', light: '#0f766e', dark: '#2dd4bf' },
  { id: 'green', name: 'Green', light: '#15803d', dark: '#4ade80' },
  { id: 'orange', name: 'Orange', light: '#c2410c', dark: '#fb923c' },
  { id: 'rose', name: 'Rose', light: '#be123c', dark: '#fb7185' },
  { id: 'indigo', name: 'Indigo', light: '#4f46e5', dark: '#818cf8' },
];
/** The default accent. */
export const DEFAULT_ACCENT = 'graphite';

/** The appearance settings. */
export interface Appearance {
  /** Light, dark, or follow the system. */
  theme: 'light' | 'dark' | 'system';
  /** An accent preset id or a custom `#rrggbb`. */
  accent: string;
  /** Row heights and paddings. */
  density: 'comfortable' | 'compact';
  /** The imported colour scheme in use ('' = the built-in colours). */
  scheme: string;
  /** The display language: 'system' or a language code (see i18n). */
  language: string;
}
/** The default appearance. */
export const DEFAULT_APPEARANCE: Appearance = { theme: 'system', accent: DEFAULT_ACCENT, density: 'comfortable', scheme: '', language: 'system' };

/** Coerce stored appearance settings to a valid value (unknown fields dropped, bad values reset). */
export function normalizeAppearance(a: unknown, legacyTheme?: string): Appearance {
  const o = (a && typeof a === 'object' ? a : {}) as Record<string, unknown>;
  const theme = o.theme === 'light' || o.theme === 'dark' || o.theme === 'system' ? o.theme : legacyTheme === 'dark' || legacyTheme === 'light' ? legacyTheme : DEFAULT_APPEARANCE.theme;
  const accent = typeof o.accent === 'string' && (ACCENTS.some((x) => x.id === o.accent) || isHex(o.accent)) ? o.accent.toLowerCase() : DEFAULT_ACCENT;
  const density = o.density === 'compact' ? 'compact' : 'comfortable';
  const scheme = typeof o.scheme === 'string' && /^[\w .-]{0,64}$/.test(o.scheme) ? o.scheme : '';
  const language = typeof o.language === 'string' && /^(system|[a-z]{2}(-[A-Z]{2})?)$/.test(o.language) ? o.language : 'system';
  return { theme, accent, density, scheme, language };
}

/** Is it a `#rgb` or `#rrggbb` colour? */
export const isHex = (s: unknown): s is string => typeof s === 'string' && /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(s);

/** A hex colour as [r, g, b] (0–255). */
export function rgb(hex: string): [number, number, number] {
  let h = hex.replace('#', '');
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  const n = parseInt(h, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
/** [r, g, b] as `#rrggbb`. */
export const toHex = (c: [number, number, number]): string => '#' + c.map((x) => Math.max(0, Math.min(255, Math.round(x))).toString(16).padStart(2, '0')).join('');

/** The WCAG relative luminance of a colour. */
export function luminance(hex: string): number {
  const [r, g, b] = rgb(hex).map((v) => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
/** The WCAG contrast ratio of two colours (1–21). */
export function contrast(a: string, b: string): number {
  const x = luminance(a), y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}
/** The text colour (white or near-black) that reads best on a colour. */
export const inkFor = (bg: string): string => (contrast(bg, '#ffffff') >= contrast(bg, '#0b0b0c') ? '#ffffff' : '#0b0b0c');
/** Mix two colours (t = share of b). */
export function mix(a: string, b: string, t: number): string {
  const x = rgb(a), y = rgb(b);
  return toHex([0, 1, 2].map((i) => x[i] + (y[i] - x[i]) * t) as [number, number, number]);
}

/** The accent colour of a preset or custom value for a theme. */
export function accentColor(accent: string, dark: boolean): string {
  const p = ACCENTS.find((x) => x.id === accent);
  if (p) return dark ? p.dark : p.light;
  return isHex(accent) ? accent : (dark ? ACCENTS[0].dark : ACCENTS[0].light);
}

/** The CSS variables for a custom accent (presets are set by `[data-accent]` blocks in the stylesheet). */
export function customAccentVars(hex: string, dark: boolean): Record<string, string> {
  const panel = dark ? '#18181b' : '#fafafa';
  // keep the accent readable as text on the panels: darken (light) or lighten (dark) until it is 3:1
  let a = hex.toLowerCase();
  for (let i = 0; i < 10 && contrast(a, panel) < 3; i++) a = mix(a, dark ? '#ffffff' : '#000000', 0.12);
  return {
    '--accent': a,
    '--accent-ink': inkFor(a),
    '--accent-hover': mix(a, dark ? '#000000' : '#ffffff', 0.14),
    '--accent-soft': `color-mix(in srgb, ${a} ${dark ? 18 : 11}%, transparent)`,
    '--focus': a,
    '--link': a,
  };
}

/** The keys a scheme may set. */
export const SCHEME_KEYS = {
  proposal: ['added', 'removed', 'modified', 'addedBg', 'removedBg', 'modifiedBg'],
  severity: ['error', 'warning', 'info', 'hint', 'docs'],
  impact: ['seed', '1', '2', '3'],
  tokens: ['--bg', '--panel', '--panel-2', '--canvas', '--text', '--muted', '--faint', '--line', '--line-strong', '--box', '--box-border', '--box-text', '--chip', '--code-bg'],
} as const;
/** The CSS variable each scheme colour sets. */
export const SCHEME_VARS: Record<string, string> = {
  'proposal.added': '--added', 'proposal.removed': '--removed', 'proposal.modified': '--modified',
  'proposal.addedBg': '--added-bg', 'proposal.removedBg': '--removed-bg', 'proposal.modifiedBg': '--modified-bg',
  'severity.error': '--sev-error', 'severity.warning': '--sev-warning', 'severity.info': '--sev-info', 'severity.hint': '--sev-hint', 'severity.docs': '--sev-docs',
  'impact.seed': '--impact-seed', 'impact.1': '--impact-1', 'impact.2': '--impact-2', 'impact.3': '--impact-3',
};

/** A colour scheme for the graph and proposal colours. */
export interface ColorScheme {
  version: 1;
  name: string;
  /** The theme it is made for ("any" applies to both). */
  base: 'light' | 'dark' | 'any';
  accent?: string;
  kinds?: Record<string, string>;
  relations?: Record<string, string>;
  proposal?: Partial<Record<(typeof SCHEME_KEYS.proposal)[number], string>>;
  severity?: Partial<Record<(typeof SCHEME_KEYS.severity)[number], string>>;
  impact?: Partial<Record<(typeof SCHEME_KEYS.impact)[number], string>>;
  tokens?: Partial<Record<(typeof SCHEME_KEYS.tokens)[number], string>>;
}
/** The largest scheme file accepted. */
export const SCHEME_MAX_BYTES = 64 * 1024;

/**
 * Check a scheme file: JSON, version 1, a name, hex colours only, known sections and keys only.
 * `kinds` and `relations` take any identifier (they are looked up by name); unknown names are simply unused.
 */
export function validateScheme(text: string): { ok: true; scheme: ColorScheme } | { ok: false; error: string } {
  if (text.length > SCHEME_MAX_BYTES) return { ok: false, error: 'The file is larger than 64 KB.' };
  let o: Record<string, unknown>;
  try { o = JSON.parse(text); } catch (e) { return { ok: false, error: 'Not valid JSON: ' + (e as Error).message }; }
  if (!o || typeof o !== 'object' || Array.isArray(o)) return { ok: false, error: 'The file must hold a JSON object.' };
  if (o.version !== 1) return { ok: false, error: 'Unsupported "version" (expected 1).' };
  const name = typeof o.name === 'string' ? o.name.trim() : '';
  if (!/^[\w .-]{1,64}$/.test(name)) return { ok: false, error: '"name" must be 1–64 letters, digits, spaces, dots, dashes or underscores.' };
  const base = o.base === undefined ? 'any' : o.base;
  if (base !== 'light' && base !== 'dark' && base !== 'any') return { ok: false, error: '"base" must be "light", "dark" or "any".' };
  const allowedTop = new Set(['version', 'name', 'base', 'accent', 'kinds', 'relations', 'proposal', 'severity', 'impact', 'tokens', '$schema', 'description']);
  for (const k of Object.keys(o)) if (!allowedTop.has(k)) return { ok: false, error: `Unknown key "${k}".` };
  if (o.accent !== undefined && !isHex(o.accent)) return { ok: false, error: '"accent" must be a hex colour like #2563eb.' };
  const out: ColorScheme = { version: 1, name, base, ...(o.accent ? { accent: String(o.accent).toLowerCase() } : {}) };
  /** Check a section of colours (keys from a list, or any identifier). */
  const section = (key: string, keys: readonly string[] | null): string | null => {
    const v = o[key];
    if (v === undefined) return null;
    if (!v || typeof v !== 'object' || Array.isArray(v)) return `"${key}" must be an object of colours.`;
    const m: Record<string, string> = {};
    for (const [k, c] of Object.entries(v as Record<string, unknown>)) {
      if (keys ? !keys.includes(k) : !/^[a-z][a-z0-9_]{0,40}$/.test(k)) return `Unknown key "${key}.${k}".`;
      if (!isHex(c)) return `"${key}.${k}" must be a hex colour like #2563eb.`;
      m[k] = c.toLowerCase();
    }
    (out as unknown as Record<string, unknown>)[key] = m;
    return null;
  };
  for (const [k, keys] of [['kinds', null], ['relations', null], ['proposal', SCHEME_KEYS.proposal], ['severity', SCHEME_KEYS.severity], ['impact', SCHEME_KEYS.impact], ['tokens', SCHEME_KEYS.tokens]] as const) {
    const err = section(k, keys);
    if (err) return { ok: false, error: err };
  }
  return { ok: true, scheme: out };
}

/** The CSS variables a scheme sets (for the current theme; a scheme for the other theme sets none). */
export function schemeVars(s: ColorScheme | null, dark: boolean): Record<string, string> {
  if (!s || (s.base === 'light' && dark) || (s.base === 'dark' && !dark)) return {};
  const v: Record<string, string> = {};
  for (const sec of ['proposal', 'severity', 'impact'] as const) for (const [k, c] of Object.entries(s[sec] || {})) { const name = SCHEME_VARS[`${sec}.${k}`]; if (name && c) v[name] = c; }
  for (const [k, c] of Object.entries(s.tokens || {})) if (c) v[k] = c;
  return v;
}
