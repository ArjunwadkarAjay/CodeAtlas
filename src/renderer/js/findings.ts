/*
 * Code Atlas renderer — the Findings view: a summary (counts per category and
 * how many rules ran), findings grouped by category, rule or file with
 * checkboxes, and a selection bar that fixes the selection with the AI
 * assistant together (one prompt) or one by one (a queue in one chat). The
 * Rules sub-tab (rules.ts) lists every rule that ran.
 */
import { $, $$, h, css, plural, short, toast } from './util.js';
import { state, actions } from './context.js';
import { filterFindings, findingCategory } from '../../shared/aggregate.js';
import type { Finding, RuleSummary } from '../../shared/types.js';
import * as dock from './dock.js';
import * as ai from './ai.js';
import * as rules from './rules.js';

/** Display names, colours and explanations of the finding categories. */
export const CATEGORIES: Record<string, { label: string; color: () => string; desc: string }> = {
  docs: { label: 'Docs', color: () => css('--sev-docs'), desc: 'Missing docstrings, doc comments and folder READMEs (Settings ▸ Indexing ▸ Documentation rules)' },
  design: { label: 'Design', color: () => '#9333ea', desc: 'Code design: dependency cycles, layer rules, large or long code and smells (see the Design view)' },
  rules: { label: 'Project', color: () => css('--muted'), desc: 'Findings from your own rules in codeatlas/rules/ and the extra rules folder' },
};
/** The label of a category. */
export const categoryLabel = (c: string) => (CATEGORIES[c] ? CATEGORIES[c].label : c);

/** How the findings list is grouped. */
type GroupBy = 'category' | 'rule' | 'file';
let groupBy: GroupBy = 'category';
let sub: 'list' | 'rules' = 'list';
/** Selected findings by key. */
const selected = new Set<string>();
/** Group keys the user collapsed. */
const collapsed = new Set<string>();
/** Finding keys whose rule panel is open. */
const expanded = new Set<string>();
/** Rows shown per group before "Show more". */
const shownPerGroup = new Map<string, number>();
let lastClicked: string | null = null;

/** A stable key for a finding. */
export const findingKey = (f: Finding) => `${f.rule}|${f.file}|${f.line}|${f.endLine}`;

/** The findings the filters let through, sorted by file and line. */
function visible(): Finding[] {
  const all = (state.base && state.base.findings) || [];
  return filterFindings(all, state.filters).slice().sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line);
}

/** The rule summary of a rule id. */
export const ruleOf = (id: string): RuleSummary | undefined => ((state.base && state.base.rules) || []).find((r) => r.id === id);

/** Group key and label of a finding for the current grouping. */
function groupOf(f: Finding): [string, string] {
  if (groupBy === 'rule') { const r = ruleOf(f.rule); return [f.rule, r && r.message ? `${f.rule} — ${short(r.message.replace(/\$[A-Z_]+/g, '…'), 60)}` : f.rule]; }
  if (groupBy === 'file') return [f.file, f.file];
  const c = findingCategory(f);
  return [c, categoryLabel(c)];
}

/** The findings currently selected (only ones still in the index). */
export function selection(): Finding[] {
  return ((state.base && state.base.findings) || []).filter((f) => selected.has(findingKey(f)));
}

