/*
 * Code Atlas renderer — "Set up this repository": an optional, step-by-step flow over what makes a repository easy
 * to work in with Code Atlas.
 *
 *   1 Inline docs       coverage of folders, files and symbols; document everything missing
 *   2 Docs wiki         is there a wiki, is it current; generate or update it
 *   3 Rules             discover rules and limits from the code, docs and history; turn the team's own rules
 *                       (plain words) into checked rules with the assistant
 *   4 Tests & coverage  test cases, files tested, coverage report; write tests or set them up
 *   5 Done              what was set, and how to come back
 *
 * It opens once per repository (Settings ▸ setupSeen / setupPrompt) and any time from the project menu or the
 * command "Set Up Repository…". Every step can be skipped; actions run in the views and chats they always use.
 */
import { t } from './i18n.js';
import { h, plural, toast } from './util.js';
import { icon, type IconName } from './icons.js';
import { info } from './glossary.js';
import { state, actions, aiReady } from './context.js';
import * as workbench from './workbench.js';
import { docsCoverage } from '../../shared/aggregate.js';

/** The steps of the flow. */
type Step = 'docs' | 'wiki' | 'rules' | 'tests' | 'done';
const STEPS: [Step, string, IconName][] = [['docs', 'Inline docs', 'edit'], ['wiki', 'Docs wiki', 'book'], ['rules', 'Rules', 'rules'], ['tests', 'Tests & coverage', 'check2'], ['done', 'Done', 'sparkle']];

/** What the flow calls in the other modules (set by the app, to keep this module free of import cycles). */
export const hooks: {
  documentEverything?: () => void; wikiRun?: (a: 'init' | 'update') => void; writeBehaviour?: () => void; writeAiContext?: () => void; showRulesSuggested?: () => void;
  askRules?: (focus: string) => Promise<void>; writeTests?: (setup: boolean) => void; tests?: () => Promise<{ cases: number; files: number; tested: number; sources: number; coverage: number | null } | null>;
} = {};

let at = 0;
let done = new Set<Step>();

/** Open the flow (on a step). */
export function open(step?: Step): void {
  if (!state.base || !state.root) { toast('Open a repository first', 'error'); return; }
  at = step ? Math.max(0, STEPS.findIndex((s) => s[0] === step)) : 0;
  done = new Set();
  let dlg = document.getElementById('setupDialog') as HTMLDialogElement | null;
  if (!dlg) { dlg = h('dialog.setup#setupDialog', { 'aria-label': 'Set up this repository' }) as HTMLDialogElement; document.body.appendChild(dlg); }
  void render();
  if (!dlg.open) dlg.showModal();
  void markSeen();
}

/** Offer the flow once for a repository opened for the first time (not for workspaces, not when turned off). */
export function maybeOffer(): void {
  const s = state.settings;
  if (!state.root || state.root.startsWith('workspace:') || !state.base || s.setupPrompt === false) return;
  if ((s.setupSeen || []).includes(state.root)) return;
  open();
}

/** Remember that this repository's flow was shown. */
async function markSeen(): Promise<void> {
  const root = state.root;
  if (!root) return;
  const seen = state.settings.setupSeen || [];
  if (seen.includes(root)) return;
  state.settings = await window.atlas.setSettings({ setupSeen: [...seen, root].slice(-200) });
}

/** Close the flow. */
function close(): void { (document.getElementById('setupDialog') as HTMLDialogElement | null)?.close(); }

/** Go to a step. */
function go(i: number): void { at = Math.max(0, Math.min(STEPS.length - 1, i)); void render(); }

/** Render the dialog: the step rail on the left, the current step on the right, Back / Skip / Next at the bottom. */
async function render(): Promise<void> {
  const dlg = document.getElementById('setupDialog');
  if (!dlg) return;
  const name = state.root ? state.root.split(/[\\/]/).pop() : '';
  const [step, title] = STEPS[at];
  const body = await stepBody(step);
  dlg.replaceChildren(h('div.setup-wrap',
    h('aside.setup-rail',
      h('div.setup-brand', icon('settings'), h('div', h('div.setup-kicker', 'Set up'), h('div.setup-repo', name || 'this repository'))),
      h('ol.setup-steps', ...STEPS.map(([k, t, ic], i) => h('li' + (i === at ? '.on' : '') + (done.has(k) ? '.ok' : ''),
        h('button', { onclick: () => go(i), 'aria-current': i === at ? 'step' : 'false' }, h('span.setup-dot', done.has(k) ? icon('check2') : i < STEPS.length - 1 ? String(i + 1) : icon(ic)), h('span', t))))),
      h('div.setup-rail-foot.small.muted', 'Optional: skip any step. Reopen it from the project menu or "Set Up Repository…".')),
    h('section.setup-main',
      h('header.setup-head', h('div.setup-step-n', at < STEPS.length - 1 ? `Step ${at + 1} of ${STEPS.length - 1}` : 'All set'), h('h2', title), h('button.ibtn.setup-x', { title: 'Close (set up later)', 'aria-label': 'Close', onclick: close }, icon('x'))),
      h('div.setup-body', body),
      h('footer.setup-foot',
        h('button', { disabled: at === 0, onclick: () => go(at - 1) }, 'Back'),
        h('span.grow'),
        at < STEPS.length - 1 ? h('button.ghost', { onclick: () => go(at + 1) }, 'Skip') : null,
        at < STEPS.length - 1 ? h('button.primary', { onclick: () => { done.add(step); go(at + 1); } }, at === STEPS.length - 2 ? 'Finish' : 'Next') : h('button.primary', { onclick: close }, 'Close')))));
}

