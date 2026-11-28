/*
 * Code Atlas renderer — rules of the open project: the rule panel shown under
 * a finding (what ran, where it comes from, its YAML) and the Rules sub-tab of
 * the Findings view (every default, project and built-in rule with its state).
 * Rules are edited per project: "Customize" copies a default rule into
 * codeatlas/rules/<id>.yml (same id → it replaces the default), "Refine with
 * AI" rewrites it from a plain-English request, and rules can be turned off or
 * given another severity in codeatlas/rules.yml. Every write asks first.
 */
import * as falsepos from './falsepos.js';
import { info } from './glossary.js';
import { $, h, plural, toast, askText, editText, errText, short } from './util.js';
import { icon, iconButton } from './icons.js';
import { state, actions, aiReady } from './context.js';
import * as patterns from './patterns.js';
import { select as selectTab, openFile } from './dock.js';
import * as discover from './discover.js';
import type { Finding } from '../../shared/types.js';
import type { RuleEntryIpc, RulesListIpc } from '../../shared/ipc.js';

let data: RulesListIpc | null = null;
/** What the developer did with each rule's findings here (fixed, dismissed as not useful). */
let feedback: Record<string, { fixed: number; dismissed: number }> = {};
let loading: Promise<RulesListIpc | null> | null = null;
let loadedFor = '';
let loadedBase: object | null = null;
/** Chosen sub-project root ('' = the repository). */
let project = '';
/** The group shown: the project's own rules, bundled rules, analysis checks, other analyzers' results, or suggestions. */
type Group = 'project' | 'bundled' | 'analysis' | 'external' | 'suggested';
let filter: Group | null = null;
/** Also list rules that are turned off or replaced by a project rule. */
let showOff = false;
/** Topics opened in the list (folded by default). */
const openTopics = new Set<string>();
let query = '';
const open = new Set<string>();

/** Where a rule comes from, in words: a short badge and the sentence the detail shows. */
const ORIGIN: Record<string, string> = { default: 'Bundled', project: 'Project', extra: 'Extra', builtin: 'Analysis' };
const ORIGIN_DESC: Record<string, string> = {
  default: 'Ships with Code Atlas. Customize copies it into this project so you can change it.',
  project: 'This project\'s own rule (codeatlas/rules/), committed with your code.',
  extra: 'From the extra rules folder in Settings ▸ Indexing.',
  builtin: 'Computed by Code Atlas from the whole index (design analysis, folder docs). Tune it in codeatlas/design.yml.',
};
/** Topic of a rule inside its group. */
const CAT_LABEL: Record<string, string> = { docs: 'Docs', design: 'Design', health: 'Health', security: 'Security', external: 'Other analyzers', project: 'Project', '': 'Other' };
const SEV_RANK: Record<string, number> = { error: 0, warning: 1, info: 2, hint: 3 };

/** Load (or reuse) the rule list of the chosen project. Also loads the rules' feedback (fixed, dismissed). Also loads the false positives. */
async function load(force?: boolean): Promise<RulesListIpc | null> {
  if (!state.root) return null;
  const key = `${state.root}|${project}`;
  if (state.base !== loadedBase) { force = true; loadedBase = state.base; }
  if (!force && data && loadedFor === key) return data;
  if (!force && loading && loadedFor === key) return loading;
  loadedFor = key;
  const root = state.root;
  void window.atlas.findingFeedback(root).then((fb) => { feedback = fb.rules; }).catch(() => undefined);
  void falsepos.ensure();
  loading = window.atlas.rulesList(root, project || undefined).then((d) => (data = d)).catch((e) => { toast(errText(e), 'error'); return null; });
  return loading;
}

