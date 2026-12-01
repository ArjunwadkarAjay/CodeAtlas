/*
 * Code Atlas renderer — Patterns tab (ast-grep):
 *   search by pattern or YAML rule, see matches on the graph, preview a
 *   rewrite as diffs and apply it, test rules against a snippet, and inspect
 *   the syntax tree when writing a rule.
 */
import { $, h, diffHtml, toast, plural, askText } from './util.js';
import { state, actions, aiReady } from './context.js';
import { openFile } from './dock.js';
import { select as selectTab } from './dock.js';
import type { PatternResultIpc, QueryDraftIpc } from '../../shared/ipc.js';

let last: PatternResultIpc | null = null;
let mode: 'pattern' | 'rule' = 'pattern';

const RULE_TEMPLATE = `id: my-rule
language: TypeScript
severity: warning
message: "Explain the problem with $X"
rule:
  pattern: console.log($X)
fix: logger.debug($X)
# metadata:
#   codeatlas: { kind: relation, relation: emits_event, target: $X }
`;

/** Read the query from the editor. */
function query() {
  const lang = ($('#patLang') as HTMLSelectElement).value;
  const text = ($('#patInput') as HTMLTextAreaElement).value;
  const rewrite = ($('#patRewrite') as HTMLInputElement).value;
  const scope = ($('#patScope') as HTMLInputElement).value.trim();
  return {
    pattern: mode === 'pattern' ? text : undefined,
    rule: mode === 'rule' ? text : undefined,
    lang: lang || undefined,
    rewrite: rewrite.trim() ? rewrite : undefined,
    paths: scope ? scope.split(/[\s,]+/).filter(Boolean) : undefined,
  };
}

/** Innermost graph node at file:line (falls back to the file). */
function nodeAt(file: string, line: number): string | null {
  const model = state.model;
  if (!model) return null;
  let best: { id: string; span: number } | null = null;
  for (const n of model.nodes.values()) {
    if (n.path !== file || n.kind === 'file' || !n.line) continue;
    const end = n.endLine || n.line;
    if (n.line <= line && end >= line && (!best || end - n.line < best.span)) best = { id: n.id, span: end - n.line };
  }
  return best ? best.id : model.get(file) ? file : null;
}

/** Render a search result with its rewrites and matches. */
function render(res: PatternResultIpc): void {
  const out = $('#patResults');
  out.textContent = '';
  const head = h('div.pat-head',
    h('b', plural(res.matches.length, 'match')), ` in ${plural(res.files, 'file')} (${res.scanned} scanned)`,
    res.truncated ? h('span.badge.n', 'truncated') : null);
  out.appendChild(head);
  for (const e of res.errors.slice(0, 3)) out.appendChild(h('div.warn', e));
  if (res.rewrites && res.rewrites.length) {
    const box = h('div.sec', h('h4', `Rewrite preview · ${plural(res.rewrites.length, 'file')}`,
      res.applied ? h('span.status-tag.status-added', 'applied') : h('button.tiny.primary', { onclick: () => { void apply(); } }, 'Apply rewrite')));
    for (const w of res.rewrites) {
      box.appendChild(h('details', { open: res.rewrites.length <= 3 ? true : null },
        h('summary', h('span.mono', w.file), ` · ${plural(w.edits, 'edit')}`),
        h('pre.diff.code-diff', { html: diffHtml(w.diff) })));
    }
    out.appendChild(box);
  }
  const byFile = new Map<string, typeof res.matches>();
  for (const m of res.matches) { if (!byFile.has(m.file)) byFile.set(m.file, []); byFile.get(m.file)!.push(m); }
  for (const [file, list] of byFile) {
    const ul = h('ul.rel-list');
    for (const m of list) {
      const vars = Object.entries(m.vars).filter(([, v]) => v).map(([k, v]) => `$${k}=${v.length > 30 ? v.slice(0, 29) + '…' : v}`).join('  ');
      ul.appendChild(h('li', { title: m.text, onclick: () => { void openFile(m.file, m.line, m.endLine); const id = nodeAt(m.file, m.line); if (id) actions.reveal(id); } },
        h('span.badge.n', `L${m.line}`), h('span.nm', m.text.split('\n')[0]), h('span.where', vars)));
    }
    out.appendChild(h('div.sec', h('h4', file), ul));
  }
  // Graph: heat on every symbol that contains a match.
  const ids = new Set<string>();
  for (const m of res.matches) { const id = nodeAt(m.file, m.line); if (id) ids.add(id); }
  actions.highlight(ids.size ? ids : null);
}

