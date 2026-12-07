/*
 * Generate the Code Atlas extension's settings (`contributes.configuration`)
 * from the engine's own settings: names, types and allowed values from the
 * AppSettings interface (src/shared/ipc.ts), descriptions from its doc
 * comments, defaults from DEFAULTS (dist/node/main/settings.js). The extension
 * mirrors exactly these keys into the engine, so they cannot drift.
 *
 * Usage: node ide/scripts/contributions.mjs [--check]
 *   --check  exit 1 when package.json is not up to date (used by the tests)
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import { createRequire } from 'node:module';
import { IDE, ROOT } from './lib.mjs';

/** The extension manifest. */
export const MANIFEST = path.join(IDE, 'extensions', 'codeatlas', 'package.json');

/**
 * Settings of the Electron app that VS Code itself provides (theme, layout,
 * keybindings, terminal, editor, recent folders) or that only the Electron
 * window uses (its first-run setup flow): not contributed.
 */
export const NATIVE_SETTINGS = {
  theme: 'workbench.colorTheme',
  appearance: 'workbench.colorTheme, window.zoomLevel, workbench.tree.indent, locale (Configure Display Language)',
  layout: 'VS Code layout (views move and persist natively)',
  keybindings: 'Preferences: Keyboard Shortcuts',
  terminalShell: 'terminal.integrated.defaultProfile.*',
  editorCommand: 'the built-in editor (files open in VS Code)',
  recentRepos: 'File: Open Recent',
  setupSeen: 'the Code Atlas walkthrough (Help: Welcome)',
  setupPrompt: 'the Code Atlas walkthrough (Help: Welcome)',
};

/** AppSettings members: name → { doc, type text }. */
export function appSettingsMembers() {
  const src = fs.readFileSync(path.join(ROOT, 'src', 'shared', 'ipc.ts'), 'utf8');
  const body = src.slice(src.indexOf('export interface AppSettings {'));
  const block = body.slice(0, body.indexOf('\n}'));
  const out = {};
  let doc = '';
  for (const line of block.split('\n').slice(1)) {
    const d = /^\s*\/\*\*\s*(.*?)\s*\*\/\s*$/.exec(line);
    if (d) { doc = d[1]; continue; }
    const m = /^\s*([a-zA-Z]+)\??:\s*(.+?);\s*$/.exec(line);
    if (m) { out[m[1]] = { doc, type: m[2] }; doc = ''; }
  }
  return out;
}

/** The text of every shared module (where type aliases such as WorkspaceModeSetting live). */
function sharedTypes() {
  const dir = path.join(ROOT, 'src', 'shared');
  return fs.readdirSync(dir).filter((f) => f.endsWith('.ts')).map((f) => fs.readFileSync(path.join(dir, f), 'utf8')).join('\n');
}

/** The configuration properties for the extension. */
export function configuration() {
  const req = createRequire(import.meta.url);
  const { DEFAULTS } = req(path.join(ROOT, 'dist', 'node', 'main', 'settings.js'));
  const members = appSettingsMembers();
  const properties = {};
  let order = 0;
  for (const [key, def] of Object.entries(DEFAULTS)) {
    if (key in NATIVE_SETTINGS) continue;
    const m = members[key] || { doc: '', type: typeof def };
    const p = {};
    const alias = /^[A-Z]\w*$/.test(m.type) ? new RegExp(`export type ${m.type} = ([^;]+);`).exec(sharedTypes()) : null;
    if (alias) m.type = alias[1];
    const literals = [...m.type.matchAll(/'([^']+)'/g)].map((x) => x[1]);
    if (typeof def === 'boolean') p.type = 'boolean';
    else if (typeof def === 'number') p.type = 'number';
    else if (typeof def === 'string') { p.type = 'string'; if (literals.length && m.type.split('|').every((t) => /^\s*'[^']+'\s*$/.test(t))) p.enum = literals; }
    else continue;
    p.default = def;
    const text = m.doc || key;
    p.markdownDescription = text.charAt(0).toUpperCase() + text.slice(1) + (text.endsWith('.') ? '' : '.');
    p.order = order++;
    properties[`codeatlas.${key}`] = p;
  }
  return { title: 'Code Atlas', properties };
}

/** Write (or check) the manifest. */
function main() {
  const pkg = JSON.parse(fs.readFileSync(MANIFEST, 'utf8'));
  const next = { ...pkg, contributes: { ...pkg.contributes, configuration: configuration() } };
  const text = JSON.stringify(next, null, 2) + '\n';
  if (process.argv.includes('--check')) {
    if (fs.readFileSync(MANIFEST, 'utf8') !== text) { console.error('ide/extensions/codeatlas/package.json settings are out of date: node ide/scripts/contributions.mjs'); process.exit(1); }
    return;
  }
  fs.writeFileSync(MANIFEST, text);
  console.log(`[ide] ${Object.keys(next.contributes.configuration.properties).length} settings in the extension manifest`);
}

if (import.meta.url === `file://${process.argv[1]}`) main();
