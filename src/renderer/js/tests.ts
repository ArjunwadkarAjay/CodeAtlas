/*
 * Code Atlas renderer — Tests view: the test suite at a glance and test by test.
 *
 *   Overview      coverage, files tested, test cases, documented tests, tests without assertions, test-to-code
 *                 ratio — each with an ⓘ — and the untested files that matter most
 *   By layer      the same per layer of design.yml, By module per top folder: files tested, cases, coverage
 *   Test files    every test file with its cases and what each checks (its doc comment, else its name), the code it
 *                 tests; click a case to open it at its line
 *
 * The Inspector shows a test file's cases with their descriptions, and for a source file the tests that test it.
 * Data comes from the main process (src/main/testsuite.ts, IPC testsReport), cached per index.
 */
import { h, plural, toast, errText } from './util.js';
import { icon } from './icons.js';
import { info } from './glossary.js';
import { state, actions, aiReady } from './context.js';
import * as workbench from './workbench.js';
import { openFile } from './dock.js';
import type { TestCandidateIpc, TestDiscoveryIpc, TestFileIpc, TestGroupIpc, TestReportIpc } from '../../shared/ipc.js';

/** The tabs of the Tests view. Suggested lists the missing tests. */
type Sub = 'overview' | 'suggested' | 'layers' | 'modules' | 'files';
let sub: Sub = 'overview';
let report: TestReportIpc | null = null;
let reportFor: unknown = null;
let loading: Promise<TestReportIpc | null> | null = null;
let query = '';
const openFiles = new Set<string>();

/** Hooks set by the AI module: write the missing descriptions of test cases. */
/** A test scenario to write (from Suggested or a description). */
export interface ScenarioIpc { title: string; target: string; given?: string; when?: string; then?: string; why?: string }
export const hooks: {
  document?: (files: TestFileIpc[]) => void;
  write?: (files: string[], label: string, opts?: { setup?: boolean; focus?: string; scenarios?: ScenarioIpc[] }) => void;
  run?: (scope: 'changes' | 'selection' | 'all', target?: string) => void;
} = {};

/** Ask the assistant to run tests (it decides which for the scope) and explain failures. */
export function runWithAi(scope: 'changes' | 'selection' | 'all'): void {
  if (!aiReady()) { toast('Set up an AI provider in Settings ▸ AI assistant'); void actions.openSettings('ai'); return; }
  const target = scope === 'selection' ? (state.selected || state.container || '') : '';
  if (scope === 'selection' && !target) { toast('Select a file or folder on the graph first'); return; }
  if (hooks.run) hooks.run(scope, target);
}

/** Run one test file with the project's test runner (no AI), showing pass / fail and the output under it. */
async function runFile(file: string, out: HTMLElement, btn: HTMLButtonElement): Promise<void> {
  if (!state.root) return;
  out.hidden = false;
  out.replaceChildren(h('div.small.muted', 'Starting…'));
  btn.disabled = true;
  const log = h('pre.test-output');
  const status = h('div.t-run-status.small', 'Running…');
  let runId: number | null = null;
  const pending: Parameters<Parameters<typeof window.atlas.onTestEvent>[0]>[0][] = [];
  /** Show one runner event. */
  const onEvent = (ev: (typeof pending)[number]) => {
    if (runId == null) { pending.push(ev); return; }
    if (ev.runId !== runId) return;
    if (ev.type === 'start') log.append(`$ ${ev.display}\n`);
    else if (ev.type === 'output') { log.append(ev.chunk); log.scrollTop = log.scrollHeight; }
    else if (ev.type === 'done') {
      off();
      btn.disabled = false;
      const failed = ev.results.filter((r) => r.exitCode !== 0).length;
      status.className = 't-run-status small ' + (failed ? 'fail' : 'pass');
      status.replaceChildren(icon(failed ? 'sev-error' : 'check2'), failed ? ' Failed — ' : ' Passed', failed ? h('button.link', { onclick: () => { if (hooks.run) hooks.run('selection', file); } }, 'ask the assistant why') : '');
    }
  };
  const off = window.atlas.onTestEvent(onEvent);
  try {
    const res = await window.atlas.runTests(state.root, [{ path: file }]);
    runId = res.runId;
    if (!res.jobs.length || res.jobs.every((j) => j.error)) { off(); btn.disabled = false; out.replaceChildren(h('div.small.warn', (res.jobs[0] && res.jobs[0].error) || 'No test runner found for this file.')); return; }
    out.replaceChildren(status, log);
    for (const ev of pending.splice(0)) onEvent(ev);
  } catch (e) { off(); btn.disabled = false; out.replaceChildren(h('div.small.warn', errText(e))); }
}

