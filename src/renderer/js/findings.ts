/*
 * Code Atlas renderer — the Findings view, organised like a problems panel:
 *
 *   summary    counts by severity (errors, warnings, info, hints) and category
 *              pills (All, Docs, Design, Project); both filter the list and the graph
 *   list       one group per kind of problem (a rule) with a plain-language title,
 *              its count and actions (fix all with AI, about this rule); rows say only
 *              what is specific (symbol, file:line). Group by file or category too.
 *   selection  checkboxes on rows and groups; the selection bar fixes the selection
 *              with the AI assistant together (one prompt) or one by one (a queue)
 *   rules      the Rules sub-tab (rules.ts): what runs, where it comes from, on / off
 */
import * as falsepos from './falsepos.js';
import { $, $$, h, css, plural, toast, errText } from './util.js';
import { state, actions } from './context.js';
import { filterFindings, findingCategory } from '../../shared/aggregate.js';
import type { Finding, RuleSummary } from '../../shared/types.js';
import * as dock from './dock.js';
import * as ai from './ai.js';
import * as rules from './rules.js';
import * as workbench from './workbench.js';
import { icon, iconButton, type IconName } from './icons.js';

/** Display names, colours and explanations of the finding categories. */
export const CATEGORIES: Record<string, { label: string; color: () => string; desc: string }> = {
  docs: { label: 'Docs', color: () => css('--sev-docs'), desc: 'Missing docstrings, doc comments, file headers and folder READMEs' },
  design: { label: 'Design', color: () => '#0d9488', desc: 'Code design: dependency cycles, layer rules, long or large code and smells' },
  rules: { label: 'Project', color: () => css('--muted'), desc: 'Your own rules in codeatlas/rules/ and the extra rules folder' },
  health: { label: 'Health', color: () => '#0891b2', desc: 'Code health: complexity, CRAP (with coverage), maintainability, duplication, growth, git hotspots and hidden coupling' },
  security: { label: 'Security', color: () => '#dc2626', desc: 'Security weaknesses from the standards pack (CWE / OWASP Top 10:2025 tagged), when the project turns it on' },
  external: { label: 'Other analyzers', color: () => '#64748b', desc: 'Results of other analyzers read from their SARIF reports (ESLint, Ruff, Semgrep / Opengrep, CodeQL…)' },
};
/** The label of a category. */
export const categoryLabel = (c: string) => (CATEGORIES[c] ? CATEGORIES[c].label : c);

/** Severities, most serious first, with their plural label. */
const SEVERITIES: { id: Finding['severity']; label: string }[] = [
  { id: 'error', label: 'errors' }, { id: 'warning', label: 'warnings' }, { id: 'info', label: 'info' }, { id: 'hint', label: 'hints' },
];
const SEV_RANK: Record<string, number> = { error: 0, warning: 1, info: 2, hint: 3 };
/** The icon of a severity, coloured by CSS (`.sev-ico.<severity>`). */
export function sevIcon(s: string): SVGElement {
  const name: IconName = s === 'error' ? 'sev-error' : s === 'warning' ? 'sev-warning' : s === 'hint' ? 'sev-hint' : 'sev-info';
  return icon(name, `sev-ico s-${s}`);
}

/** Titles of the checks Code Atlas computes itself (their findings have no YAML rule). */
const BUILTIN_TITLES: Record<string, string> = {
  'design-cycle': 'Files in a dependency cycle', 'design-folder-cycle': 'Folders in a dependency cycle', 'design-layer': 'Layer rule broken', 'design-forbidden': 'Forbidden dependency', 'design-layer-skip': 'Layer skipped', 'health-dead-code': 'Never used',
  'design-long-function': 'Long function', 'design-many-params': 'Too many parameters', 'design-large-class': 'Large class', 'design-large-file': 'Large file',
  'design-high-fan-out': 'Calls too many other functions', 'design-zone-of-pain': 'Concrete and widely used (hard to change)',
  'health-complexity': 'Many paths (cyclomatic complexity)', 'health-cognitive': 'Hard to understand (cognitive complexity)', 'health-crap': 'Risky to change (CRAP)',
  'health-maintainability': 'Low maintainability index', 'health-big-o': 'Grows fast with input (estimated Big-O)', 'health-duplicate': 'Copied code',
  'health-hotspot': 'Hotspot: complex and changed often', 'health-change-coupling': 'Changes together without a dependency',
  'docs-folder-missing': 'Folder without a README', 'docs-missing': 'Missing documentation',
};

