/*
 * Code Atlas renderer — rules of the open project: the rule panel shown under
 * a finding (what ran, where it comes from, its YAML) and the Rules sub-tab of
 * the Findings view (every default, project and built-in rule with its state).
 * Rules are edited per project: "Customize" copies a default rule into
 * codeatlas/rules/<id>.yml (same id → it replaces the default), "Refine with
 * AI" rewrites it from a plain-English request, and rules can be turned off or
 * given another severity in codeatlas/rules.yml. Every write asks first.
 */
import { $, h, plural, toast, askText, editText, errText, short } from './util.js';
import { state, actions, aiReady } from './context.js';
import * as patterns from './patterns.js';
import { select as selectTab } from './dock.js';
import type { Finding } from '../../shared/types.js';
import type { RuleEntryIpc, RulesListIpc } from '../../shared/ipc.js';

let data: RulesListIpc | null = null;
let loading: Promise<RulesListIpc | null> | null = null;
let loadedFor = '';
let loadedBase: object | null = null;
/** Chosen sub-project root ('' = the repository). */
let project = '';
let filter: 'all' | 'default' | 'project' | 'overridden' | 'disabled' | 'builtin' = 'all';
let query = '';
const open = new Set<string>();

const ORIGIN: Record<string, string> = { default: 'Default', project: 'Project', extra: 'Extra folder', builtin: 'Built-in check' };
const ORIGIN_DESC: Record<string, string> = {
  default: 'Ships with Code Atlas (rules/ in the app). Customize copies it into this project.',
  project: 'This project\'s own rule (codeatlas/rules/). Committed with your code.',
  extra: 'From the extra rules folder in Settings ▸ Indexing.',
  builtin: 'Computed by Code Atlas (design analysis, folder docs); tune it in codeatlas/design.yml or turn it off.',
};

/** Load (or reuse) the rule list of the chosen project. */
async function load(force?: boolean): Promise<RulesListIpc | null> {
  if (!state.root) return null;
  const key = `${state.root}|${project}`;
  if (state.base !== loadedBase) { force = true; loadedBase = state.base; }
  if (!force && data && loadedFor === key) return data;
  if (!force && loading && loadedFor === key) return loading;
  loadedFor = key;
  loading = window.atlas.rulesList(state.root, project || undefined).then((d) => (data = d)).catch((e) => { toast(errText(e), 'error'); return null; });
  return loading;
}

/** Matches of a rule in the open index. */
const matchesOf = (id: string) => { const r = ((state.base && state.base.rules) || []).find((x) => x.id === id); return r ? r.matches : 0; };

/** The rule that runs for an id (project overrides default). */
const effective = (d: RulesListIpc, id: string): RuleEntryIpc | undefined => d.rules.find((r) => r.id === id && r.origin === 'project') || d.rules.find((r) => r.id === id && !r.overridden) || d.rules.find((r) => r.id === id);

/** Re-index and refresh after a rule change. */
async function changed(msg: string): Promise<void> {
  toast(msg);
  try { await actions.reindex(); } catch (e) { toast(errText(e), 'error'); }
  await load(true);
  render();
}

/** Copy a default rule into the project and open it for editing. */
export async function customize(r: RuleEntryIpc): Promise<void> {
  if (!state.root || !data) return;
  if (!window.confirm(`Copy the default rule "${r.id}" into ${projectLabel()}codeatlas/rules/${r.id}.yml?\n\nThe project copy runs instead of the default; edit it to fit this project.`)) return;
  try {
    const rel = await window.atlas.ruleCustomize(state.root, data.project, r.id);
    await load(true);
    const pr = data && data.rules.find((x) => x.id === r.id && x.origin === 'project');
    if (pr) await edit(pr, `Created ${rel}. `); else await changed(`Created ${rel}`);
  } catch (e) { toast(errText(e), 'error'); }
}

