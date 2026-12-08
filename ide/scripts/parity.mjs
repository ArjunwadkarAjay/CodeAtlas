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

/** IDE checks (ide/test/e2e.mjs) that verify a surface. */
const CHECK = {
  graph: 'ide/test/e2e.mjs: Graph views and lenses',
  findings: 'ide/test/e2e.mjs: Findings tree and Problems; Findings: category filter, then clear',
  rules: 'ide/test/e2e.mjs: Rules view; Discover rules and limits: suggestions in Rules',
  proposals: 'ide/test/e2e.mjs: Proposals: load, review, verify; Chat: @codeatlas plans a proposal',
  inspector: 'ide/test/e2e.mjs: Inspector follows the editor',
  design: 'ide/test/e2e.mjs: Design view; Design tabs and the Config tab',
  tests: 'ide/test/e2e.mjs: Tests view and Test Explorer',
  docs: 'ide/test/e2e.mjs: Docs view; Workspaces view: link repositories; Document Everything Missing',
  search: 'ide/test/e2e.mjs: Code Search: pattern search with results; Describe a search in English (Code search)',
  chat: 'ide/test/e2e.mjs: Chat: @codeatlas plans a proposal; Chat: agent changes and Show changes; AI engines: a local CLI (ACP)',
  flow: 'ide/test/e2e.mjs: Flow view shows the chat stages',
  settings: 'ide/test/e2e.mjs: Settings: Code Atlas section',
  status: 'ide/test/e2e.mjs: Index status in the status bar',
  palette: 'node ide/scripts/contributions.mjs --check; tests/unit/parity.test.ts',
};
/** The IDE surface of each Electron renderer module: [status, where it is in the IDE, check]. */
const SURFACE = {
  'ai.ts': ['ide', 'the chat participant (VS Code chat view) and its buttons', CHECK.chat],
  'flow.ts': ['ide', 'the Flow view (webview, ide/extensions/codeatlas/src/views/flow.ts)', CHECK.flow],
  'flowstate.ts': ['ide', 'the Flow view (webview)', CHECK.flow],
  'rules.ts': ['ide', 'the Rules view (tree, ide/extensions/codeatlas/src/views/rules.ts)', CHECK.rules],
  'discover.ts': ['ide', 'the Rules view, Suggested group and Discover quick pick', CHECK.rules],
  'wiki.ts': ['ide', 'the Docs and Workspaces views', CHECK.docs],
  'tests.ts': ['ide', 'the Tests view and the Test Explorer', CHECK.tests],
  'design.ts': ['ide', 'the Design view (tabs)', CHECK.design],
  'designoverlay.ts': ['ide', 'the graph webview (design overlays)', CHECK.graph],
  'sidebar.ts': ['ide', 'the Inspector view (tree, ide/extensions/codeatlas/src/views/inspector.ts)', CHECK.inspector],
  'filters.ts': ['ide', 'the graph webview (filter bar)', CHECK.graph],
  'findings.ts': ['ide', 'the Findings view (tree, filters, details)', CHECK.findings],
  'falsepos.ts': ['ide', 'the Findings view and its quick fixes', CHECK.findings],
  'patterns.ts': ['ide', 'the Code Search view (webview)', CHECK.search],
  'views.ts': ['ide', 'the graph webview (views)', CHECK.graph],
  'hovercard.ts': ['ide', 'the graph webview (hover cards)', CHECK.graph],
  'graphview.ts': ['ide', 'the graph webview', CHECK.graph],
  'lens.ts': ['ide', 'the graph webview (lenses)', CHECK.graph],
  'verifyview.ts': ['ide', 'the Proposals view (verify page)', CHECK.proposals],
  'planview.ts': ['ide', 'the Proposals view (plan page)', CHECK.proposals],
  'applyview.ts': ['ide', 'the Proposals view (Apply: refactor preview)', CHECK.proposals],
  'intentview.ts': ['ide', 'the Proposals view (intent page)', CHECK.proposals],
  'setup.ts': ['native', 'the Code Atlas walkthrough (VS Code Get Started)'],
  'i18n.ts': ['native', 'VS Code\'s Configure Display Language (the extension ships the same catalogs as l10n bundles)'],
  'appearance.ts': ['native', 'VS Code colour themes and Preferences: Color Theme'],
  'dock.ts': ['native', 'the VS Code workbench (panels, editor groups, Move View)'],
  'workbench.ts': ['native', 'the VS Code workbench (activity bar, side bars, panel)'],
  'layout.ts': ['native', 'the VS Code workbench layout'],
  'scm.ts': ['native', 'VS Code Source Control (workbench.view.scm)'],
  'editor.ts': ['native', 'the VS Code editor'],
  'commands.ts': ['native', 'the Command Palette and Keyboard Shortcuts (codeatlas.* commands)'],
};
/** Parts of the app shell page (src/renderer/index.html), by line range: [last line, status, where, check]. */
const PAGE = [
  [110, 'native', 'the VS Code title bar, activity bar and Open Folder (Code Atlas: Re-index / Load Index File are commands)'],
  [120, 'native', 'the VS Code Explorer'],
  [158, 'ide', 'the graph webview (filter bar)', CHECK.graph],
  [176, 'ide', 'the Findings and Rules views', CHECK.findings],
  [198, 'ide', 'the Proposals view', CHECK.proposals],
  [204, 'ide', 'the Tests, Design and Docs views', CHECK.docs],
  [256, 'ide', 'the graph webview (empty state, legend, canvas controls, review)', CHECK.graph],
  [258, 'ide', 'the Proposals view (plan page) and notifications', CHECK.proposals],
  [270, 'native', 'the VS Code panel (tabs, maximize, close)'],
  [321, 'ide', 'the Code Search view (webview)', CHECK.search],
  [322, 'ide', 'the chat participant (VS Code chat view)', CHECK.chat],
  [332, 'native', 'the VS Code editor and diff editor'],
  [344, 'ide', 'the Inspector view', CHECK.inspector],
  [346, 'ide', 'the status bar items', CHECK.status],
  [354, 'native', 'VS Code Settings (the codeatlas.* section)'],
  [388, 'native', 'VS Code colour themes and Preferences: Color Theme'],
  [406, 'ide', 'Code Atlas: AI Assistant: Engine, Provider and Token… and the codeatlas.ai* settings', CHECK.settings],
  [414, 'native', 'VS Code Help: About and Settings (the codeatlas.* section)'],
  [423, 'native', 'VS Code Keyboard Shortcuts'],
  [Infinity, 'ide', 'Code Atlas: Proposal Format (codeatlas.help)', CHECK.proposals],
];
/** App-shell strings of src/renderer/js/app.ts that VS Code itself shows, by pattern. */
const APP_NATIVE = [
  [/^(Accent colour|Dark|Light|System|Density|Compact|Comfortable|Hints)$/, 'VS Code colour themes and settings'],
  [/^(Display language|Languages)$/, 'VS Code\'s Configure Display Language'],
  [/Panel$|^Center$|^Toggle (Code Search|Inspector|Plan Document)$|^View: Next View$/, 'the VS Code workbench (views and panels can be moved, toggled and focused)'],
  [/^(Stage|Unstage|History)$/, 'VS Code Source Control'],
  [/^(Version|Platform|Open-source components|Renders|Settings folder|Index cache|Preferences|Nothing yet — open a repository\.)$/, 'VS Code Help: About, Settings and the Welcome page'],
];