/** The rule summary of a rule id. */
export const ruleOf = (id: string): RuleSummary | undefined => ((state.base && state.base.rules) || []).find((r) => r.id === id);

/** A rule's plain-language title: its message without placeholders ("Missing doc comment: $NAME" → "Missing doc comment"). */
export function ruleTitle(id: string, message?: string): string {
  if (BUILTIN_TITLES[id]) return BUILTIN_TITLES[id];
  const msg = message != null ? message : (ruleOf(id) || { message: '' }).message || '';
  const t = msg.replace(/\s*[:—–-]\s*`?\$[A-Z_]+`?.*$/, '').replace(/\$[A-Z_]+/g, '…').replace(/`/g, '').trim();
  return t || id;
}

/** How the findings list is grouped. */
type GroupBy = 'category' | 'rule' | 'file';
let groupBy: GroupBy = 'rule';
let sub: 'list' | 'rules' = 'list';
let query = '';
/** Selected findings by key. */
const selected = new Set<string>();
/** Group keys the user collapsed. */
const collapsed = new Set<string>();
/** Finding keys (or "group:<rule>") whose details are open. */
const expanded = new Set<string>();
/** Rows shown per group before "Show more". */
const shownPerGroup = new Map<string, number>();
let lastClicked: string | null = null;

/** A stable key for a finding. */
export const findingKey = (f: Finding) => `${f.rule}|${f.file}|${f.line}|${f.endLine}`;

/** What is specific to one finding once its group says the rest ("Missing docstring: _add" → "_add"). */
function rowLabel(f: Finding): string {
  const m = f.message.replace(/`/g, '');
  if (groupBy !== 'rule') return m;
  const title = ruleTitle(f.rule);
  if (m.toLowerCase().startsWith(title.toLowerCase())) {
    const rest = m.slice(title.length).replace(/^\s*[:—–-]\s*/, '').trim();
    return rest || (f.node ? f.node.split(/::|\//).pop() || f.node : f.file.split('/').pop() || f.file);
  }
  // A generic prefix ("Missing documentation: folder lib (…)") says what the group title already says.
  const colon = m.indexOf(': ');
  return colon > 0 && colon < 40 ? m.slice(colon + 2) : m;
}

/** Dismiss a finding as not useful (or bring it back): hidden, and counted against its rule's noise rate. */
async function dismiss(f: Finding): Promise<void> {
  if (!state.root || !f.fp) return;
  const undo = state.filters.dismissed.has(f.fp);
  try {
    const fb = await window.atlas.findingFeedback(state.root, undo ? { undismiss: { rule: f.rule, fp: f.fp } } : { dismiss: { rule: f.rule, fp: f.fp } });
    state.filters.dismissed = new Set(fb.dismissed);
    if (!undo) toast('Dismissed as not useful — it counts toward the rule\'s noise rate (Rules tab)');
    actions.renderLevel(true);
  } catch (e) { toast(errText(e), 'error'); }
}

/** The findings the filters and the search let through, most serious first, then by file and line. */
function visible(): Finding[] {
  const all = (state.base && state.base.findings) || [];
  const q = query.trim().toLowerCase();
  return filterFindings(all, state.filters)
    .filter((f) => !q || `${f.message} ${f.rule} ${f.file} ${ruleTitle(f.rule)}`.toLowerCase().includes(q))
    .sort((a, b) => (SEV_RANK[a.severity] ?? 9) - (SEV_RANK[b.severity] ?? 9) || a.file.localeCompare(b.file) || a.line - b.line);
}

/** Group key and label of a finding for the current grouping (by problem: the rule's plain-language title). */
function groupOf(f: Finding): [string, string] {
  if (groupBy === 'rule') return [f.rule, ruleTitle(f.rule)];
  if (groupBy === 'file') return [f.file, f.file];
  const c = findingCategory(f);
  return [c, categoryLabel(c)];
}

/** The findings currently selected (only ones still in the index). */
export function selection(): Finding[] {
  return ((state.base && state.base.findings) || []).filter((f) => selected.has(findingKey(f)));
}

/** An empty state: an icon and a sentence. */
function empty(text: string, good = false): HTMLElement {
  return h('div.empty-state' + (good ? '.good' : ''), icon(good ? 'check2' : 'info'), h('span', text));
}

/** Summary: severity counts and category pills (both filter), and how many rules checked the code. Offers Show / Hide baselined and dismissed. Counts baselined, not useful and false positives as hidden. */
function renderSummary(all: Finding[]): void {
  const box = $('#findingSummary');
  if (!box) return;
  box.textContent = '';
  if (!state.base) { box.appendChild(empty('Open a repository to see its findings.')); return; }
  const f = state.filters;
  const sev: Record<string, number> = {}, cat: Record<string, number> = {};
  for (const x of all) { sev[x.severity] = (sev[x.severity] || 0) + 1; cat[findingCategory(x)] = (cat[findingCategory(x)] || 0) + 1; }
  const ran = (state.base.rules || []).filter((r) => r.kind === 'finding');
  const hit = ran.filter((r) => r.matches > 0).length;
  const hidden = ((state.base.findings || []).filter((x) => x.baselined || (x.fp && f.dismissed.has(x.fp)))).length;
  const ranLine = h('div.find-ran.small.muted', { id: 'rulesRan' }, `${ran.length} rules checked, ${hit} found something · `, h('button.link', { onclick: () => showSub('rules') }, 'Manage rules'),
    ...(hidden ? [' · ', h('button.link#showBaselined', { title: 'Findings recorded in codeatlas/baseline.json (they predate a rule adopted for new code only) or dismissed as not useful', onclick: () => { f.showBaselined = !f.showBaselined; actions.renderLevel(true); } }, f.showBaselined ? `Hide ${hidden} baselined / not useful / false positives` : `Show ${hidden} hidden (baselined, not useful, false positives)`)] : []));
  if (!all.length) {
    box.append(empty(ran.length ? `No problems found. ${ran.length} rules checked this repository.` : 'No rules ran. Check Settings ▸ Indexing or add rules in codeatlas/rules/.', true), ranLine);
    return;
  }
  // Severity counts: click to hide or show that severity (list and graph badges).
  box.appendChild(h('div.sev-bar', ...SEVERITIES.filter((s) => sev[s.id]).map((s) => h('button.sev-count' + (f.hiddenSeverities.has(s.id) ? '.off' : ''), {
    'data-sev': s.id, title: `${f.hiddenSeverities.has(s.id) ? 'Show' : 'Hide'} ${s.label}`, 'aria-pressed': String(!f.hiddenSeverities.has(s.id)),
    onclick: () => { if (f.hiddenSeverities.has(s.id)) f.hiddenSeverities.delete(s.id); else f.hiddenSeverities.add(s.id); actions.renderLevel(true); },
  }, sevIcon(s.id), h('b', String(sev[s.id])), h('span', s.label)))));
  // Category pills: All, or one category at a time.
  const cats = Object.keys(cat).sort((a, b) => cat[b] - cat[a]);
  const only = cats.length > 1 ? cats.find((c) => !f.hiddenCategories.has(c) && cats.every((k) => k === c || f.hiddenCategories.has(k))) : undefined;
  /** Show one category only, or all with null (filters the list and the graph). */
  const showOnly = (c: string | null) => { f.hiddenCategories.clear(); if (c) for (const k of cats) if (k !== c) f.hiddenCategories.add(k); actions.renderLevel(true); };
  box.appendChild(h('div.find-cats', { role: 'tablist' },
    h('button.find-cat' + (!only ? '.on' : ''), { 'data-cat': '', onclick: () => showOnly(null) }, 'All', h('span.n', String(all.length))),
    ...cats.map((c) => h('button.find-cat' + (only === c ? '.on' : ''), { 'data-cat': c, title: CATEGORIES[c] ? CATEGORIES[c].desc : c, onclick: () => showOnly(only === c ? null : c) },
      h('span.dot', { style: { background: CATEGORIES[c] ? CATEGORIES[c].color() : css('--muted') } }), categoryLabel(c), h('span.n', String(cat[c]))))));
  box.appendChild(ranLine);
}

/** Render the grouped, selectable list, most serious groups first. */
function renderList(list: Finding[]): void {
  const box = $('#findingList');
  if (!box) return;
  box.textContent = '';
  for (const k of [...selected]) if (!((state.base && state.base.findings) || []).some((f) => findingKey(f) === k)) selected.delete(k);
  const groups = new Map<string, { label: string; items: Finding[] }>();
  for (const f of list) {
    const [k, label] = groupOf(f);
    let g = groups.get(k);
    if (!g) groups.set(k, (g = { label, items: [] }));
    g.items.push(f);
  }
  /** The most serious severity rank in a group (lower is worse). */
  const worst = (items: Finding[]) => Math.min(...items.map((f) => SEV_RANK[f.severity] ?? 9));
  const order = [...groups.entries()].sort((a, b) => worst(a[1].items) - worst(b[1].items) || b[1].items.length - a[1].items.length || a[1].label.localeCompare(b[1].label));
  for (const [k, g] of order) box.appendChild(group(k, g.label, g.items, list));
  if (!list.length && state.base && (state.base.findings || []).length) box.appendChild(empty(query ? `Nothing matches "${query}".` : 'Every finding is hidden by the filters.'));
}

/** One group: header (select, severity, title, count, fix all, about the rule) and its rows. */
function group(k: string, label: string, items: Finding[], list: Finding[]): HTMLElement {
  const gid = `${groupBy}:${k}`;
  const n = items.filter((f) => selected.has(findingKey(f))).length;
  const cb = h('input', { type: 'checkbox', title: 'Select every finding in this group', 'aria-label': 'Select group', onclick: (e: Event) => e.stopPropagation(),
    onchange: (e: Event) => { const on = (e.target as HTMLInputElement).checked; for (const f of items) { if (on) selected.add(findingKey(f)); else selected.delete(findingKey(f)); } render(); } }) as HTMLInputElement;
  cb.checked = n > 0 && n === items.length;
  cb.indeterminate = n > 0 && n < items.length;
  const open = !collapsed.has(gid);
  const worst = items.reduce((w, f) => ((SEV_RANK[f.severity] ?? 9) < (SEV_RANK[w] ?? 9) ? f.severity : w), 'hint' as string);
  const lead = groupBy === 'rule' ? sevIcon(worst) : groupBy === 'file' ? icon('file') : h('span.dot', { style: { background: CATEGORIES[k] ? CATEGORIES[k].color() : css('--muted') } });
  const about = `group:${k}`;
  const docsOnly = items.every((f) => findingCategory(f) === 'docs');
  const head = h('div.find-group-head', { role: 'button', tabindex: 0, 'data-group': k, 'aria-expanded': String(open), title: groupBy === 'rule' ? `${label}\nRule: ${k}` : label,
    onclick: () => { if (open) collapsed.add(gid); else collapsed.delete(gid); render(); } },
    icon('chevron-right', 'twisty' + (open ? ' open' : '')), cb, lead,
    h('span.find-group-label', label), h('span.count', String(items.length)),
    h('span.find-group-actions',
      iconButton(docsOnly ? 'edit' : 'sparkle', `${docsOnly ? 'Write these docs' : 'Fix these'} with AI (${plural(items.length, 'finding')})`, () => ai.fixTogether(items, label), { cls: 'find-fix' }),
      ...(groupBy === 'rule' ? [iconButton('info', expanded.has(about) ? 'Hide the rule' : 'About this rule: why it matters, where it comes from, turn it off', () => { if (expanded.has(about)) expanded.delete(about); else expanded.add(about); collapsed.delete(gid); render(); }, { cls: 'find-about' + (expanded.has(about) ? ' on' : '') })] : [])));
  const sec = h('div.find-group' + (open ? '.open' : ''), head);
  if (groupBy === 'rule' && expanded.has(about) && items[0]) sec.appendChild(rules.findingPanel(items[0], { group: true }));
  if (open) {
    const limit = shownPerGroup.get(gid) || 100;
    const ul = h('ul.find-rows');
    for (const f of items.slice(0, limit)) ul.appendChild(row(f, list));
    sec.appendChild(ul);
    if (items.length > limit) sec.appendChild(h('button.link.small.more', { onclick: () => { shownPerGroup.set(gid, limit + 200); render(); } }, `Show ${Math.min(200, items.length - limit)} more…`));
  }
  return sec;
}

/** One finding row: checkbox, what is specific with its location, hover actions, and its details. Has Not useful. Has False positive (✕). */
function row(f: Finding, list: Finding[]): HTMLElement {
  const key = findingKey(f);
  const cb = h('input', { type: 'checkbox', title: 'Select (Shift-click selects a range)', 'aria-label': 'Select finding', onclick: (e: MouseEvent) => {
    e.stopPropagation();
    const on = (e.target as HTMLInputElement).checked;
    if (e.shiftKey && lastClicked) {
      const ks = list.map(findingKey);
      const [a, b] = [ks.indexOf(lastClicked), ks.indexOf(key)].sort((x, y) => x - y);
      if (a >= 0) for (const k of ks.slice(a, b + 1)) { if (on) selected.add(k); else selected.delete(k); }
    } else if (on) selected.add(key); else selected.delete(key);
    lastClicked = key;
    render();
  } }) as HTMLInputElement;
  cb.checked = selected.has(key);
  const open = expanded.has(key);
  const name = f.file.split('/').pop() || f.file;
  const meta = groupBy === 'rule' ? `${name}:${f.line}` : groupBy === 'file' ? `line ${f.line} · ${ruleTitle(f.rule)}` : `${name}:${f.line} · ${ruleTitle(f.rule)}`;
  const li = h('li.find-row' + (selected.has(key) ? '.sel' : '') + (open ? '.open' : ''), { 'data-key': key, 'data-rule': f.rule, 'data-category': findingCategory(f) },
    h('div.find-line', { title: `${f.message}\n${f.file}:${f.line}\nRule: ${f.rule}${f.note ? `\n${f.note}` : ''}\nClick: show it in the code`, onclick: () => go(f) },
      cb,
      ...(groupBy === 'rule' ? [] : [sevIcon(f.severity)]),
      h('div.find-text', h('div.find-msg', rowLabel(f)), h('div.find-meta', meta)),
      h('span.find-actions',
        findingCategory(f) === 'docs'
          ? iconButton('edit', 'Write this doc with AI', () => ai.fixTogether([f], 'docs'), { cls: 'find-fix' })
          : iconButton('sparkle', 'Fix this finding with AI', () => ai.fixTogether([f], ''), { cls: 'find-fix' }),
        ...(f.fp ? [iconButton('minus', state.filters.dismissed.has(f.fp) ? 'Not useful (dismissed) — click to bring it back' : 'Not useful: hide it and count it against the rule (it shows how noisy each rule is)', () => { void dismiss(f); }, { cls: 'find-dismiss' + (state.filters.dismissed.has(f.fp) ? ' on' : '') })] : []),
        ...(f.fp && findingCategory(f) !== 'docs' ? [iconButton('x', falsepos.isFalsePositive(f) ? 'False positive — click to bring it back' : 'False positive: the code is right and the rule is wrong here. Hides it and keeps it to improve the rule.', () => { if (falsepos.isFalsePositive(f)) void falsepos.unmark({ rule: f.rule, fp: f.fp! }); else void falsepos.mark(f); }, { cls: 'find-fp' + (falsepos.isFalsePositive(f) ? ' on' : '') })] : []),
        iconButton('info', open ? 'Hide details' : 'Why it matters, the suggested fix and the rule', () => { if (open) expanded.delete(key); else expanded.add(key); render(); }, { cls: 'find-more' + (open ? ' on' : '') }))));
  if (f.baselined) li.classList.add('baselined');
  if (open) li.appendChild(rules.findingPanel(f));
  return li;
}

/** Reveal a finding's node and open its code. */
function go(f: Finding): void {
  if (f.node && state.model && state.model.get(f.node)) actions.reveal(f.node);
  void dock.openFile(f.file, f.line, f.endLine);
}

/** The selection bar (shown while anything is selected): count, Fix together, Fix one by one, docs only, clear. */
function renderBar(): void {
  const bar = $('#findingSelBar');
  if (!bar) return;
  const sel = selection();
  bar.hidden = !sel.length;
  bar.textContent = '';
  const listBox = $('#findingList');
  if (listBox) listBox.classList.toggle('selecting', sel.length > 0);
  if (!sel.length) return;
  const docs = sel.filter((f) => findingCategory(f) === 'docs').length;
  bar.append(
    h('span.sel-n', `${sel.length} selected`),
    h('button.tiny.primary#fixTogether', { title: 'One prompt in the AI chat with every selected finding (edits are reviewable and revertible)', onclick: () => fixTogether() }, icon('sparkle'), 'Fix together'),
    h('button.tiny#fixOneByOne', { title: 'Work through the selection one finding at a time in one chat: progress, skip and stop; each fix has its own diff', onclick: () => fixOneByOne() }, icon('list'), 'Fix one by one'),
    ...(docs && docs < sel.length ? [h('button.tiny#fixDocs', { title: 'Write only the missing docs of the selection', onclick: () => ai.fixTogether(sel.filter((f) => findingCategory(f) === 'docs'), 'docs') }, icon('edit'), `Docs only (${docs})`)] : []),
    iconButton('x', 'Clear the selection', () => { selected.clear(); render(); }));
}

/** Command: fix the selection together in one prompt. */
export function fixTogether(): void {
  const sel = selection();
  if (!sel.length) { toast('Select findings first (checkboxes in the Findings view)'); return; }
  ai.fixTogether(sel, '');
}
/** Command: fix the selection one by one (a queue in one chat). */
export function fixOneByOne(): void {
  const sel = selection();
  if (!sel.length) { toast('Select findings first (checkboxes in the Findings view)'); return; }
  void ai.fixQueue(sel);
}
/** Command: select every finding the filters show. */
export function selectAllShown(): void {
  for (const f of visible()) selected.add(findingKey(f));
  render();
}
/** Clear the selection. */
export function clearSelection(): void { selected.clear(); render(); }

/** Switch between the Findings and Rules sub-tabs (and refresh the title-bar actions). */
export function showSub(s: 'list' | 'rules'): void {
  sub = s;
  for (const b of $$<HTMLElement>('#findingsTabs [data-sub]')) b.classList.toggle('on', b.dataset.sub === s);
  for (const p of $$<HTMLElement>('[data-view="findings"] [data-subpane]')) p.hidden = p.dataset.subpane !== s;
  if (s === 'rules') rules.render();
  workbench.refreshHeader();
}

/** Re-render the view (summary, list, selection bar) and the count in the title bar. */
export function render(): void {
  if (!$('#findingList')) return;
  const all = (state.base && state.base.findings) || [];
  $('#findingCount').textContent = String(all.length);
  const list = visible();
  renderSummary(all);
  renderList(list);
  renderBar();
  const tools = document.querySelector<HTMLElement>('.find-tools');
  if (tools) tools.hidden = !all.length;
  const sa = $('#findingSelectAll') as HTMLButtonElement | null;
  if (sa) { sa.disabled = !list.length; sa.textContent = `Select all (${list.length})`; }
  const g = $('#findingGroup') as HTMLSelectElement | null;
  if (g && g.value !== groupBy) g.value = groupBy;
  workbench.setViewBadge('findings', all.length ? String(all.length) : '');
  if (sub === 'rules') rules.render();
}

/** Wire the static controls and the title-bar actions. */
export function init(): void {
  const g = $('#findingGroup') as HTMLSelectElement | null;
  if (g) { g.value = groupBy; g.onchange = () => { groupBy = g.value as GroupBy; render(); }; }
  const sa = $('#findingSelectAll');
  if (sa) sa.onclick = () => selectAllShown();
  const q = $('#findingSearch') as HTMLInputElement | null;
  if (q) q.oninput = () => { query = q.value; render(); };
  for (const b of $$<HTMLElement>('#findingsTabs [data-sub]')) b.onclick = () => showSub(b.dataset.sub as 'list' | 'rules');
  rules.init();
  workbench.setViewActions('findings', () => [
    { icon: 'filter', title: 'More filters (by rule) and graph badges', on: !!(document.querySelector('.find-filters') as HTMLDetailsElement | null)?.open, run: () => { const d = document.querySelector('.find-filters') as HTMLDetailsElement | null; if (d) { showSub('list'); d.open = !d.open; } } },
    { icon: 'wand', title: 'Fix every shown finding with AI…', run: () => (document.getElementById('fixShown') as HTMLButtonElement | null)?.click() },
    { icon: 'refresh', title: 'Re-index (run the rules again)', run: () => { void actions.reindex(); } },
  ]);
}

/** Test hook. */
export const _test = { /** Keys of the selected findings. */ selected: () => [...selected], /** Current grouping. */ groupBy: () => groupBy };
