/*
 * Localize the Code Atlas extension from the Electron app's i18n catalogs
 * (src/renderer/i18n/<lang>.json), so both shells speak the same words:
 *   - the manifest: every user-facing string of `contributes` (commands,
 *     views, containers, walkthrough, welcome text; settings stay as their
 *     generated English docs) becomes a %key% placeholder with package.nls.json
 *     and a package.nls.<locale>.json per catalog;
 *   - runtime strings: every literal of the extension's sources that a catalog
 *     translates goes into l10n/bundle.l10n.<locale>.json, read by
 *     vscode.l10n.t.
 * A string a catalog does not translate stays English (VS Code's fallback).
 * Runs on the copy in ide/.upstream during prepare; the committed manifest
 * keeps its English text.
 *
 * Usage: node ide/scripts/l10n.mjs [--report]   (coverage per language)
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import { IDE, ROOT, UP, log } from './lib.mjs';

/** The app's catalogs folder. */
export const CATALOGS = path.join(ROOT, 'src', 'renderer', 'i18n');
/** The extension's sources (runtime strings are read from them). */
export const EXT_SRC = path.join(IDE, 'extensions', 'codeatlas', 'src');

/** Manifest properties whose string values are shown to the developer. */
const SHOWN = new Set(['title', 'name', 'description', 'contextualTitle', 'contents', 'shortTitle']);
/** `contributes` sections left as they are (settings keep their generated English docs). */
const SKIP = new Set(['configuration', 'languageModelChatProviders', 'chatParticipants']);

/** A catalog's language code as VS Code names the locale (lowercase, e.g. zh-cn). */
export function vscodeLocale(lang) { return lang.toLowerCase(); }

/** Every translation catalog: language → { English: translation } (core.json and en.json are not translations). */
export function loadCatalogs(dir = CATALOGS) {
  const out = {};
  for (const f of fs.readdirSync(dir)) {
    if (!f.endsWith('.json') || f === 'core.json' || f === 'en.json') continue;
    const { _meta, ...strings } = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
    void _meta;
    out[f.slice(0, -5)] = strings;
  }
  return out;
}

/**
 * Replace each shown string of the manifest's contributions with a %key%
 * placeholder. Returns the new manifest and the English messages by key;
 * equal strings share one key.
 */
export function nlsManifest(pkg) {
  const out = structuredClone(pkg);
  const en = {};
  const keyOf = new Map();
  /** The key of an English string (made from its text; numbered when two texts make the same key). */
  const key = (text) => {
    if (keyOf.has(text)) return keyOf.get(text);
    const base = text.toLowerCase().replace(/[^a-z0-9]+/g, '.').replace(/^\.|\.$/g, '').slice(0, 60) || 'text';
    let k = base, i = 2;
    while (k in en) k = `${base}.${i++}`;
    keyOf.set(text, k); en[k] = text;
    return k;
  };
  /** Walk a contribution, replacing shown strings. */
  const walk = (o) => {
    if (Array.isArray(o)) { o.forEach(walk); return; }
    if (!o || typeof o !== 'object') return;
    for (const [k, v] of Object.entries(o)) {
      if (typeof v === 'string' && SHOWN.has(k) && v.trim() && !v.startsWith('%')) o[k] = `%${key(v)}%`;
      else if (typeof v === 'object') walk(v);
    }
  };
  for (const [section, v] of Object.entries(out.contributes || {})) if (!SKIP.has(section)) walk(v);
  return { pkg: out, en };
}

/** The translations of the English messages one catalog has (missing ones are left out: VS Code falls back to English). */
export function translate(en, catalog) {
  const out = {};
  for (const [k, text] of Object.entries(en)) if (catalog[text]) out[k] = catalog[text];
  return out;
}

/** String literals of the extension's sources (single-quoted, as the sources write user-facing text). */
export function sourceStrings(dir = EXT_SRC) {
  const found = new Set();
  /** Read a folder's .ts files. */
  const scan = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) scan(p);
      else if (e.name.endsWith('.ts')) for (const m of fs.readFileSync(p, 'utf8').matchAll(/'((?:[^'\\\n]|\\.){2,200})'/g)) found.add(m[1]);
    }
  };
  scan(dir);
  return found;
}

/** The runtime bundle of one catalog: the source strings it translates. */
export function runtimeBundle(strings, catalog) {
  const out = {};
  for (const s of [...strings].sort()) if (catalog[s]) out[s] = catalog[s];
  return out;
}

/** Write the localized manifest, package.nls files and runtime bundles into an extension folder; returns coverage per language. */
export function localize(extDir, { catalogs = loadCatalogs(), strings = sourceStrings() } = {}) {
  const manifest = path.join(extDir, 'package.json');
  const { pkg, en } = nlsManifest(JSON.parse(fs.readFileSync(manifest, 'utf8')));
  pkg.l10n = './l10n';
  fs.writeFileSync(manifest, JSON.stringify(pkg, null, 2) + '\n');
  fs.writeFileSync(path.join(extDir, 'package.nls.json'), JSON.stringify(en, null, 2) + '\n');
  fs.mkdirSync(path.join(extDir, 'l10n'), { recursive: true });
  const coverage = {};
  for (const [lang, catalog] of Object.entries(catalogs)) {
    const loc = vscodeLocale(lang);
    const nls = translate(en, catalog);
    const bundle = runtimeBundle(strings, catalog);
    fs.writeFileSync(path.join(extDir, `package.nls.${loc}.json`), JSON.stringify(nls, null, 2) + '\n');
    fs.writeFileSync(path.join(extDir, 'l10n', `bundle.l10n.${loc}.json`), JSON.stringify(bundle, null, 2) + '\n');
    coverage[loc] = { manifest: Object.keys(nls).length, of: Object.keys(en).length, runtime: Object.keys(bundle).length };
  }
  return coverage;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  if (process.argv.includes('--report')) {
    const { en } = nlsManifest(JSON.parse(fs.readFileSync(path.join(IDE, 'extensions', 'codeatlas', 'package.json'), 'utf8')));
    const strings = sourceStrings();
    for (const [lang, catalog] of Object.entries(loadCatalogs())) {
      const missing = Object.values(en).filter((t) => !catalog[t]);
      log(`l10n ${vscodeLocale(lang)}: manifest ${Object.keys(en).length - missing.length}/${Object.keys(en).length}, runtime ${Object.keys(runtimeBundle(strings, catalog)).length}`);
    }
  } else {
    const dir = path.join(UP, 'extensions', 'codeatlas');
    if (!fs.existsSync(path.join(dir, 'package.json'))) { console.error('[ide] no prepared extension in ide/.upstream; run npm run ide:prepare'); process.exit(1); }
    const cov = localize(dir);
    log(`l10n: ${Object.keys(cov).length} languages written into ${path.relative(ROOT, dir)}`);
  }
}