/** A rule's noise in this repository: fixed and dismissed counts, and the share dismissed once there are 5 or more (Sadowski et al.: keep it under about 10 %). */
function noise(id: string): { fixed: number; dismissed: number; rate: number | null } {
  const f = feedback[id.replace(/@.*$/, '')] || { fixed: 0, dismissed: 0 };
  const n = f.fixed + f.dismissed;
  return { ...f, rate: n >= 5 ? f.dismissed / n : null };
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

/** Turn a rule off or on for this project (codeatlas/rules.yml), from its switch or the detail. */
export async function setDisabled(r: RuleEntryIpc, off: boolean): Promise<void> {
  if (!state.root || !data) return;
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

/** A rule's plain-language title ("Missing doc comment: $NAME" → "Missing doc comment"). */
export function titleOf(r: { id: string; message: string }): string {
  const t = (r.message || '').replace(/\s*[:—–-]\s*`?\$[A-Z_]+`?.*$/, '').replace(/\$[A-Z_]+/g, '…').replace(/`/g, '').trim();
  return t || r.id;
}

/** The severity icon of a rule (coloured by CSS). */
const sevIco = (s: string) => icon(s === 'error' ? 'sev-error' : s === 'warning' ? 'sev-warning' : s === 'hint' ? 'sev-hint' : 'sev-info', `sev-ico s-${s}`);

/** Origin badge with explanation. */
const badge = (r: RuleEntryIpc) => h(`span.rule-origin.o-${r.origin}`, { title: ORIGIN_DESC[r.origin] }, ORIGIN[r.origin] || r.origin);

/** An on / off switch for a rule (writes codeatlas/rules.yml). */
function ruleSwitch(r: RuleEntryIpc): HTMLElement {
  const cb = h('input.rule-switch', { type: 'checkbox', role: 'switch', 'aria-label': `${r.disabled ? 'Turn on' : 'Turn off'} ${r.id}`, title: r.disabled ? 'Off for this project — click to turn on' : 'On — click to turn off for this project', onclick: (e: Event) => e.stopPropagation(),
    onchange: () => { void setDisabled(r, r.disabled ? false : true); } }) as HTMLInputElement;
  cb.checked = !r.disabled;
  cb.disabled = !!r.overridden;
  return h('label.check.rule-sw', { onclick: (e: Event) => e.stopPropagation() }, cb);
}

/** A rule's false positives in this repository (where, why), each can be taken back, and "Improve the rule with AI". */
function falsePositives(r: RuleEntryIpc): HTMLElement[] {
  const fps = falsepos.of(r.id);
  if (!fps.length) return [];
  return [h('div.rd-fps',
    h('div.rd-k', `False positives here · ${fps.length}`, info('false-positive')),
    h('ul.fp-list', ...fps.slice(0, 8).map((x) => h('li',
      h('button.link.mono', { title: 'Open it in the editor', onclick: () => { void openFile(x.file, x.line); } }, `${x.file}:${x.line}`),
      x.reason ? h('span.muted', ` — ${x.reason}`) : null,
      h('button.link.small.fp-undo', { title: 'Not a false positive after all: show the finding again', onclick: async () => { await falsepos.unmark(x); render(); } }, 'undo')))),
    fps.length > 8 ? h('div.small.muted', `… ${fps.length - 8} more`) : null,
    h('div.rule-actions', h('button.tiny.primary.fp-improve', { title: 'Ask the assistant to change the rule so it no longer flags these places (they become its good examples) while it still flags its bad example', onclick: () => { if (falsepos.hooks.improve) falsepos.hooks.improve(r, fps); } }, icon('sparkle'), 'Improve the rule with AI')))];
}

/** Detail of a rule: why it matters, where it comes from, what it checks, and what you can do. Shows fixed / dismissed and the noise rate. Lists the rule's false positives with Improve the rule with AI. */
function detail(r: RuleEntryIpc, d: RulesListIpc, opts: { finding?: Finding; group?: boolean } = {}): HTMLElement {
  const f = opts.finding;
  const sev = h('select.tiny.rule-sev', { title: 'Severity in this project (codeatlas/rules.yml)', 'aria-label': 'Severity', onchange: (e: Event) => { void setSeverity(r, (e.target as HTMLSelectElement).value); } },
    ...['error', 'warning', 'info', 'hint'].map((s) => h('option', { value: s, selected: s === r.effectiveSeverity }, s + (s === r.severity ? ' (default)' : ''))));
  const overriddenBy = r.overridden ? d.rules.find((x) => x.id === r.id && x.origin === 'project') : undefined;
  const why = (f && f.note) || r.note;
  const m = matchesOf(r.id);
  return h('div.rule-detail',
    ...(why ? [h('div.rd-sec', h('div.rd-k', 'Why it matters'), h('div.rd-v', why))] : []),
    ...(f && f.fix && !opts.group ? [h('div.rd-sec', h('div.rd-k', 'Suggested fix'), h('pre.rule-yaml.fix', short(f.fix, 600)))] : []),
    h('div.rd-sec', h('div.rd-k', 'Rule'),
      h('div.rd-v', h('b', titleOf(r)), ' ', h('code.muted', r.id)),
      h('div.rd-v.small.muted', badge(r), ' ', ORIGIN_DESC[r.origin], r.origin !== 'builtin' ? h('span', ' · ', h('code', r.file)) : ''),
      h('div.rd-v.small.muted', `${r.languages.length ? r.languages.join(', ') + ' · ' : ''}${r.disabled ? 'turned off' : `${plural(m, 'match', )} in this repository`}`),
      ...(r.setting ? [h('div.rd-v.small', 'Tuned by ', h('code', `design.yml ▸ ${r.setting}`), ' (Design ▸ Config).')] : []),
      ...((() => { const z = noise(r.id); return z.fixed || z.dismissed ? [h('div.rd-v.small' + (z.rate != null && z.rate > 0.1 ? '.warn' : '.muted'), `Here: ${plural(z.fixed, 'finding')} fixed, ${z.dismissed} dismissed (not useful or false positive)${z.rate != null ? ` — ${Math.round(z.rate * 100)} % noise` : ''}${z.rate != null && z.rate > 0.1 ? '. Developers drop rules this noisy: narrow it, use it for new code only, or turn it off.' : '.'}`)] : []; })()),
      ...falsePositives(r),
      ...(overriddenBy ? [h('div.rd-v.small.warn', `Replaced in this project by ${overriddenBy.file}.`)] : []),
      ...(r.overrides ? [h('div.rd-v.small', 'This project\'s version replaces the bundled rule with the same id.')] : []),
      ...(r.disabled ? [h('div.rd-v.small.warn', `Turned off in ${d.configFile}.`)] : [])),
    h('div.rule-actions',
      h('button.tiny.rule-toggle' + (r.disabled ? '.primary' : ''), { title: `${r.disabled ? 'Turn on' : 'Turn off'} for this project (${d.configFile})`, disabled: !!r.overridden, onclick: () => { void setDisabled(r, !r.disabled); } }, r.disabled ? 'Turn on' : 'Turn off'),
      h('label.small.rd-sev', 'Severity ', sev),
      ...(r.origin === 'project' && r.editable ? [h('button.tiny.rule-edit', { onclick: () => { void edit(r); } }, icon('edit'), 'Edit')] : []),
      ...(r.origin !== 'project' && r.origin !== 'builtin' && !r.overridden ? [h('button.tiny.rule-customize', { title: 'Copy into codeatlas/rules/ for this project and edit it', onclick: () => { void customize(r); } }, icon('edit'), 'Customize for this project')] : []),
      ...(r.yaml ? [h('button.tiny.rule-refine', { title: 'Change it from a plain-English request (tested before saving)', onclick: () => { void refine(r); } }, icon('sparkle'), 'Refine with AI…')] : []),
      ...(r.origin === 'project' && r.editable ? [h('button.tiny.ghost.rule-delete', { onclick: () => { void remove(r); } }, r.overrides ? 'Reset to bundled' : 'Delete')] : [])),
    ...(r.yaml ? [h('details.rd-yaml', { open: r.origin === 'project' && !!f ? true : null }, h('summary.small', 'Rule definition (YAML)', h('span.grow'), h('button.link.small', { onclick: (e: Event) => { e.preventDefault(); tryInSearch(r); } }, 'Try in Code search')),
      h('pre.rule-yaml', r.yaml),
      ...(r.examples && r.examples.bad ? [h('div.small.muted', 'Flags:'), h('pre.rule-yaml', r.examples.bad), ...(r.examples.good ? [h('div.small.muted', 'Does not flag:'), h('pre.rule-yaml', r.examples.good)] : [])] : []))] : []));
}

/** The details under a finding (or a whole group): why, the suggested fix, and the rule with its actions. */
export function findingPanel(f: Finding, opts: { group?: boolean } = {}): HTMLElement {
  const box = h('div.find-rule', h('div.muted.small', 'Loading the rule…'));
  void load().then((d) => {
    box.textContent = '';
    const r = d && effective(d, f.rule);
    if (!r) {
      if (f.note) box.appendChild(h('div.rd-sec', h('div.rd-k', 'Why it matters'), h('div.rd-v', f.note)));
      box.appendChild(h('div.small.muted', `Rule ${f.rule} (from another project of this workspace, or no longer present).`));
      return;
    }
    box.appendChild(detail(r, d!, { finding: f, group: opts.group }));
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

/** The group a rule belongs to: the project's own (incl. the extra rules folder), bundled, or analysis. */
function groupOf(r: RuleEntryIpc): Group {
  return r.origin === 'project' || r.origin === 'extra' ? 'project' : r.origin === 'builtin' ? 'analysis' : r.category === 'external' ? 'external' : 'bundled';
}
const GROUPS: Record<Group, [string, string]> = {
  project: ['Project', 'Written for this repository by you or the assistant (codeatlas/rules/), adopted from Suggested, or customized copies of bundled rules (they replace them).'],
  bundled: ['Bundled', 'Ship with Code Atlas: documentation, design smells, links, and standards packs you turned on (security).'],
  analysis: ['Analysis', 'Computed from the whole index: layers and forbidden dependencies, cycles, size and health limits. Tune them in design.yml (Design ▸ Config).'],
  external: ['Other analyzers', 'Results of other tools read from their SARIF reports (ESLint, Ruff, Semgrep, CodeQL…).'],
  suggested: ['Suggested', 'Rules and limits discovered for this codebase; nothing changes until you adopt one.'],
};

/** Rules of other analyzers (SARIF), from the open index, as rule entries. */
function externalRules(): RuleEntryIpc[] {
  return ((state.base && state.base.rules) || []).filter((x) => x.category === 'external').map((x) => ({
    id: x.id, kind: 'finding', category: 'external', severity: x.severity, effectiveSeverity: x.severity, message: x.message, note: x.message, languages: [],
    origin: 'external', file: x.source, yaml: '', overrides: false, overridden: false, disabled: false, editable: false,
  } as unknown as RuleEntryIpc));
}

/** Render the Rules sub-tab: four groups (Project, Bundled, Analysis, Other analyzers) and Suggested, topics folded inside. Group chips explain themselves on hover. */
export function render(): void {
  const box = $('#rulesView');
  if (!box) return;
  if (!state.root) { box.textContent = ''; box.appendChild(h('div.empty-state', icon('info'), h('span', 'Open a repository to see its rules.'))); return; }
  void load().then((d) => {
    box.textContent = '';
    if (!d) return;
    const rows = [...d.rules.filter((r) => r.kind === 'finding' || r.origin === 'project'), ...externalRules()];
    /** The rules a group lists (off and replaced ones only with the switch). */
    const inGroup = (g: Group) => rows.filter((r) => groupOf(r) === g && (showOff || (!r.disabled && !r.overridden)));
    const on = rows.filter((r) => !r.disabled && !r.overridden).length;
    const off = rows.filter((r) => r.disabled || r.overridden).length;
    if (!filter) filter = inGroup('project').length ? 'project' : 'bundled';
    const groups = (['project', 'bundled', 'analysis', 'external', 'suggested'] as Group[]).filter((g) => g === 'suggested' || g === 'project' || g === filter || inGroup(g).length);
    box.append(
      h('div.rules-intro.small', `${on} rules check this project. `, h('span.muted', GROUPS[filter][1])),
      ...(d.errors.length ? [h('div.small.warn', d.errors.join('; '))] : []),
      ...(d.projects.length > 1 ? [h('label.small.rules-project', 'Project ', h('select#rulesProject', { onchange: (e: Event) => { project = (e.target as HTMLSelectElement).value; void load(true).then(render); } },
        ...d.projects.map((p) => h('option', { value: p.root, selected: p.root === d.project }, p.path === '.' ? '(repository)' : p.path))))] : []),
      h('div.find-cats.rules-filter', ...groups.map((g) => {
        const c = g === 'suggested' ? discover.count() : inGroup(g).length;
        return h('button.find-cat' + (filter === g ? '.on' : '') + (g === 'suggested' ? '.suggested' : ''), { 'data-filter': g, 'data-tip': `${GROUPS[g][0]}\n${GROUPS[g][1]}`, onclick: () => { filter = g; render(); } },
          ...(g === 'suggested' ? [icon('sparkle')] : []), GROUPS[g][0], ...(c != null ? [h('span.n', String(c))] : []));
      })),
      ...(filter === 'suggested' ? [] : [h('div.find-tools',
        h('input#rulesSearch', { type: 'search', placeholder: 'Filter rules…', 'aria-label': 'Filter rules', value: query, oninput: (e: Event) => { query = (e.target as HTMLInputElement).value; renderRows(inGroup(filter!), d); } }),
        ...(off ? [h('label.check.small.rules-off', { title: 'Also list rules turned off in codeatlas/rules.yml and bundled rules a project rule replaces' }, h('input#rulesShowOff', { type: 'checkbox', checked: showOff, onchange: (e: Event) => { showOff = (e.target as HTMLInputElement).checked; render(); } }), ` Show off rules (${off})`)] : []),
        iconButton('plus', 'New project rule (YAML)', () => { void edit(null); }, { id: 'ruleNew' }),
        iconButton('sparkle', 'Describe a rule in plain English (Code search ▸ Ask)', () => { selectTab('patterns'); patterns.focusAsk(); }))]),
      h('div#rulesRows'));
    renderRows(filter === 'suggested' ? [] : inGroup(filter), d);
  });
}

/** A rule's state as a badge: replaces a bundled rule, replaced by a project rule, or off. */
function stateBadge(r: RuleEntryIpc): HTMLElement | null {
  if (r.overrides) return h('span.rule-state.changed', { title: 'This project rule has a bundled rule\'s id and runs instead of it' }, 'replaces bundled');
  if (r.overridden) return h('span.rule-state', { title: 'A project rule with the same id runs instead' }, 'replaced');
  if (r.disabled) return h('span.rule-state', { title: 'Turned off in codeatlas/rules.yml' }, 'off');
  return null;
}

/** Render the rules of the group, in folded topics (open while searching or when there is one topic). The noisy tag explains itself on hover. */
function renderRows(rows: RuleEntryIpc[], d: RulesListIpc): void {
  const box = $('#rulesRows');
  if (!box) return;
  box.textContent = '';
  if (filter === 'suggested') { discover.render(box, project || (d.project || ''), () => render()); return; }
  const q = query.trim().toLowerCase();
  const list = rows.filter((r) => !q || `${r.id} ${titleOf(r)} ${r.message} ${r.category || ''} ${r.languages.join(' ')}`.toLowerCase().includes(q));
  if (!list.length) {
    box.appendChild(h('div.empty-state', icon('info'), h('span', q ? 'No rules match.' : filter === 'project' ? 'No project rules yet. Adopt some from Suggested, describe one in plain English, or customize a bundled rule.' : 'No rules here.')));
    return;
  }
  /** The topic of a rule: its category, or the tool for other analyzers. */
  const topicOf = (r: RuleEntryIpc) => (r.category === 'external' ? (r.id.split(':')[0] || 'external') : r.category && CAT_LABEL[r.category] ? r.category : r.origin === 'project' ? 'project' : r.category || '');
  /** A topic's label. */
  const topicLabel = (t: string) => (filter === 'external' ? t : CAT_LABEL[t] || t);
  const topics = new Map<string, RuleEntryIpc[]>();
  for (const r of list) { const t = topicOf(r); (topics.get(t) || topics.set(t, []).get(t)!).push(r); }
  const single = topics.size === 1;
  for (const [t, items] of [...topics.entries()].sort((a, b) => topicLabel(a[0]).localeCompare(topicLabel(b[0])))) {
    items.sort((a, b) => Number(a.disabled || a.overridden) - Number(b.disabled || b.overridden) || matchesOf(b.id) - matchesOf(a.id) || (SEV_RANK[a.effectiveSeverity] ?? 9) - (SEV_RANK[b.effectiveSeverity] ?? 9) || titleOf(a).localeCompare(titleOf(b)));
    const key = `${filter}:${t}`;
    const isOpen = single || !!q || openTopics.has(key);
    const hits = items.reduce((n, r) => n + (r.disabled ? 0 : matchesOf(r.id)), 0);
    const head = h('button.rules-topic' + (isOpen ? '.open' : ''), { 'data-topic': t, 'aria-expanded': String(isOpen), onclick: () => { if (openTopics.has(key)) openTopics.delete(key); else openTopics.add(key); renderRows(rows, d); } },
      icon(isOpen ? 'arrow-down' : 'arrow-up'), h('span.grow', topicLabel(t)), h('span.muted.small', `${plural(items.length, 'rule')}${hits ? ` · ${plural(hits, 'finding')}` : ''}`));
    box.appendChild(head);
    if (!isOpen) continue;
    const ul = h('ul.rule-rows');
    for (const r of items) {
      const k = `${r.origin}:${r.id}`;
      const rowOpen = open.has(k);
      const m = matchesOf(r.id);
      const li = h('li.rule-row', { 'data-rule': r.id, 'data-origin': r.origin, class: `rule-row${r.disabled ? ' off' : ''}${r.overridden ? ' shadowed' : ''}${rowOpen ? ' open' : ''}` },
        h('div.rule-line', { role: 'button', tabindex: 0, 'aria-expanded': String(rowOpen), title: `${r.message}\n${r.id}`, onclick: () => { if (rowOpen) open.delete(k); else open.add(k); renderRows(rows, d); } },
          (r as { origin: string }).origin === 'external' ? h('span') : ruleSwitch(r),
          sevIco(r.effectiveSeverity),
          h('div.rule-text', h('div.rule-title', titleOf(r)), h('div.rule-sub', h('span.rule-id', r.id), ...(stateBadge(r) ? [stateBadge(r)!] : []),
            ...((() => { const z = noise(r.id); return z.rate != null && z.rate > 0.1 ? [h('span.rule-noisy', { 'data-tip': `Noisy: ${Math.round(z.rate * 100)} % of its findings here were marked not useful or false positive.\nOver 10 % developers stop trusting a rule: narrow it, use it for new code only, or turn it off.` }, 'noisy')] : []; })()))),
          h('span.rule-matches', { title: r.disabled ? 'Turned off' : r.overridden ? 'Replaced by the project rule' : `${m} findings in this repository` }, r.disabled ? 'off' : r.overridden ? '—' : String(m))));
      if (rowOpen && (r as { origin: string }).origin !== 'external') li.appendChild(detail(r, d));
      ul.appendChild(li);
    }
    box.appendChild(ul);
  }
}

/** Wire up (nothing static yet; kept for symmetry with other views). */
export function init(): void { /* rendered on demand */ }

/** Forget the loaded rule list (reload on next render) and the last discovery run. */
export function invalidate(): void { data = null; loadedFor = ''; discover.invalidate(); }

/** Show the Suggested list (discover rules and limits for this codebase). */
export function showSuggested(): void { filter = 'suggested'; discover.invalidate(); render(); }

/** Show one group of rules (project, bundled, analysis, external). */
export function showGroup(g: 'project' | 'bundled' | 'analysis' | 'external'): void { filter = g; render(); }
