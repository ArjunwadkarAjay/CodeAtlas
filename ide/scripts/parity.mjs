/*
 * Parity between the Electron app and the Code OSS shell: collect every item
 * of the Electron app (commands, IPC channels and events, EARS rows, e2e
 * specs, agent tools, settings, UI strings) straight from their sources,
 * compare them with ide/parity/parity.json, and write ide/PARITY.md.
 *
 * Usage: node ide/scripts/parity.mjs [--write]
 *   --write  add new items to parity.json as "todo" and regenerate PARITY.md
 * Without --write it prints the gaps and exits 1 when an item is unmapped.
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import { createRequire } from 'node:module';
import { IDE, ROOT } from './lib.mjs';

/** Where the map and the report live. */
export const PARITY_FILE = path.join(IDE, 'parity', 'parity.json');
export const REPORT_FILE = path.join(IDE, 'PARITY.md');

/** The kinds of item, in report order, with their headings. */
export const KINDS = {
  commands: 'Commands',
  channels: 'IPC channels and events',
  ears: 'Requirements (EARS)',
  e2e: 'End-to-end checks',
  tools: 'Agent and MCP tools',
  settings: 'Settings',
  strings: 'UI strings',
};

/** The statuses an item can have; only "todo" is a gap. */
export const STATUSES = ['todo', 'ide', 'native', 'dropped'];

/** EARS files of domains the Electron app does not have. */
const NEW_DOMAINS = new Set(['ide-shell.md', 'remote-sessions.md']);

/** Every item of the Electron app, by kind: id → label (requirements that are not the Electron app's — ears/ide-shell.md, ears/remote-sessions.md — are left out). Needs the compiled build (dist/node). */
export function sources() {
  const req = createRequire(import.meta.url);
  const out = Object.fromEntries(Object.keys(KINDS).map((k) => [k, {}]));
  for (const c of JSON.parse(fs.readFileSync(path.join(IDE, 'parity', 'electron-commands.json'), 'utf8'))) out.commands[c.id] = c.title + (c.keys ? ` (${c.keys})` : '');
  const ipc = req(path.join(ROOT, 'dist', 'node', 'shared', 'ipc.js'));
  for (const [k, v] of Object.entries(ipc.CHANNELS)) out.channels[v] = `invoke ${k}`;
  for (const [k, v] of Object.entries(ipc.EVENTS)) out.channels[v] = `event ${k}`;
  const earsDir = path.join(ROOT, 'docs', 'code-docs', 'ears');
  // ide-shell.md and remote-sessions.md hold requirements that are new (the IDE, `codeatlas serve`): not part of the Electron app being mapped
  for (const f of fs.readdirSync(earsDir).filter((n) => n.endsWith('.md') && !NEW_DOMAINS.has(n)).sort()) {
    for (const m of fs.readFileSync(path.join(earsDir, f), 'utf8').matchAll(/^\| ([A-Z]+-\d+) \| [^|]+ \| ([^|]+) \|/gm)) out.ears[m[1]] = m[2].trim();
  }
  for (const m of fs.readFileSync(path.join(ROOT, 'tests', 'e2e', 'report.md'), 'utf8').matchAll(/^### (.+)$/gm)) out.e2e[m[1].trim()] = 'Electron e2e spec';
  for (const [file, prefix] of [['src/pi/extension.ts', 'agent tool (pi)'], ['src/cli/mcp.ts', 'MCP tool (codeatlas mcp)']]) {
    for (const m of fs.readFileSync(path.join(ROOT, file), 'utf8').matchAll(/name: '((?:atlas|codeatlas)_[a-z_]+)'/g)) out.tools[m[1]] = prefix;
  }
  for (const k of Object.keys(req(path.join(ROOT, 'dist', 'node', 'main', 'settings.js')).DEFAULTS)) out.settings[k] = 'setting';
  for (const s of JSON.parse(fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'i18n', 'core.json'), 'utf8')).strings) out.strings[s] = 'UI string';
  return out;
}

/** The parity map, or an empty one. */
export function readMap() {
  return fs.existsSync(PARITY_FILE) ? JSON.parse(fs.readFileSync(PARITY_FILE, 'utf8')) : {};
}

