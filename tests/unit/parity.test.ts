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

test('every "ide" entry names something the Code Atlas extension contributes', async () => {
  const { readMap } = await load();
  const map = readMap();
  const ids = contributedIds();
  const wrong: string[] = [];
  for (const [kind, entries] of Object.entries(map) as [string, Record<string, { status: string; to?: string }>][]) {
    for (const [id, e] of Object.entries(entries)) {
      if (e.status !== 'ide') continue;
      // "to" may list several ids ("a, b") or describe a contribution in words after the id
      const first = String(e.to).split(/[,\s]/)[0];
      if (/^codeatlas[.-]|^atlas_/.test(first) && !ids.has(first)) wrong.push(`${kind}: ${id} → ${first}`);
    }
  }
  assert.deepEqual(wrong, []);
});

test('ide/PARITY.md is generated from the current map', async () => {
  const { sources, readMap, render, REPORT_FILE } = await load();
  assert.equal(fs.readFileSync(REPORT_FILE, 'utf8'), render(sources(), readMap()), 'run "node ide/scripts/parity.mjs --write"');
});