/**
 * Where a UI string of the app is in the IDE: the same text in the extension or a shared module; else the IDE
 * surface that replaces the Electron screen showing it (the renderer module, or the part of index.html); a string
 * of the catalog that no screen shows any more is dropped.
 */
export function classifyString(s, texts) {
  const esc = s.replace(/&/g, '&amp;');
  if (texts.ide.includes(s)) return { status: 'ide', to: 'the same text in the extension (translated by ide/scripts/l10n.mjs)', verifiedBy: CHECK.palette };
  if (Object.values(texts.shared).some((t) => t.includes(s))) return { status: 'ide', to: `shared module text (${Object.keys(texts.shared).filter((f) => texts.shared[f].includes(s)).join(', ')}), shown by the IDE through the engine`, verifiedBy: 'tests/unit (shared modules); ide/test/e2e.mjs' };
  const line = texts.page.split('\n').findIndex((l) => l.includes(s) || l.includes(esc)) + 1;
  if (line > 0) { const [, status, to, verifiedBy] = PAGE.find(([last]) => line <= last); return status === 'ide' ? { status, to, verifiedBy } : { status, to }; }
  const mod = Object.keys(texts.renderer).find((f) => texts.renderer[f].includes(s) || texts.renderer[f].includes(esc));
  if (mod === 'app.ts') {
    const n = APP_NATIVE.find(([re]) => re.test(s));
    return n ? { status: 'native', to: n[1] } : { status: 'ide', to: 'the matching codeatlas.* command title or notification', verifiedBy: CHECK.palette };
  }
  if (mod && SURFACE[mod]) { const [status, to, verifiedBy] = SURFACE[mod]; return status === 'ide' ? { status, to, verifiedBy } : { status, to }; }
  return { status: 'dropped', why: 'in the translation catalog only: no screen of the app shows it' };
}

/** The texts classifyString searches: the extension (sources, manifest, graph entry), shared modules, the renderer modules and the app page. */
export function stringTexts() {
  /** A file's text. */
  const read = (p) => fs.readFileSync(p, 'utf8');
  const ext = path.join(IDE, 'extensions', 'codeatlas');
  const extSrc = fs.readdirSync(path.join(ext, 'src'), { recursive: true }).filter((f) => f.endsWith('.ts')).map((f) => read(path.join(ext, 'src', f)));
  const shared = Object.fromEntries(fs.readdirSync(path.join(ROOT, 'src', 'shared')).filter((f) => f.endsWith('.ts')).map((f) => [`src/shared/${f}`, read(path.join(ROOT, 'src', 'shared', f))]));
  const rdir = path.join(ROOT, 'src', 'renderer', 'js');
  const renderer = Object.fromEntries(fs.readdirSync(rdir).filter((f) => f.endsWith('.ts') && f !== 'idegraph.ts').map((f) => [f, read(path.join(rdir, f))]));
  return { ide: [...extSrc, read(path.join(ext, 'package.json')), read(path.join(rdir, 'idegraph.ts'))].join('\n'), shared, renderer, page: read(path.join(ROOT, 'src', 'renderer', 'index.html')) };
}

/** Add every source item missing from the map as "todo", drop entries the sources no longer have, and classify the UI strings still todo by where the app shows them. */
export function merge(src, map) {
  const out = {};
  for (const kind of Object.keys(KINDS)) {
    out[kind] = {};
    for (const id of Object.keys(src[kind]).sort()) out[kind][id] = (map[kind] || {})[id] || { status: 'todo' };
  }
  // UI strings left todo are classified by where the app shows them (classifyString)
  const texts = stringTexts();
  for (const [id, e] of Object.entries(out.strings)) if (e.status === 'todo') out.strings[id] = classifyString(id, texts);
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