/**
 * Compare the sources with the map. Returns the items missing from the map,
 * entries the sources no longer have, entries with an invalid status, and
 * counts per kind and status.
 */
export function compare(src, map) {
  const missing = []; const stale = []; const invalid = []; const counts = {};
  for (const kind of Object.keys(KINDS)) {
    const have = map[kind] || {};
    counts[kind] = Object.fromEntries(STATUSES.map((s) => [s, 0]));
    for (const id of Object.keys(src[kind])) {
      const e = have[id];
      if (!e) { missing.push(`${kind}: ${id}`); continue; }
      if (!STATUSES.includes(e.status) || (e.status !== 'todo' && !e.to && e.status !== 'dropped') || (e.status === 'dropped' && !e.why)) invalid.push(`${kind}: ${id}`);
      else counts[kind][e.status]++;
    }
    for (const id of Object.keys(have)) if (!(id in src[kind])) stale.push(`${kind}: ${id}`);
  }
  return { missing, stale, invalid, counts };
}

/** Add every source item missing from the map as "todo" and drop entries the sources no longer have. */
export function merge(src, map) {
  const out = {};
  for (const kind of Object.keys(KINDS)) {
    out[kind] = {};
    for (const id of Object.keys(src[kind]).sort()) out[kind][id] = (map[kind] || {})[id] || { status: 'todo' };
  }
  return out;
}

/** Escape a table cell. */
const cell = (s) => String(s ?? '').replace(/\|/g, '\\|').replace(/\n/g, ' ');

/** The PARITY.md report: totals, then one table per kind. */
export function render(src, map) {
  const { counts } = compare(src, map);
  const lines = ['# Parity — Electron app → Code OSS shell', '', 'Generated by `node ide/scripts/parity.mjs --write` from the Electron app\'s sources and `ide/parity/parity.json` (ADR 0043). Do not edit by hand.', '',
    'Status: **ide** — a Code Atlas contribution in the IDE · **native** — replaced by VS Code itself · **dropped** — Electron-only, with the reason · **todo** — not yet moved.', '',
    '| Kind | Items | ide | native | dropped | todo |', '| --- | --- | --- | --- | --- | --- |'];
  for (const [kind, title] of Object.entries(KINDS)) {
    const c = counts[kind]; const n = Object.keys(src[kind]).length;
    lines.push(`| ${title} | ${n} | ${c.ide} | ${c.native} | ${c.dropped} | ${c.todo} |`);
  }
  for (const [kind, title] of Object.entries(KINDS)) {
    lines.push('', `## ${title}`, '', '| Item | Electron | Status | In the IDE | Verified by |', '| --- | --- | --- | --- | --- |');
    for (const id of Object.keys(src[kind]).sort()) {
      const e = (map[kind] || {})[id] || { status: 'todo' };
      lines.push(`| ${cell(id)} | ${cell(src[kind][id])} | ${e.status} | ${cell(e.status === 'dropped' ? e.why : e.to)} | ${cell(e.verifiedBy)} |`);
    }
  }
  return lines.join('\n') + '\n';
}

/** CLI entry. */
function main() {
  const src = sources();
  if (process.argv.includes('--write')) {
    const map = merge(src, readMap());
    fs.writeFileSync(PARITY_FILE, JSON.stringify(map, null, 1) + '\n');
    fs.writeFileSync(REPORT_FILE, render(src, map));
    const { counts } = compare(src, map);
    const todo = Object.values(counts).reduce((a, c) => a + c.todo, 0);
    console.log(`[ide] parity: ${todo} item(s) still todo; wrote ${path.relative(ROOT, PARITY_FILE)} and ${path.relative(ROOT, REPORT_FILE)}`);
    return;
  }
  const r = compare(src, readMap());
  for (const m of r.missing) console.log(`unmapped  ${m}`);
  for (const s of r.stale) console.log(`stale     ${s}`);
  for (const i of r.invalid) console.log(`invalid   ${i}`);
  process.exit(r.missing.length || r.stale.length || r.invalid.length ? 1 : 0);
}

if (import.meta.url === `file://${process.argv[1]}`) main();