/** Edit a project rule's YAML (or create a new one). */
export async function edit(r: RuleEntryIpc | null, prefix = '', value?: string): Promise<void> {
  if (!state.root || !data) return;
  const d = data;
  const id = r ? r.id : '';
  const text = value != null ? value : r ? r.yaml : NEW_RULE;
  const saved = await editText(r ? `Edit rule ${r.id}` : 'New project rule', {
    value: text, ok: 'Save rule',
    label: `${prefix}${r ? r.file : `${projectLabel()}codeatlas/rules/<id>.yml`} · checked (parse and a test run on this project) before it is saved.`,
    note: 'Fields: id, language (or languages), severity (error / warning / info / hint), message, note, rule (pattern, kind, inside, has, not, all, any), optional fix. metadata.codeatlas.category groups it (docs, design or your own).',
    save: async (yaml) => {
      const newId = id || (/^id:\s*["']?([^\s"'#]+)/m.exec(yaml) || [])[1];
      if (!newId) return 'The rule needs an id: line.';
      if (!id && d.rules.some((x) => x.id === newId && x.origin === 'project')) return `A project rule "${newId}" exists already; edit it instead.`;
      if (!id && d.rules.some((x) => x.id === newId) && !window.confirm(`"${newId}" is the id of a default rule; the project rule will replace it. Continue?`)) return 'Pick another id.';
      await window.atlas.ruleWrite(state.root!, d.project, newId, yaml);
      return null;
    },
  });
  if (saved != null) await changed(`Saved rule${id ? ' ' + id : ''} — re-indexing…`);
}

/** Ask the assistant to change a rule from a plain-English request, then review and save it. */
export async function refine(r: RuleEntryIpc): Promise<void> {
  if (!state.root || !data) return;
  if (!aiReady()) { toast('Set up an AI provider in Settings ▸ AI assistant'); void actions.openSettings('ai'); return; }
  const req = await askText(`Refine ${r.id} with AI`, { label: 'Describe the change in plain English. The assistant writes the rule and tests it on this project; you review it before it is saved.', placeholder: 'e.g. also flag it in .tsx files, ignore test helpers, raise it to warning', ok: 'Refine' });
  if (!req) return;
  toast('Asking the assistant…', 'info', 8000);
  try {
    const res = await window.atlas.queryAsk(state.root, `${req}\n\nKeep the rule id "${r.id}" and its metadata.`, { rule: r.yaml });
    if (!res.rule) { toast('The assistant returned a pattern, not a rule; try again with more detail', 'error'); return; }
    const yaml = res.rule.replace(/^id:\s*.*$/m, `id: ${r.id}`);
    if (r.origin !== 'project') {
      if (!window.confirm(`Save the refined rule as a project override of "${r.id}"?\n\n${res.explanation}\nMatches here: ${res.matches} in ${plural(res.files, 'file')}.`)) return;
      await window.atlas.ruleWrite(state.root, data.project, r.id, yaml);
      await changed(`Saved the project override of ${r.id}`);
    } else {
      await edit(r, `${res.explanation} (${res.matches} matches in ${plural(res.files, 'file')}). `, yaml);
    }
  } catch (e) { toast(errText(e), 'error'); }
}

/** Turn a rule off or on for this project. */
export async function setDisabled(r: RuleEntryIpc, off: boolean): Promise<void> {
  if (!state.root || !data) return;
  if (!window.confirm(`${off ? 'Turn off' : 'Turn on'} "${r.id}" for ${projectLabel() || 'this project'}? (${data.configFile})`)) return;
  try { await window.atlas.ruleConfigSet(state.root, data.project, { id: r.id, disabled: off }); await changed(`${r.id} ${off ? 'turned off' : 'turned on'} — re-indexing…`); }
  catch (e) { toast(errText(e), 'error'); }
}

/** Override (or reset) a rule's severity for this project. */
async function setSeverity(r: RuleEntryIpc, sev: string): Promise<void> {
  if (!state.root || !data) return;
  const reset = sev === r.severity;
  try { await window.atlas.ruleConfigSet(state.root, data.project, { id: r.id, severity: reset ? null : sev }); await changed(`${r.id}: severity ${reset ? 'reset to ' + sev : sev}`); }
  catch (e) { toast(errText(e), 'error'); }
}

/** Delete a project rule (the default rule with that id runs again). */
async function remove(r: RuleEntryIpc): Promise<void> {
  if (!state.root || !data) return;
  if (!window.confirm(`Delete ${r.file}?${r.overrides ? `\n\nThe default rule "${r.id}" runs again.` : ''}`)) return;
  try { const rel = await window.atlas.ruleDelete(state.root, data.project, r.id); await changed(`Deleted ${rel}`); }
  catch (e) { toast(errText(e), 'error'); }
}

/** Run the rule in Code search to see and tweak its matches. */
function tryInSearch(r: RuleEntryIpc): void {
  patterns.prefill({ rule: r.yaml });
  selectTab('patterns');
}

/** "subproject/" for messages when a sub-project is chosen. */
const projectLabel = () => (data && data.projects.length > 1 ? `${(data.projects.find((p) => p.root === data!.project) || { path: '.' }).path.replace(/^\.$/, '')}${data.project && data.projects.find((p) => p.root === data!.project)?.path !== '.' ? '/' : ''}` : '');

/** Origin badge with explanation. */
const badge = (r: RuleEntryIpc) => h(`span.rule-origin.o-${r.origin}`, { title: ORIGIN_DESC[r.origin] }, ORIGIN[r.origin] || r.origin);

/** Detail block of a rule: origin, file, message, note, YAML and actions. */
function detail(r: RuleEntryIpc, d: RulesListIpc): HTMLElement {
  const sev = h('select.tiny.rule-sev', { title: 'Severity in this project (codeatlas/rules.yml)', onchange: (e: Event) => { void setSeverity(r, (e.target as HTMLSelectElement).value); } },
    ...['error', 'warning', 'info', 'hint'].map((s) => h('option', { value: s, selected: s === r.effectiveSeverity }, s + (s === r.severity ? ' (rule)' : ''))));
  const overriddenBy = r.overridden ? d.rules.find((x) => x.id === r.id && x.origin === 'project') : undefined;
  return h('div.rule-detail',
    h('div.small', badge(r), ' ', h('code', r.file), r.languages.length ? ` · ${r.languages.join(', ')}` : '', ` · ${plural(matchesOf(r.id), 'match', )}`),
    r.message ? h('div.small', h('b', 'Message: '), r.message) : null,
    r.note ? h('div.small.muted', r.note) : null,
    r.setting ? h('div.small', 'Tuned by ', h('code', `codeatlas/design.yml ▸ ${r.setting}`), ' (Design ▸ Config).') : null,
    overriddenBy ? h('div.small.warn', `Replaced in this project by ${overriddenBy.file}.`) : null,
    r.overrides ? h('div.small', 'Replaces the default rule with the same id.') : null,
    r.disabled ? h('div.small.warn', `Turned off in ${d.configFile}.`) : null,
    r.yaml ? h('pre.rule-yaml', r.yaml) : null,
    r.examples && r.examples.bad ? h('details.small.rule-examples', h('summary', 'Examples'), h('div', 'Flags:'), h('pre.rule-yaml', r.examples.bad), r.examples.good ? h('div', 'Does not flag:') : null, r.examples.good ? h('pre.rule-yaml', r.examples.good) : null) : null,
    h('div.actions.rule-actions',
      r.origin === 'project' && r.editable ? h('button.tiny.primary.rule-edit', { onclick: () => { void edit(r); } }, 'Edit') : null,
      r.origin !== 'project' && r.origin !== 'builtin' && !r.overridden ? h('button.tiny.primary.rule-customize', { title: 'Copy into codeatlas/rules/ for this project', onclick: () => { void customize(r); } }, 'Customize for this project') : null,
      r.yaml ? h('button.tiny.rule-refine', { title: 'Change it from a plain-English request (tested before saving)', onclick: () => { void refine(r); } }, 'Refine with AI…') : null,
      r.yaml ? h('button.tiny', { title: 'Open in Code search to see every match', onclick: () => tryInSearch(r) }, 'Try in Code search') : null,
      h('button.tiny.rule-toggle', { onclick: () => { void setDisabled(r, !r.disabled); } }, r.disabled ? 'Turn on' : 'Turn off'),
      sev,
      r.origin === 'project' && r.editable ? h('button.tiny.ghost.rule-delete', { onclick: () => { void remove(r); } }, r.overrides ? 'Reset to default' : 'Delete') : null));
}

/** The rule panel under a finding: what ran, where it comes from, its YAML and actions. */
export function findingPanel(f: Finding): HTMLElement {
  const box = h('div.find-rule', h('div.muted.small', 'Loading rule…'));
  void load().then((d) => {
    box.textContent = '';
    if (f.note) box.appendChild(h('div.small', h('b', 'Why: '), f.note));
    if (f.fix) box.appendChild(h('div.small', h('b', 'Suggested fix: '), h('code', short(f.fix.split('\n')[0], 120))));
    const r = d && effective(d, f.rule);
    if (!r) { box.appendChild(h('div.small.muted', `Rule ${f.rule} (from another project of this workspace or no longer present).`)); return; }
    box.appendChild(h('div.small', h('b', 'Rule: '), h('code', r.id)));
    box.appendChild(detail(r, d!));
  });
  return box;
}

const NEW_RULE = `id: my-project-rule
language: TypeScript
severity: warning
message: "Explain the problem with $X"
note: "Why it matters and how to fix it."
rule:
  pattern: console.log($X)
metadata:
  codeatlas: { kind: finding, category: project }
`;

/** Render the Rules sub-tab. */
export function render(): void {
  const box = $('#rulesView');
  if (!box) return;
  if (!state.root) { box.textContent = ''; box.appendChild(h('div.muted.small', 'Open a repository to see its rules.')); return; }
  void load().then((d) => {
    box.textContent = '';
    if (!d) return;
    const rows = d.rules.filter((r) => r.kind === 'finding' || r.origin === 'project');
    /** How many rules a filter chip would show. */
    const n = (k: typeof filter) => rows.filter((r) => pass(r, k)).length;
    box.append(
      h('div.small.muted', 'Rules run on every index. Default rules ship with the app; this project can add its own (codeatlas/rules/), replace a default one by using its id, or turn any rule off (', h('code', d.configFile), '). Link and relation rules are listed under Default too.'),
      ...(d.errors.length ? [h('div.small.warn', d.errors.join('; '))] : []),
      ...(d.projects.length > 1 ? [h('label.small.rules-project', 'Project ', h('select#rulesProject', { onchange: (e: Event) => { project = (e.target as HTMLSelectElement).value; void load(true).then(render); } },
        ...d.projects.map((p) => h('option', { value: p.root, selected: p.root === d.project }, p.path === '.' ? '(repository)' : p.path))))] : []),
      h('div.chips.rules-filter', ...(['all', 'default', 'project', 'overridden', 'disabled', 'builtin'] as const).map((k) =>
        h('button.chip', { class: filter === k ? 'chip on' : 'chip', 'data-filter': k, onclick: () => { filter = k; render(); } }, { all: 'All', default: 'Default', project: 'Project', overridden: 'Overridden', disabled: 'Turned off', builtin: 'Built-in' }[k], h('span.n', String(n(k)))))),
      h('div.row', h('input#rulesSearch', { type: 'search', placeholder: 'Filter rules…', value: query, oninput: (e: Event) => { query = (e.target as HTMLInputElement).value; renderRows(rows, d); } }),
        h('button.tiny#ruleNew', { title: 'Write a new rule for this project (YAML)', onclick: () => { void edit(null); } }, 'New rule…'),
        h('button.tiny', { title: 'Describe a rule in plain English (Code search ▸ Ask)', onclick: () => { selectTab('patterns'); patterns.focusAsk(); } }, 'Describe a rule…')),
      h('div#rulesRows'));
    renderRows(rows, d);
  });
}

/** Does a rule pass a filter chip? */
function pass(r: RuleEntryIpc, k: typeof filter): boolean {
  return k === 'all' || (k === 'default' ? r.origin === 'default' || r.origin === 'extra' : k === 'project' ? r.origin === 'project' : k === 'overridden' ? !!(r.overridden || r.overrides) : k === 'disabled' ? r.disabled : r.origin === 'builtin');
}

/** Render the rule rows (filtered). */
function renderRows(rows: RuleEntryIpc[], d: RulesListIpc): void {
  const box = $('#rulesRows');
  if (!box) return;
  box.textContent = '';
  const q = query.trim().toLowerCase();
  const list = rows.filter((r) => pass(r, filter) && (!q || `${r.id} ${r.message} ${r.category || ''} ${r.languages.join(' ')}`.toLowerCase().includes(q)))
    .sort((a, b) => (a.category || 'zz').localeCompare(b.category || 'zz') || a.id.localeCompare(b.id) || a.origin.localeCompare(b.origin));
  if (!list.length) { box.appendChild(h('div.muted.small', 'No rules match.')); return; }
  const ul = h('ul.rule-rows');
  for (const r of list) {
    const key = `${r.origin}:${r.id}`;
    const isOpen = open.has(key);
    const m = matchesOf(r.id);
    const li = h('li.rule-row', { 'data-rule': r.id, 'data-origin': r.origin, class: `rule-row${r.disabled ? ' off' : ''}${r.overridden ? ' shadowed' : ''}` },
      h('button.rule-line', { 'aria-expanded': String(isOpen), onclick: () => { if (isOpen) open.delete(key); else open.add(key); renderRows(rows, d); } },
        h('span.sev', { title: r.effectiveSeverity, style: { background: `var(--sev-${r.effectiveSeverity})` } }),
        h('span.rule-id', r.id), badge(r),
        r.category ? h('span.rule-cat', r.category) : null,
        h('span.rule-matches', { title: r.disabled ? 'Turned off' : r.overridden ? 'Replaced by the project rule' : `${m} matches in this index` }, r.disabled ? 'off' : r.overridden ? '—' : String(m))));
    if (isOpen) li.appendChild(detail(r, d));
    ul.appendChild(li);
  }
  box.appendChild(ul);
}

/** Wire up (nothing static yet; kept for symmetry with other views). */
export function init(): void { /* rendered on demand */ }

/** Command: open the Rules sub-tab. */
export function invalidate(): void { data = null; loadedFor = ''; }