/** Run the search. */
async function run(): Promise<void> {
  if (!state.root) { toast('Open a repository first', 'error'); return; }
  const q = query();
  if (!(q.pattern || q.rule)) { toast('Type a pattern or a rule', 'error'); return; }
  $('#patResults').textContent = 'Searching…';
  try {
    last = await window.atlas.patternSearch(state.root, q);
    render(last);
  } catch (e) {
    $('#patResults').textContent = '';
    $('#patResults').appendChild(h('div.err', (e as Error).message));
  }
}

/** Apply the previewed rewrite to the files. */
async function apply(): Promise<void> {
  if (!state.root || !last || !last.rewrites) return;
  if (!window.confirm(`Rewrite ${plural(last.rewrites.length, 'file')} on disk?`)) return;
  try {
    last = await window.atlas.patternSearch(state.root, query(), { apply: true });
    render(last);
    toast(`Rewrote ${plural((last.rewrites || []).length, 'file')} — re-indexing`);
    await actions.reindex();
  } catch (e) { toast((e as Error).message, 'error'); }
}

/** Test the query on the snippet. */
async function test(): Promise<void> {
  const lang = ($('#patLang') as HTMLSelectElement).value;
  const snippet = ($('#patSnippet') as HTMLTextAreaElement).value;
  const out = $('#patTestOut');
  const use = lang || guessLang(snippet);
  try {
    const q = query();
    const r = await window.atlas.patternTest(use, snippet, q);
    out.textContent = (lang ? '' : `(language guessed: ${use} — pick one above to change)\n`) + `${plural(r.matches.length, 'match')}\n` + r.matches.map((m) => `L${m.line}: ${m.text.split('\n')[0]}  ${Object.entries(m.vars).map(([k, v]) => `$${k}=${v}`).join(' ')}`).join('\n') + (r.output ? `\n\n— after rewrite —\n${r.output}` : '');
  } catch (e) { out.textContent = (e as Error).message; }
}

/** Show the syntax tree of the snippet. */
async function tree(): Promise<void> {
  const snippet = ($('#patSnippet') as HTMLTextAreaElement).value;
  const lang = ($('#patLang') as HTMLSelectElement).value || guessLang(snippet);
  try { $('#patTestOut').textContent = await window.atlas.syntaxTree(lang, snippet); } catch (e) { $('#patTestOut').textContent = (e as Error).message; }
}

