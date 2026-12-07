/*
 * Parity of the Code OSS shell with the Electron app (ADR 0043): every
 * command, IPC channel, EARS row, e2e spec, agent tool, setting and UI string
 * of the Electron app has an entry in ide/parity/parity.json; every entry that
 * names a Code Atlas contribution points at one the extension really
 * contributes; and ide/PARITY.md is up to date. "todo" entries are allowed
 * until the gate (retiring the Electron app), which needs zero.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';

const ROOT = path.join(__dirname, '..', '..', '..', '..');
const IDE = path.join(ROOT, 'ide');

/** Import the parity script (an ES module) from CommonJS tests. */
const load = () => import(path.join(IDE, 'scripts', 'parity.mjs')) as Promise<any>; // eslint-disable-line @typescript-eslint/no-explicit-any

/** Every id the Code Atlas extension contributes: commands, settings, views, participants, tools, model vendors. */
function contributedIds(): Set<string> {
  const pkg = JSON.parse(fs.readFileSync(path.join(IDE, 'extensions', 'codeatlas', 'package.json'), 'utf8'));
  const c = pkg.contributes || {};
  const ids = new Set<string>();
  for (const x of c.commands || []) ids.add(x.command);
  for (const conf of [].concat(c.configuration || [])) for (const k of Object.keys((conf as { properties?: object }).properties || {})) ids.add(k);
  for (const list of Object.values(c.views || {})) for (const v of list as { id: string }[]) ids.add(v.id);
  for (const v of c.viewsContainers?.activitybar || []) ids.add(v.id);
  for (const v of c.viewsContainers?.panel || []) ids.add(v.id);
  for (const p of c.chatParticipants || []) ids.add(p.id);
  for (const t of c.languageModelTools || []) ids.add(t.name);
  for (const v of c.languageModelChatProviders || []) ids.add(v.vendor);
  for (const w of c.walkthroughs || []) ids.add(w.id);
  return ids;
}

test('every item of the Electron app has an entry in the parity map', async () => {
  const { sources, readMap, compare } = await load();
  const r = compare(sources(), readMap());
  assert.deepEqual(r.missing, [], 'run "node ide/scripts/parity.mjs --write" to add new items as todo');
  assert.deepEqual(r.stale, [], 'entries for items the Electron app no longer has');
  assert.deepEqual(r.invalid, [], 'ide/native entries need "to", dropped entries need "why"');
});

test('every Code Atlas id an "ide" entry names is contributed by the extension', async () => {
  const { readMap } = await load();
  const map = readMap();
  const ids = contributedIds();
  const wrong: string[] = [];
  for (const [kind, entries] of Object.entries(map) as [string, Record<string, { status: string; to?: string }>][]) {
    for (const [id, e] of Object.entries(entries)) {
      if (e.status !== 'ide') continue;
      // "to" may list several ids ("a, b; c") and describe them in words: every Code Atlas id it names must exist
      for (const word of String(e.to).split(/[,;\s()]+/)) {
        if (/^codeatlas\.[\w.-]+$|^atlas_\w+$/.test(word) && !ids.has(word)) wrong.push(`${kind}: ${id} → ${word}`);
      }
    }
  }
  assert.deepEqual(wrong, []);
});

test('ide/PARITY.md is generated from the current map', async () => {
  const { sources, readMap, render, REPORT_FILE } = await load();
  assert.equal(fs.readFileSync(REPORT_FILE, 'utf8'), render(sources(), readMap()), 'run "node ide/scripts/parity.mjs --write"');
});

test('the extension settings are generated from the engine settings (ide/scripts/contributions.mjs)', async () => {
  const { configuration, MANIFEST, NATIVE_SETTINGS } = await import(path.join(IDE, 'scripts', 'contributions.mjs')) as any; // eslint-disable-line @typescript-eslint/no-explicit-any
  const pkg = JSON.parse(fs.readFileSync(MANIFEST, 'utf8'));
  assert.deepEqual(pkg.contributes.configuration, configuration(), 'run "node ide/scripts/contributions.mjs"');
  // every engine setting is either contributed or provided by VS Code itself
  const { DEFAULTS } = require(path.join(ROOT, 'dist', 'node', 'main', 'settings.js')); // eslint-disable-line @typescript-eslint/no-require-imports
  for (const k of Object.keys(DEFAULTS)) assert.ok(`codeatlas.${k}` in pkg.contributes.configuration.properties || k in NATIVE_SETTINGS, k);
});

test('every command a menu or keybinding of the extension names is contributed', () => {
  const c = JSON.parse(fs.readFileSync(path.join(IDE, 'extensions', 'codeatlas', 'package.json'), 'utf8')).contributes;
  const commands = new Set((c.commands || []).map((x: { command: string }) => x.command));
  const submenus = new Set((c.submenus || []).map((x: { id: string }) => x.id));
  const named: string[] = [];
  for (const list of Object.values(c.menus || {}) as { command?: string; submenu?: string }[][]) for (const m of list) { if (m.command) named.push(m.command); else assert.ok(submenus.has(m.submenu!), `submenu ${m.submenu}`); }
  for (const k of c.keybindings || []) named.push(k.command);
  assert.deepEqual(named.filter((n) => !commands.has(n)), []);
});