/** Ask the assistant to write tests for files (or the whole project with none). With a description (focus) or picked scenarios. */
function writeTests(files: string[], label: string, opts: { focus?: string; scenarios?: ScenarioIpc[] } = {}): void {
  if (!aiReady()) { toast('Set up an AI provider in Settings ▸ AI assistant'); void actions.openSettings('ai'); return; }
  if (hooks.write) hooks.write(files, label, { setup: !!report && report.totals.cases === 0, ...opts });
}
/** A small "Write tests" button for a file or a list of files. */
const writeBtn = (files: string[], label: string, text = 'Write tests') => h('button.tiny.t-write', { title: `Ask the assistant to write tests for ${label}: business rules first, from the inline docs, requirements and docs wiki`, onclick: (e: Event) => { e.stopPropagation(); writeTests(files, label); } }, icon('sparkle'), text);

/** The test report of the open index (loaded once per index). */
export async function load(): Promise<TestReportIpc | null> {
  if (!state.root || !state.base || state.root.startsWith('workspace:')) return null;
  if (report && reportFor === state.base) return report;
  if (loading && reportFor === state.base) return loading;
  reportFor = state.base;
  loading = window.atlas.testsReport(state.root).then((r) => (report = r)).catch((e) => { toast(errText(e), 'error'); return null; });
  return loading;
}

/** A percentage, or — when there is nothing to divide. */
const pct = (a: number, b: number) => (b ? `${Math.round((100 * a) / b)}%` : '—');

/** Register the view's title-bar actions and its hook. Includes Write tests with AI. Includes Run tests with AI. */
export function init(): void {
  workbench.onView('tests', () => { void render(); });
  workbench.setViewActions('tests', () => [
    { icon: 'play', title: 'Run the tests your changes affect, with AI: it picks them, runs them and explains failures (Overview has more choices)', run: () => runWithAi('changes') },
    { icon: 'sparkle', title: 'Write tests with AI for the untested code of the project (business rules first)', run: () => writeTests([], 'the project') },
    { icon: 'edit', title: 'Write the missing descriptions of test cases with AI (a doc comment saying what each checks)', run: () => { void documentAll(); } },
    { icon: 'refresh', title: 'Read the tests again', run: () => { report = null; reportFor = null; void render(); } },
  ]);
}

/** Ask the assistant to describe test cases without a description: all of them, or those of the given files (only the named cases). */
async function documentAll(only?: TestFileIpc[]): Promise<void> {
  const r = await load();
  if (!r) return;
  const files = (only || r.files).filter((f) => f.cases.some((c) => !c.suite && !c.doc));
  if (!files.length) { toast('Every test case has a description'); return; }
  if (!aiReady()) { toast('Set up an AI provider in Settings ▸ AI assistant'); void actions.openSettings('ai'); return; }
  if (hooks.document) hooks.document(files);
}