/** Summary line: total, per category and how many rules ran. */
function renderSummary(all: Finding[]): void {
  const box = $('#findingSummary');
  if (!box) return;
  box.textContent = '';
  if (!state.base) { box.appendChild(h('div.muted.small', 'Open a repository to see findings.')); return; }
  const cat: Record<string, number> = {};
  for (const f of all) cat[findingCategory(f)] = (cat[findingCategory(f)] || 0) + 1;
  const ran = (state.base.rules || []).filter((r) => r.kind === 'finding');
  const hit = ran.filter((r) => r.matches > 0).length;
  const analysis = all.filter((f) => !ruleOf(f.rule)).map((f) => f.rule);
  box.appendChild(h('div.find-total', h('b', String(all.length)), ` ${all.length === 1 ? 'finding' : 'findings'}`,
    ...Object.keys(cat).sort().map((c) => h('span.find-cat', { title: CATEGORIES[c] ? CATEGORIES[c].desc : c }, h('span.dot', { style: { background: CATEGORIES[c] ? CATEGORIES[c].color() : css('--muted') } }), `${categoryLabel(c)} ${cat[c]}`))));
  box.appendChild(h('div.small.muted', { id: 'rulesRan' },
    `Rules ran: ${ran.length} (${hit} with matches)`, new Set(analysis).size ? ` · ${new Set(analysis).size} built-in checks (cycles, layers, size, coupling)` : '', ' · ',
    h('button.link', { onclick: () => showSub('rules') }, 'see rules')));
  if (!all.length) box.appendChild(h('div.muted.small', ran.length ? `Nothing matched: ${ran.length} rules ran on this repository and found no problems.` : 'No rules ran. Check Settings ▸ Indexing (documentation rules) or add rules in codeatlas/rules/.'));
}

/** Render the grouped, selectable list. */
function renderList(list: Finding[]): void {
  const box = $('#findingList');
  if (!box) return;
  box.textContent = '';
  const keys = new Set(list.map(findingKey));
  for (const k of [...selected]) if (!((state.base && state.base.findings) || []).some((f) => findingKey(f) === k)) selected.delete(k);
  const groups = new Map<string, { label: string; items: Finding[] }>();
  for (const f of list) {
    const [k, label] = groupOf(f);
    let g = groups.get(k);
    if (!g) groups.set(k, (g = { label, items: [] }));
    g.items.push(f);
  }
  const order = [...groups.entries()].sort((a, b) => b[1].items.length - a[1].items.length || a[0].localeCompare(b[0]));
  for (const [k, g] of order) {
    const gid = `${groupBy}:${k}`;
    const n = g.items.filter((f) => selected.has(findingKey(f))).length;
    const cb = h('input', { type: 'checkbox', title: 'Select every finding in this group', onclick: (e: Event) => e.stopPropagation(),
      onchange: (e: Event) => { const on = (e.target as HTMLInputElement).checked; for (const f of g.items) { if (on) selected.add(findingKey(f)); else selected.delete(findingKey(f)); } render(); } }) as HTMLInputElement;
    cb.checked = n > 0 && n === g.items.length;
    cb.indeterminate = n > 0 && n < g.items.length;
    const open = !collapsed.has(gid);
    const head = h('div.find-group-head', { role: 'button', tabindex: 0, 'data-group': k, onclick: () => { if (open) collapsed.add(gid); else collapsed.delete(gid); render(); } },
      h('span.twisty', open ? '▾' : '▸'), cb, h('span.find-group-label', g.label), h('span.count', String(g.items.length)));
    const sec = h('div.find-group', head);
    if (open) {
      const limit = shownPerGroup.get(gid) || 100;
      const ul = h('ul.find-rows');
      for (const f of g.items.slice(0, limit)) ul.appendChild(row(f, list));
      sec.appendChild(ul);
      if (g.items.length > limit) sec.appendChild(h('button.link.small', { onclick: () => { shownPerGroup.set(gid, limit + 200); render(); } }, `Show ${Math.min(200, g.items.length - limit)} more…`));
    }
    box.appendChild(sec);
  }
  if (!list.length && state.base && (state.base.findings || []).length) box.appendChild(h('div.muted.small', 'Every finding is hidden by the filters.'));
  void keys;
}