/** Best guess of a snippet's language when none is chosen (rule lab). */
function guessLang(snippet: string): string {
  if (/^\s*(def |class \w+.*:\s*$|import \w+$|from \w+ import)/m.test(snippet)) return 'python';
  if (/^\s*(func |package \w+)/m.test(snippet)) return 'go';
  if (/^\s*(fn |let mut |impl |use \w+::)/m.test(snippet)) return 'rust';
  if (/^\s*(public |private )?(class|interface) \w+.*\{/m.test(snippet) && /;\s*$/m.test(snippet) && !/=>|const |let /.test(snippet)) return 'java';
  return 'TypeScript';
}

/** Example queries per mode: [label, pattern or rule, what it finds]. */
const EXAMPLES: Record<'pattern' | 'rule', [string, string, string][]> = {
  pattern: [
    ['console.log($$$)', 'console.log($$$)', 'every console.log call, whatever its arguments'],
    ['fetch($URL, $$$)', 'fetch($URL, $$$)', 'every call to fetch'],
    ['$A == null', '$A == null', 'loose null checks'],
    ['await $P', 'await $P', 'every await'],
  ],
  rule: [
    ['fetch without catch', 'id: fetch-without-catch\nlanguage: TypeScript\nrule:\n  pattern: fetch($$$)\n  not:\n    inside:\n      kind: try_statement\n      stopBy: end\n', 'calls to fetch not inside a try block'],
    ['empty catch', 'id: empty-catch\nlanguage: TypeScript\nrule:\n  kind: catch_clause\n  not:\n    has:\n      kind: statement_block\n      has:\n        kind: expression_statement\n        stopBy: end\n', 'catch blocks that do nothing'],
  ],
};

/** Switch between pattern and rule editing, with what each mode is and examples to start from. */
function setMode(m: 'pattern' | 'rule'): void {
  mode = m;
  $('#patModePattern').classList.toggle('on', m === 'pattern');
  $('#patModeRule').classList.toggle('on', m === 'rule');
  const input = $('#patInput') as HTMLTextAreaElement;
  input.placeholder = m === 'pattern' ? 'Code with placeholders, e.g.  fetch($URL, $$$ARGS)' : 'Rule (YAML)';
  if (m === 'rule' && !input.value.trim()) input.value = RULE_TEMPLATE;
  input.rows = m === 'rule' ? 9 : 2;
  const help = document.getElementById('patModeHelp');
  if (help) help.innerHTML = m === 'pattern'
    ? '<b>Pattern</b>: a piece of code with placeholders. <code>$X</code> matches any one expression or name; <code>$$$</code> any number of them (arguments, statements). The same name twice must match the same code.'
    : '<b>Rule (YAML)</b>: for what a pattern cannot say — <code>kind</code> (a syntax node), <code>has</code> / <code>inside</code> (what it contains or sits in), <code>not</code>, <code>any</code> / <code>all</code>. "Try a pattern on a snippet" below shows the node kinds.';
  const ex = document.getElementById('patExamples');
  if (ex) ex.replaceChildren(h('span.small.muted', 'Start from:'), ...EXAMPLES[m].map(([label, q, what]) => h('button.chip.pat-ex', { title: `Finds ${what} — click to use it`, onclick: () => { input.value = q; input.focus(); } }, label)));
}

/** Pre-fill the panel (used by the AI panel and the inspector). Opens "Replace every match" when there is a replacement. */
export function prefill(q: { pattern?: string; rule?: string; lang?: string; rewrite?: string }): void {
  setMode(q.rule ? 'rule' : 'pattern');
  ($('#patInput') as HTMLTextAreaElement).value = q.rule || q.pattern || '';
  if (q.lang) ($('#patLang') as HTMLSelectElement).value = q.lang;
  ($('#patRewrite') as HTMLInputElement).value = q.rewrite || '';
  if (q.rewrite) (document.querySelector('.pat-replace') as HTMLDetailsElement | null)?.setAttribute('open', '');
}

// ------------------------------------------------------------ describe in English

const draft = (): QueryDraftIpc => { const q = query(); return { pattern: q.pattern, rule: q.rule, lang: q.lang, rewrite: q.rewrite }; };
let lastExplanation = '';

/** Enable the Ask line only when an AI provider is configured. */
export function refreshAsk(): void {
  const ok = aiReady();
  const note = $('#patAskNote');
  ($('#patAsk') as HTMLInputElement).disabled = !ok;
  ($('#patGenerate') as HTMLButtonElement).disabled = !ok;
  if (!ok) { note.textContent = ''; note.append(h('span', 'Writing queries from a description needs the AI assistant. '), h('button.link', { onclick: () => { void actions.openSettings('ai'); } }, 'Set up AI')); }
  else if (note.querySelector('.link')) note.textContent = '';
}

/** Command: open the Code search tab with the description box focused. */
export function focusAsk(): void {
  selectTab('patterns');
  refreshAsk();
  setTimeout(() => ($('#patAsk') as HTMLInputElement).focus(), 50);
}

/** Generate (or refine) a query from the description. */
async function ask(refine: boolean): Promise<void> {
  if (!state.root) { toast('Open a repository first', 'error'); return; }
  if (!aiReady()) { refreshAsk(); return; }
  const text = ($('#patAsk') as HTMLInputElement).value.trim();
  if (!text) { toast('Describe what you want to find', 'error'); return; }
  const note = $('#patAskNote');
  const gen = $('#patGenerate') as HTMLButtonElement;
  gen.disabled = true;
  note.textContent = refine ? 'Refining the query…' : 'Writing and testing a query…';
  try {
    const r = await window.atlas.queryAsk(state.root, text, refine ? draft() : undefined);
    prefill({ pattern: r.kind === 'pattern' ? r.pattern : undefined, rule: r.kind === 'rule' ? r.rule : undefined, lang: r.lang, rewrite: r.rewrite });
    lastExplanation = r.explanation;
    const ex = $('#patExplain');
    ex.hidden = false;
    ex.textContent = r.explanation;
    note.textContent = `Matched ${plural(r.matches, 'place')} in ${plural(r.files, 'file')}.`;
    $('#patAskActions').hidden = false;
    await run();
  } catch (e) { note.textContent = (e as Error).message; }
  finally { gen.disabled = false; }
}

/** Explain the current query in plain English. */
async function explain(): Promise<void> {
  if (!state.root) return;
  const ex = $('#patExplain');
  ex.hidden = false;
  ex.textContent = 'Explaining…';
  try { lastExplanation = await window.atlas.queryExplain(state.root, draft()); ex.textContent = lastExplanation; } catch (e) { ex.textContent = (e as Error).message; }
}

/** Save the current query as a project rule after confirmation. */
async function saveRule(): Promise<void> {
  if (!state.root) return;
  const q = draft();
  const fromYaml = q.rule ? /^id:\s*([^\s#]+)/m.exec(q.rule) : null;
  const id = await askText('Save as project rule', { label: 'Rule id (lowercase letters, digits, dashes). Saved as codeatlas/rules/<id>.yml in this repository.', value: fromYaml ? fromYaml[1] : '', placeholder: 'e.g. fetch-without-catch', ok: 'Continue' });
  if (!id) return;
  if (!window.confirm(`Create codeatlas/rules/${id}.yml in this repository?`)) return;
  try {
    const rel = await window.atlas.ruleSave(state.root, { ...q, explanation: lastExplanation }, id);
    toast(`Saved ${rel} — re-indexing`);
    await actions.reindex();
  } catch (e) { toast((e as Error).message, 'error'); }
}

/** Wire up the Code search tab. Shows the mode help, examples and an empty-state line. */
export async function init(): Promise<void> {
  $('#patGenerate').onclick = () => { void ask(false); };
  $('#patRefine').onclick = () => { void ask(true); };
  $('#patExplainBtn').onclick = () => { void explain(); };
  $('#patSaveRule').onclick = () => { void saveRule(); };
  ($('#patAsk') as HTMLInputElement).addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); void ask(false); } });
  refreshAsk();
  const langs = await window.atlas.languages();
  const sel = $('#patLang') as HTMLSelectElement;
  sel.appendChild(h('option', { value: '' }, 'Language (from rule / all)'));
  for (const l of langs) sel.appendChild(h('option', { value: l }, l));
  setMode('pattern');
  $('#patResults').replaceChildren(h('div.pat-empty.small.muted', 'Matches show here — each with its file, line and code; click one to open it. They are also lit up on the graph.'));
  $('#patModePattern').onclick = () => setMode('pattern');
  $('#patModeRule').onclick = () => setMode('rule');
  $('#patRun').onclick = () => { void run(); };
  $('#patPreview').onclick = () => {
    if (!($('#patRewrite') as HTMLInputElement).value.trim() && mode === 'pattern') { toast('Type a rewrite template (e.g. logger.debug($X))', 'error'); return; }
    void run();
  };
  $('#patTest').onclick = () => { void test(); };
  $('#patTree').onclick = () => { void tree(); };
  $('#patClear').onclick = () => { last = null; $('#patResults').replaceChildren(h('div.pat-empty.small.muted', 'Matches show here — each with its file, line and code; click one to open it.')); actions.highlight(null); };
  ($('#patInput') as HTMLTextAreaElement).addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); void run(); } });
  setMode('pattern');
}