/** Render the Tests view. The tabs come first, like the other views; the summary is on Overview. Includes the Suggested tab. */
export async function render(): Promise<void> {
  const host = document.getElementById('testsView');
  if (!host) return;
  if (!state.base) { host.replaceChildren(h('div.empty-state', icon('info'), h('span', 'Open a repository to see its tests.'))); return; }
  if (!report || reportFor !== state.base) host.replaceChildren(h('div.muted.small', { style: { padding: '12px' } }, 'Reading the tests…'));
  const r = await load();
  if (!r) { host.replaceChildren(h('div.empty-state', icon('info'), h('span', 'Tests are read from an indexed repository on disk.'))); return; }
  const tabs = h('div.subtabs#testsTabs', { role: 'tablist' }, ...([['overview', 'Overview'], ['suggested', 'Suggested'], ['layers', 'By layer'], ['modules', 'By module'], ['files', 'Test files']] as [Sub, string][])
    .map(([k, t]) => h('button', { class: k === sub ? 'on' : '', 'data-sub': k, role: 'tab', onclick: () => { sub = k; void render(); } }, t)));
  const body = sub === 'overview' ? h('div', summary(r), overview(r)) : sub === 'suggested' ? await suggested() : sub === 'layers' ? groups(r.layers, 'layer') : sub === 'modules' ? groups(r.modules, 'module') : filesList(r);
  // like the other views: the explanation (behind ?), the tabs, then the tab's content
  host.replaceChildren(h('p.view-intro.small', 'How well the code is tested: coverage, how tests spread over layers and modules, and every test with what it checks. Click a test to open it; tests without a description can be described with AI.'), tabs, body);
}

/** The summary card: the main numbers, each with its ⓘ. */
function summary(r: TestReportIpc): HTMLElement {
  const t = r.totals;
  /** One number with its label and tip; `bad` colours it. */
  const stat = (v: string, label: string, tip: string, bad?: boolean) => h('div.t-stat' + (bad ? '.bad' : ''), h('b', v), h('span', label, info(tip)));
  return h('div.card.t-summary',
    stat(t.coverage == null ? '—' : `${t.coverage}%`, t.coverage == null ? 'coverage (no report)' : 'line coverage', 'test-coverage', t.coverage != null && t.coverage < 60),
    stat(pct(t.testedFiles, t.sourceFiles), `files tested (${t.testedFiles}/${t.sourceFiles})`, 'tested-files', t.sourceFiles > 0 && t.testedFiles / t.sourceFiles < 0.5),
    stat(String(t.cases), `test cases in ${plural(t.testFiles, 'file')}`, 'test-cases'),
    stat(pct(t.documented, t.cases), `described (${t.documented}/${t.cases})`, 'test-docs', t.cases > 0 && t.documented / t.cases < 0.5),
    stat(String(t.noAssert), 'without assertions', 'no-assert', t.noAssert > 0),
    stat(t.codeLoc ? (t.testLoc / t.codeLoc).toFixed(2) : '—', 'test : code lines', 'test-ratio'));
}