/** One finding row: checkbox, severity, message, location and an expandable rule panel. */
function row(f: Finding, list: Finding[]): HTMLElement {
  const key = findingKey(f);
  const cb = h('input', { type: 'checkbox', title: 'Select (Shift-click selects a range)', onclick: (e: MouseEvent) => {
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
  const li = h('li.find-row', { 'data-key': key, 'data-rule': f.rule, 'data-category': findingCategory(f) },
    h('div.find-line',
      cb,
      h('span.sev', { title: f.severity, style: { background: css('--sev-' + f.severity) || css('--muted') } }),
      h('button.find-msg', { title: 'Show on the graph and open the code', onclick: () => go(f) }, f.message),
      h('button.link.find-loc', { title: `${f.file}:${f.line}`, onclick: () => { void dock.openFile(f.file, f.line, f.endLine); } }, `${short(f.file.split('/').pop(), 28)}:${f.line}`),
      h('button.icon.tiny.find-more', { title: open ? 'Hide the rule' : 'Show the rule behind this finding', 'aria-expanded': String(open), onclick: () => { if (open) expanded.delete(key); else expanded.add(key); render(); } }, open ? '▾' : 'ⓘ')));
  if (open) li.appendChild(rules.findingPanel(f));
  return li;
}

/** Reveal a finding's node and open its code. */
function go(f: Finding): void {
  if (f.node && state.model && state.model.get(f.node)) actions.reveal(f.node);
  void dock.openFile(f.file, f.line, f.endLine);
}

/** The selection bar (shown while anything is selected). */
function renderBar(): void {
  const bar = $('#findingSelBar');
  if (!bar) return;
  const sel = selection();
  bar.hidden = !sel.length;
  bar.textContent = '';
  if (!sel.length) return;
  const docs = sel.filter((f) => findingCategory(f) === 'docs').length;
  bar.append(
    h('span.sel-n', `${sel.length} selected`),
    h('button.primary.tiny#fixTogether', { title: 'One prompt in the AI chat with every selected finding (Auto mode: edits are reviewable and revertible)', onclick: () => fixTogether() }, 'Fix together'),
    h('button.tiny#fixOneByOne', { title: 'Work through the selection one finding at a time in one chat: progress, skip and stop; each fix has its own diff', onclick: () => fixOneByOne() }, 'Fix one by one'),
    ...(docs ? [h('button.tiny#fixDocs', { title: 'Write the missing docs of the selected docs findings', onclick: () => ai.fixTogether(sel.filter((f) => findingCategory(f) === 'docs'), 'docs') }, `Add docs (${docs})`)] : []),
    h('button.tiny.ghost', { onclick: () => { selected.clear(); render(); } }, 'Clear'));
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

/** Switch between the Findings and Rules sub-tabs. */
export function showSub(s: 'list' | 'rules'): void {
  sub = s;
  for (const b of $$<HTMLElement>('#findingsTabs [data-sub]')) b.classList.toggle('on', b.dataset.sub === s);
  for (const p of $$<HTMLElement>('[data-view="findings"] [data-subpane]')) p.hidden = p.dataset.subpane !== s;
  if (s === 'rules') rules.render();
}

/** Re-render the view (summary, list, bar). */
export function render(): void {
  if (!$('#findingList')) return;
  const all = (state.base && state.base.findings) || [];
  $('#findingCount').textContent = String(all.length);
  const list = visible();
  renderSummary(all);
  renderList(list);
  renderBar();
  const sa = $('#findingSelectAll') as HTMLButtonElement | null;
  if (sa) { sa.disabled = !list.length; sa.textContent = `Select all shown (${list.length})`; }
  if (sub === 'rules') rules.render();
}

/** Wire the static controls. */
export function init(): void {
  const g = $('#findingGroup') as HTMLSelectElement | null;
  if (g) g.onchange = () => { groupBy = g.value as GroupBy; render(); };
  const sa = $('#findingSelectAll');
  if (sa) sa.onclick = () => selectAllShown();
  for (const b of $$<HTMLElement>('#findingsTabs [data-sub]')) b.onclick = () => showSub(b.dataset.sub as 'list' | 'rules');
  rules.init();
}

/** Test hook. */
export const _test = { /** Keys of the selected findings. */ selected: () => [...selected], /** Current grouping. */ groupBy: () => groupBy, plural };