/** A status line: a value, a label and whether it is fine. */
const status = (ok: boolean | null, value: string, label: string, tip?: string) => h('div.setup-stat' + (ok === true ? '.ok' : ok === false ? '.warn' : ''), h('b', value), h('span', label, tip ? info(tip) : null));
/** An action card: icon, title, what it does, and a button. */
const action = (ic: IconName, title: string, desc: string, btn: string, run: () => void, primary = false) =>
  h('div.setup-action', h('span.setup-aico', icon(ic)), h('div.setup-atext', h('b', title), h('span.small.muted', desc)), h('button.tiny' + (primary ? '.primary' : ''), { onclick: run }, btn));
/** A note when the assistant is needed and not set up. */
const aiNote = () => aiReady() ? null : h('div.setup-note', icon('sparkle'), h('span', 'These use the AI assistant. ', h('button.link', { onclick: () => { close(); void actions.openSettings('ai'); } }, 'Set up AI')), ' — or skip for now.');

/** The content of one step. The Docs wiki step also offers the behaviour docs and the AI context files. */
async function stepBody(step: Step): Promise<HTMLElement> {
  const box = h('div.setup-step');
  if (step === 'docs') {
    const cov = docsCoverage(state.base!.nodes);
    const gaps = (state.base!.findings || []).filter((f) => f.category === 'docs').length;
    box.append(
      h('p.setup-why', 'Docstrings, file headers and folder READMEs explain what each part is for. The assistant, the hover cards, the Inspector and the tests all read them.'),
      h('div.setup-stats', ...cov.map((c) => status(c.total ? c.have / c.total >= 0.8 : null, c.total ? `${Math.round((100 * c.have) / c.total)}%` : '—', `${c.level} documented (${c.have}/${c.total})`)), status(gaps === 0, String(gaps), 'missing docs the rules flag')),
      aiNote() || '',
      action('sparkle', 'Document everything missing', 'Folders, then files, then symbols, in batches. Every edit can be reviewed and reverted.', gaps ? `Document ${gaps}` : 'Nothing missing', () => { if (gaps && hooks.documentEverything) hooks.documentEverything(); }, !!gaps),
      action('book', 'Open the Docs view', 'See coverage and the most undocumented folders, and document one folder at a time.', 'Open', () => { close(); workbench.showView('wiki'); }));
  } else if (step === 'wiki') {
    let st = { exists: false, pages: 0, sources: 0, stale: [] as unknown[] };
    try { st = await window.atlas.wikiStatus(state.root!); } catch { /* no wiki */ }
    box.append(
      h('p.setup-why', 'The docs wiki explains the repository in pages — architecture, features, business rules — written from the code and its inline docs, following the wiki brief (INSTRUCTIONS.md in the wiki folder). With the Code Atlas brief it also keeps the behaviour docs. The assistant uses them to answer questions, change code and write tests.'),
      h('div.setup-stats', status(st.exists, st.exists ? plural(st.pages, 'page') : 'none', st.exists ? `citing ${plural(st.sources, 'source file')}` : 'no wiki yet'), status(st.exists ? st.stale.length === 0 : null, String(st.stale.length), 'pages out of date')),
      aiNote() || '',
      st.exists
        ? action('refresh', 'Update the wiki', 'Refresh only the pages whose source files changed.', 'Update', () => { close(); if (hooks.wikiRun) hooks.wikiRun('update'); }, st.stale.length > 0)
        : action('sparkle', 'Generate the wiki', 'The assistant plans the pages and writes them from the code; you review them in the Docs view.', 'Generate', () => { close(); if (hooks.wikiRun) hooks.wikiRun('init'); }, true),
      action('check2', t('Write the behaviour docs'), 'Business logic, terms (domains and cross-repo terms), C4 levels 1 and 2, requirements (EARS) and app flows per domain, in the wiki\'s behaviour folder — the business context the assistant reads before changing code.', t('Write'), () => { close(); if (hooks.writeBehaviour) hooks.writeBehaviour(); }, !st.exists),
      action('sparkle', t('Set up the AI context files'), 'Adds a Code Atlas section to AGENTS.md (and CLAUDE.md, GEMINI.md, Copilot instructions when present): read the behaviour docs before changing behaviour and keep them, the wiki and the inline docs in sync.', t('Set up'), () => { if (hooks.writeAiContext) hooks.writeAiContext(); }));
  } else if (step === 'rules') {
    const ta = h('textarea.setup-rules#setupRules', { rows: 4, placeholder: 'One per line, in plain words — e.g.\nThe UI never imports the database layer.\nMoney is always handled in integer cents.\nEvery API handler checks the session first.', spellcheck: 'true' }) as HTMLTextAreaElement;
    box.append(
      h('p.setup-why', 'Rules keep the code the way the team wants it. Code Atlas suggests rules and limits from your code, docs and history — each with evidence — and can turn your own rules into checked ones.'),
      action('wand', 'Discover rules and limits', 'Limits calibrated on this code, conventions it already follows, rules your docs state, and standards packs for your stack. Nothing changes until you adopt one.', 'Discover', () => { close(); if (hooks.showRulesSuggested) hooks.showRulesSuggested(); }, true),
      h('div.setup-field', h('label', { for: 'setupRules' }, h('b', 'Any rules this repository should follow?'), h('span.small.muted', ' The assistant writes a checked rule for each (it must flag its bad example and not its good one); they appear under Rules ▸ Suggested to adopt.')), ta,
        h('div.setup-field-acts', aiNote() || '', h('button.tiny.primary', { onclick: async (e: Event) => {
          const text = ta.value.trim();
          if (!text) { toast('Write a rule first'); return; }
          if (!aiReady()) { toast('Set up an AI provider in Settings ▸ AI assistant'); return; }
          const b = e.currentTarget as HTMLButtonElement; b.disabled = true; b.textContent = 'Writing rules…';
          if (hooks.askRules) await hooks.askRules(text);
          b.disabled = false; b.textContent = 'Turn into rules with AI';
          done.add('rules');
        } }, 'Turn into rules with AI'))));
  } else if (step === 'tests') {
    const t = hooks.tests ? await hooks.tests() : null;
    const cov = state.settings.coverageFile || '';
    const input = h('input.setup-cov', { value: cov, placeholder: 'auto (e.g. coverage/lcov.info)', spellcheck: 'false' }) as HTMLInputElement;
    box.append(
      h('p.setup-why', 'Tests that check the business rules let you change code safely. Code Atlas shows coverage and how tests spread over layers and modules; the assistant writes tests from the docs, the wiki and the requirements.'),
      t ? h('div.setup-stats',
        status(t.cases > 0, String(t.cases), `test cases in ${plural(t.files, 'file')}`, 'test-cases'),
        status(t.sources ? t.tested / t.sources >= 0.7 : null, t.sources ? `${Math.round((100 * t.tested) / t.sources)}%` : '—', `files tested (${t.tested}/${t.sources})`, 'tested-files'),
        status(t.coverage == null ? null : t.coverage >= 70, t.coverage == null ? '—' : `${t.coverage}%`, t.coverage == null ? 'coverage: no report yet' : 'line coverage', 'test-coverage')) : '',
      aiNote() || '',
      t && t.cases === 0
        ? action('sparkle', 'Set up tests', 'The assistant picks the standard runner for your stack, adds the minimal setup and writes the first tests for the business logic.', 'Set up tests', () => { close(); if (hooks.writeTests) hooks.writeTests(true); }, true)
        : action('sparkle', 'Write tests for untested code', 'Module by module, business rules first, from the inline docs, the requirements and the docs wiki. Every edit can be reviewed and reverted.', 'Write tests', () => { close(); if (hooks.writeTests) hooks.writeTests(false); }, true),
      h('div.setup-field', h('label', h('b', 'Coverage report'), h('span.small.muted', ' Run your tests with coverage (lcov, Istanbul, Cobertura, coverage.py, JaCoCo, Go) and point to the report — or leave it on auto.')),
        h('div.setup-inline', input, h('button.tiny', { onclick: async () => { state.settings = await window.atlas.setSettings({ coverageFile: input.value.trim() }); toast('Coverage report saved — re-index to read it'); done.add('tests'); } }, 'Save'))),
      action('check2', 'Open the Tests view', 'Coverage, tests per layer and module, and every test with what it checks.', 'Open', () => { close(); workbench.showView('tests'); }));
  } else {
    box.append(
      h('div.setup-done', icon('sparkle'), h('div', h('h3', done.size ? `${plural(done.size, 'step')} reviewed` : 'You can do these any time'), h('p.small.muted', 'Docs, the wiki, rules and tests each have their own view in the activity bar. Reopen this setup from the project menu (top left) or the command "Set Up Repository…".'))),
      h('ul.setup-summary', ...STEPS.slice(0, -1).map(([k, t]) => h('li' + (done.has(k) ? '.ok' : ''), icon(done.has(k) ? 'check2' : 'skip'), h('span', t), h('button.link.small', { onclick: () => go(STEPS.findIndex((s) => s[0] === k)) }, done.has(k) ? 'Open again' : 'Do it now')))),
      h('label.setup-again.small', h('input', { type: 'checkbox', checked: state.settings.setupPrompt !== false, onchange: async (e: Event) => { state.settings = await window.atlas.setSettings({ setupPrompt: (e.target as HTMLInputElement).checked }); } }), ' Offer this setup when I open a new repository'));
  }
  return box;
}