/** Overview: what to look at (quality notes) and the most complex untested files. With Write tests for the project and for each untested file. With the describe box and Run with AI. */
function overview(r: TestReportIpc): HTMLElement {
  const t = r.totals;
  const notes: [boolean, string][] = [
    [t.coverage != null, t.coverage == null ? 'No coverage report: run your tests with coverage and set it in Settings ▸ Indexing to see line coverage.' : `${t.coverage}% of the lines in ${plural(t.coverageFiles, 'file')} run in tests.`],
    [t.sourceFiles === 0 || t.testedFiles / t.sourceFiles >= 0.7, `${t.sourceFiles - t.testedFiles} of ${plural(t.sourceFiles, 'source file')} have no test that imports or calls them.`],
    [t.cases === 0 || t.documented / t.cases >= 0.7, `${t.cases - t.documented} test case${t.cases - t.documented === 1 ? '' : 's'} without a description (a doc comment saying what it checks).`],
    [t.noAssert === 0, t.noAssert ? `${plural(t.noAssert, 'test case')} make${t.noAssert === 1 ? 's' : ''} no assertion: they pass whatever the code does.` : 'Every test case makes at least one assertion.'],
  ];
  const untested = [...r.modules].flatMap((g) => g.untested.slice(0, 3)).slice(0, 10);
  return h('div.t-body',
    describeBox(),
    h('div.t-run-row', h('span.small.muted', icon('play'), ' Run with AI:'),
      h('button.tiny', { title: 'The assistant finds the tests your uncommitted changes reach, runs them and explains failures', onclick: () => runWithAi('changes') }, 'What my changes affect'),
      h('button.tiny', { title: 'The tests of the selected file or folder', onclick: () => runWithAi('selection') }, 'The selection'),
      h('button.tiny', { title: 'Every test, module by module', onclick: () => runWithAi('all') }, 'All tests')),
    h('ul.t-notes', ...notes.map(([ok, text]) => h('li' + (ok ? '.ok' : '.warn'), icon(ok ? 'check2' : 'sev-warning'), h('span', text)))),
    h('div.t-ai-row',
      h('button.tiny.primary.t-write-all', { title: 'Ask the assistant to write tests for the untested code, module by module, business rules first (inline docs, requirements, docs wiki)', onclick: () => writeTests([], 'the project') }, icon('sparkle'), t.cases ? 'Write tests for untested code' : 'Set up tests and write the first ones'),
      ...(t.cases > t.documented ? [h('button.tiny.t-doc-all', { onclick: () => { void documentAll(); } }, icon('edit'), `Describe ${plural(t.cases - t.documented, 'test case')}`)] : [])),
    ...(untested.length ? [h('div.sec-label', 'Untested files, most complex first', info('', 'Source files no test imports or calls, ordered by complexity: the riskiest to change without tests.')),
      h('ul.t-files', ...untested.map((f) => h('li.t-untested', h('button.list-row', { title: 'Show it on the graph and open it', onclick: () => go(f) }, icon('file'), h('span.mono.grow', f)), writeBtn([f], f))))] : []));
}

/** "Describe what you want to test": write the tests, or let the assistant suggest scenarios to pick from. */
export function describeBox(): HTMLElement {
  const ta = h('textarea.t-describe-input#testsDescribe', { rows: 2, placeholder: 'Describe what you want to test… e.g. "free shipping applies above $50 after discounts"', spellcheck: 'true' }) as HTMLTextAreaElement;
  /** The description, or a hint when it is empty. */
  const text = () => { const t = ta.value.trim(); if (!t) toast('Describe what to test first'); return t; };
  return h('div.t-describe-box', ta, h('div.t-describe-acts',
    h('button.tiny', { title: 'The assistant suggests test scenarios for it; you pick which to add (Suggested tab)', onclick: () => { const t = text(); if (t) void suggestAi(t); } }, icon('wand'), 'Suggest scenarios'),
    h('button.tiny.primary', { title: 'The assistant writes the tests for it right away', onclick: () => { const t = text(); if (t) writeTests([], t, { focus: t }); } }, icon('sparkle'), 'Write tests')));
}

// ------------------------------------------------------------ Suggested: tests the repository is missing

let disc: TestDiscoveryIpc | null = null;
let discFor: unknown = null;
let asking: string | null = null;
const picked = new Set<string>();
/** Where each kind of suggestion comes from, as a group title and a tooltip. */
const SOURCES: [TestCandidateIpc['source'], string, string][] = [
  ['requirements', 'Requirements nothing verifies', 'EARS rows ("The system shall …") whose Verified-by column is empty'],
  ['docs', 'Behaviour the docs promise', 'Errors (@throws) and examples the docstrings document, on code no test touches'],
  ['ai', 'From the assistant', 'Scenarios the assistant found in the docs, requirements, wiki and code — each checked against the index'],
  ['entry', 'Entry points', 'HTTP routes and message handlers no test calls'],
  ['complexity', 'Complex code without tests', 'The most complex functions of untested files: each path is a case'],
  ['history', 'Bug-prone code', 'Untested files that fixes touched most in the last year: regression tests'],
];

/** The discovered tests of the open index (loaded once per index). */
async function loadDiscovery(force = false): Promise<TestDiscoveryIpc | null> {
  if (!state.root) return null;
  if (!force && disc && discFor === state.base) return disc;
  try { disc = await window.atlas.testsDiscover(state.root); discFor = state.base; } catch (e) { toast(errText(e), 'error'); return null; }
  return disc;
}

/** Ask the assistant for scenarios (on a topic, or the repository's gaps), then show them under Suggested. */
export async function suggestAi(focus = ''): Promise<void> {
  if (!state.root || asking != null) return;
  if (!aiReady()) { toast('Set up an AI provider in Settings ▸ AI assistant'); void actions.openSettings('ai'); return; }
  asking = focus;
  sub = 'suggested';
  void render();
  toast(focus ? 'The assistant is finding scenarios for it…' : 'The assistant is reading the docs, requirements, wiki and code for missing tests…', 'info', 8000);
  try {
    const before = new Set((disc ? disc.candidates : []).map((c) => c.id));
    disc = await window.atlas.testsDiscoverAsk(state.root, focus || undefined);
    discFor = state.base;
    const added = disc.candidates.filter((c) => c.source === 'ai' && !before.has(c.id));
    for (const c of added) picked.add(c.id);
    toast(added.length ? `The assistant suggested ${plural(added.length, 'scenario')} — selected under "From the assistant"` : 'The assistant found no scenario that passed the checks', added.length ? 'info' : 'error');
  } catch (e) { toast(errText(e), 'error'); }
  asking = null;
  void render();
}

/** Write a test for each picked scenario (one chat, test code only). */
function addPicked(): void {
  const list = (disc ? disc.candidates : []).filter((c) => picked.has(c.id));
  if (!list.length) { toast('Select the tests to add first'); return; }
  const files = [...new Set(list.map((c) => c.target.file))];
  writeTests(files, plural(list.length, 'scenario'), { scenarios: list.map((c) => ({ title: c.title, target: c.target.symbol || c.target.file, given: c.scenario && c.scenario.given, when: c.scenario && c.scenario.when, then: c.scenario && c.scenario.then, why: c.why })) });
}

/** Skip candidates (remembered for this repository in your user data). */
async function skipCands(ids: string[], reset = false): Promise<void> {
  if (!state.root) return;
  await window.atlas.testsSkip(state.root, ids, reset);
  for (const id of ids) picked.delete(id);
  await loadDiscovery(true);
  void render();
}

/** The Suggested tab: describe a test, ask the assistant, and the discovered tests grouped by where they come from — pick and add. */
async function suggested(): Promise<HTMLElement> {
  const d = await loadDiscovery();
  const box = h('div.t-body', describeBox());
  const cands = d ? d.candidates : [];
  box.append(h('div.t-sug-bar',
    h('button.tiny.primary#testsAddPicked', { disabled: !picked.size, title: 'The assistant writes a test for each selected scenario (one chat; every edit can be reviewed and reverted)', onclick: addPicked }, icon('sparkle'), `Add selected tests (${[...picked].filter((id) => cands.some((c) => c.id === id)).length})`),
    h('button.tiny#testsAskAi', { disabled: asking != null, title: 'The assistant reads the docs, requirements, wiki and code and suggests missing scenarios; each is checked before it is listed', onclick: () => { void suggestAi(); } }, icon('wand'), asking != null ? 'Thinking…' : 'Suggest scenarios with AI'),
    d && d.skipped ? h('button.link.small', { onclick: () => { void skipCands([], true); } }, `Show ${d.skipped} skipped`) : null));
  if (!cands.length) { box.append(h('div.dnote', icon('check2'), h('div', 'Nothing found from the requirements, docs, complexity, history or entry points. Describe what to test above, or ask the assistant.'))); return box; }
  for (const [src, label, tip] of SOURCES) {
    const list = cands.filter((c) => c.source === src);
    if (!list.length) continue;
    const all = list.every((c) => picked.has(c.id));
    const head = h('div.t-sug-head',
      h('label.t-sug-all', h('input', { type: 'checkbox', checked: all, onchange: (e: Event) => { for (const c of list) { if ((e.target as HTMLInputElement).checked) picked.add(c.id); else picked.delete(c.id); } void render(); } }), h('b', label)),
      h('span.count', String(list.length)), info('', `${label}\n${tip}`));
    box.append(h('div.t-sug-group', head, h('ul.t-sug-list', ...list.map((c) => candRow(c)))));
  }
  return box;
}

/** One suggested test: pick it, its title and priority, the scenario, why, the code it tests, Skip. */
function candRow(c: TestCandidateIpc): HTMLElement {
  const sc = c.scenario;
  const scen = sc && (sc.given || sc.when || sc.then) ? h('div.t-scen', ...([['Given', sc.given], ['When', sc.when], ['Then', sc.then]] as [string, string | undefined][]).filter(([, v]) => v).map(([k, v]) => h('span', h('b', k), ' ', v!))) : null;
  return h('li.t-sug' + (picked.has(c.id) ? '.on' : ''), { 'data-cand': c.id },
    h('input', { type: 'checkbox', checked: picked.has(c.id), 'aria-label': 'Add this test', onchange: (e: Event) => { if ((e.target as HTMLInputElement).checked) picked.add(c.id); else picked.delete(c.id); void render(); } }),
    h('div.t-sug-body',
      h('div.t-sug-title', h('span', c.title), h('span.t-prio.' + c.priority, c.priority)),
      scen,
      h('div.small.muted', c.why),
      h('div.t-sug-foot',
        h('button.link.mono.small', { title: 'Open it', onclick: () => go(c.target.file) }, c.target.symbol ? c.target.symbol.replace(/^.*\//, '') : c.target.file),
        ...(c.cites || []).slice(0, 1).map((x) => h('button.link.small', { title: x.text, onclick: () => { void openFile(x.file, x.line); } }, `${x.file.split('/').pop()}${x.line ? ':' + x.line : ''}`)),
        h('span.grow'),
        h('button.link.small.t-skip', { title: 'Hide it for this repository (kept in your user data)', onclick: () => { void skipCands([c.id]); } }, 'Skip'))));
}

/** Show the Suggested tab (and discover again). */
export function showSuggested(): void { sub = 'suggested'; disc = null; workbench.showView('tests'); void render(); }

/** Show a file on the graph and open it in the editor (at a line). */
function go(file: string, line?: number): void {
  if (state.model && state.model.get(file)) actions.reveal(file);
  void openFile(file, line);
}

/** By layer / by module: one row per group with files tested, cases and coverage; open a row for its untested files. Untested files offer Write tests, the group Write tests for N. */
function groups(list: TestGroupIpc[], what: 'layer' | 'module'): HTMLElement {
  if (!list.length) return h('div.t-body', h('div.dnote', icon('layers'), h('div', what === 'layer' ? 'No layers defined. Define them in Design ▸ Config (design.yml) to see tests per layer.' : 'No source files.')));
  return h('div.t-body', h('ul.t-groups', ...list.map((g) => {
    const share = g.sourceFiles ? g.tested / g.sourceFiles : 0;
    const det = h('details.t-group',
      h('summary',
        h('span.t-gname', g.name),
        h('span.t-gbar', { title: `${g.tested} of ${g.sourceFiles} files tested` }, h('span', { class: share >= 0.7 ? 'good' : share >= 0.4 ? 'mid' : 'low', style: { width: `${Math.round(share * 100)}%` } })),
        h('span.t-gnum', `${g.tested}/${g.sourceFiles}`),
        h('span.t-gmeta', `${plural(g.cases, 'case')}${g.coverage != null ? ` · ${g.coverage}%` : ''}`)),
      g.untested.length ? h('div.t-gsub', h('div.t-gsub-head', h('span.small.muted', 'Not tested:'), writeBtn(g.untested, `${what} ${g.name}`, `Write tests for ${g.untested.length}`)),
        h('ul.t-files', ...g.untested.map((f) => h('li.t-untested', h('button.list-row', { onclick: () => go(f) }, icon('file'), h('span.mono.grow', f)), writeBtn([f], f))))) : h('div.small.muted.t-gsub', 'Every file here is tested.'));
    return h('li', det);
  })));
}

/** Test files: each with its cases and their descriptions; a filter on file names, test names and descriptions. */
function filesList(r: TestReportIpc): HTMLElement {
  const host = h('div.t-tfiles-host', fileRows(r, query));
  const input = h('input#testsFilter', { type: 'search', placeholder: 'Filter tests by file, name or description…', value: query, oninput: (e: Event) => { query = (e.target as HTMLInputElement).value; host.replaceChildren(fileRows(r, query)); } });
  return h('div.t-body', input, host);
}

/** The test file rows matching a filter. */
function fileRows(r: TestReportIpc, q: string): HTMLElement {
  const ql = q.trim().toLowerCase();
  const withCases = r.files.filter((f) => f.cases.length);
  const helpers = r.files.length - withCases.length;
  const list = withCases.filter((f) => !ql || f.file.toLowerCase().includes(ql) || f.cases.some((c) => c.name.toLowerCase().includes(ql) || (c.doc || '').toLowerCase().includes(ql)));
  return h('div', h('ul.t-tfiles#testFileList', ...list.map((f) => h('li', testFileBlock(f, ql))), ...(list.length ? [] : [h('li.muted.small', { style: { padding: '8px 10px' } }, 'No test matches.')])),
    helpers ? h('div.small.muted', { style: { marginTop: '6px' } }, `${plural(helpers, 'file')} under test folders hold no test cases (helpers, fixtures).`) : null);
}

/** One test file: name, case count, what it covers; open it for its cases with their descriptions. Undescribed cases offer Describe with AI, the file Describe N with AI. With ▶ Run (the project's runner). */
export function testFileBlock(f: TestFileIpc, q = ''): HTMLElement {
  const cases = f.cases.filter((c) => !q || f.file.toLowerCase().includes(q) || c.name.toLowerCase().includes(q) || (c.doc || '').toLowerCase().includes(q));
  const real = f.cases.filter((c) => !c.suite);
  const undocumented = real.filter((c) => !c.doc).length;
  const det = h('details.t-file', { open: openFiles.has(f.file) || !!q, ontoggle: (e: Event) => { if ((e.target as HTMLDetailsElement).open) openFiles.add(f.file); else openFiles.delete(f.file); } },
    h('summary', { title: f.file }, icon('file'), h('span.mono.grow', f.file), undocumented ? h('span.t-undoc', { 'data-tip': `${undocumented} of its ${real.length} cases have no description` }, `${undocumented} undescribed`) : null, h('span.count', String(real.length))),
    f.covers.length ? h('div.t-covers.small', 'Tests ', ...f.covers.slice(0, 6).flatMap((c, i) => [i ? ', ' : '', h('button.link.mono', { onclick: () => go(c) }, c.split('/').pop()!)]), f.covers.length > 6 ? ` and ${f.covers.length - 6} more` : '') : null,
    h('div.t-file-acts',
      (() => { const out = h('div.t-run-out'); out.hidden = true; const b = h('button.tiny.t-run-file', { title: 'Run this test file with the project\'s test runner (no AI)', onclick: (e: Event) => { void runFile(f.file, out, e.currentTarget as HTMLButtonElement); } }, icon('play'), 'Run') as HTMLButtonElement; return h('div.t-run-wrap', b, out); })(),
      undocumented ? h('button.tiny.t-describe-file', { title: `Ask the assistant to add a doc comment above each of the ${undocumented} undescribed cases (test code unchanged)`, onclick: () => { void documentAll([f]); } }, icon('sparkle'), `Describe ${undocumented} with AI`) : null),
    h('ul.t-cases', ...cases.map((c) => h('li.t-case' + (c.suite ? '.suite' : '') + (c.doc ? '' : '.nodoc'),
      h('button.t-case-row', { title: `Open ${f.file}:${c.line}`, onclick: () => { void openFile(f.file, c.line); } },
        h('span.t-case-name', c.suite ? h('b', c.name) : c.name),
        !c.suite ? h('span.t-asserts' + (c.assertions ? '' : '.none'), { 'data-tip': c.assertions ? `${plural(c.assertions, 'assertion')}` : 'No assertion: it passes whatever the code does' }, c.assertions ? `${c.assertions}✓` : 'no assert') : null),
      !c.suite ? h('div.t-case-doc', c.doc || h('span.t-nodoc', h('span.muted', 'No description yet.'),
        h('button.link.t-describe', { title: 'Ask the assistant to add a doc comment saying what this test checks (test code unchanged)', onclick: () => { void documentAll([{ ...f, cases: [c] }]); } }, icon('sparkle'), 'Describe with AI'))) : null))));
  return det;
}

/** The Inspector's Tests section: for a test file its cases with descriptions; for a source file the tests that test it. An untested file offers Write tests with AI. */
export async function inspectorSection(id: string): Promise<void> {
  const box = document.getElementById('testsBox');
  const n = state.model && state.model.get(id);
  if (!box || !n || !n.path || (n.kind !== 'file' && n.kind !== 'test' && n.kind !== 'dir')) return;
  const r = await load();
  if (!r || !document.getElementById('testsBox') || state.selected !== id && state.container !== id) return;
  const sec = h('div.sec.t-insp', h('h4', 'Tests', info('test-cases')));
  if (n.test) {
    const f = r.files.find((x) => x.file === n.path);
    if (!f) return;
    sec.appendChild(h('ul.t-ins-list', h('li', testFileBlock(f, n.kind === 'test' ? n.name.toLowerCase() : ''))));
    (sec.querySelector('details.t-file') as HTMLDetailsElement | null)?.setAttribute('open', '');
  } else if (n.kind === 'file') {
    const tfiles = (r.testedBy[n.path] || []).map((p) => r.files.find((x) => x.file === p)).filter((x): x is TestFileIpc => !!x);
    if (!tfiles.length) sec.appendChild(h('div.t-none', h('span.small.warn', 'No test imports or calls this file.'), writeBtn([n.path], n.path, 'Write tests with AI')));
    else sec.append(h('ul.t-ins-list', ...tfiles.map((f) => h('li', testFileBlock(f)))), h('div.t-more', writeBtn([n.path], n.path, 'Add tests for what is not covered')));
  } else {
    const g = r.modules.find((x) => x.name === n.path) || r.layers.find((x) => x.name === n.name);
    const under = r.files.filter((f) => f.covers.some((c) => c.startsWith(n.path + '/')) || f.file.startsWith(n.path + '/'));
    if (!under.length && !g) return;
    sec.appendChild(h('div.small', `${plural(under.length, 'test file')} with ${plural(under.reduce((s, f) => s + f.cases.filter((c) => !c.suite).length, 0), 'case')} test code here.`, ' ', h('button.link', { onclick: () => { sub = 'files'; query = n.path!; workbench.showView('tests'); } }, 'Show them')));
  }
  box.replaceChildren(sec);
}

/** Forget the report (a new index was loaded). The discovered tests too. */
export function reset(): void { report = null; reportFor = null; disc = null; if (workbench.currentView() === 'tests') void render(); }

/** Show the Tests view on a tab. */
export function show(s?: Sub): void { if (s) sub = s; workbench.showView('tests'); }
