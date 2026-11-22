/* Code Atlas renderer — left panel: kind / relation / confidence chips. */
import { $, h, css } from './util.js';
import { kindColor, relColor } from './palette.js';
import { KINDS, KIND_INFO, RELATIONS, RELATION_INFO, CONFIDENCES } from '../../shared/model.js';
import type { AppStateRenderer } from './context.js';
import { findingCategory } from '../../shared/aggregate.js';

const SEVERITIES = ['error', 'warning', 'info', 'hint'];
const SEV_DESC: Record<string, string> = { error: 'Rule errors', warning: 'Rule warnings', info: 'Informational findings (docs rules use this)', hint: 'Hints' };

const LEVEL_LABELS: Record<string, string> = { folder: 'Folders & projects', module: 'Modules', file: 'Files', type: 'Types', callable: 'Callables', value: 'Values' };
const GROUP_LABELS: Record<string, string> = { flow: 'Control flow', service: 'Cross-service', type: 'Types & inheritance', data: 'Data', meta: 'Metadata', structure: 'Structure', test: 'Tests' };
const CONF_DESC: Record<string, string> = {
  typed: 'Resolved by scope, package or import (local / scoped / import / typed receiver)',
  unique: 'Resolved because the name is unique in the project',
  ambiguous: 'Several candidates — drawn as dashed grey edges',
};

/** Does an object have an own property? */
const has = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o, k);

let showAbsent = false;

/** Render a group of filter chips. */
function chipGroup(box: HTMLElement, groups: Record<string, string>, members: Record<string, string[]>,
  counts: Record<string, number>, hidden: Set<string>, color: (k: string) => string, desc: (k: string) => string, onChange: () => void) {
  for (const g of Object.keys(groups)) {
    const list = (members[g] || []).filter((k) => showAbsent || counts[k]);
    if (!list.length) continue;
    box.appendChild(h('div.chip-group-label', groups[g]));
    for (const k of list) {
      const n = counts[k] || 0;
      const off = hidden.has(k);
      const chip = h('button.chip', {
        title: `${desc(k)}${n ? '' : ' — none in this index'}`,
        onclick: () => { if (!n) return; if (off) hidden.delete(k); else hidden.add(k); onChange(); },
      }, h('span.dot', { style: { background: color(k) } }), k.replace('_', ' '), n ? h('span.n', String(n)) : null);
      chip.classList.add(n ? 'present' : 'absent');
      if (off) chip.classList.add('off');
      box.appendChild(chip);
    }
  }
}

/** Render all filter chips. */
export function render(st: AppStateRenderer, onChange: () => void): void {
  const stats = st.model ? st.model.stats() : { kinds: {}, relations: {}, confidences: {} } as ReturnType<NonNullable<AppStateRenderer['model']>['stats']>;
  const f = st.filters;
  showAbsent = f.showAbsent;

  const kc = $('#kindChips');
  kc.textContent = '';
  const byLevel: Record<string, string[]> = {};
  for (const k of KINDS.concat(Object.keys(stats.kinds).filter((k) => !has(KIND_INFO, k)))) {
    const lvl = has(KIND_INFO, k) ? KIND_INFO[k].level : 'value';
    (byLevel[lvl] = byLevel[lvl] || []).push(k);
  }
  chipGroup(kc, LEVEL_LABELS, byLevel, stats.kinds, f.hiddenKinds, kindColor, (k) => (has(KIND_INFO, k) ? KIND_INFO[k].desc : k), onChange);
  kc.appendChild(h('button.link.small.show-absent', { onclick: () => { f.showAbsent = !f.showAbsent; onChange(); } }, f.showAbsent ? 'Hide kinds and relations not in this index' : 'Show all kinds and relations'));

  const rc = $('#relationChips');
  rc.textContent = '';
  const byGroup: Record<string, string[]> = {};
  for (const r of RELATIONS.concat(Object.keys(stats.relations).filter((r) => !has(RELATION_INFO, r)))) {
    const g = has(RELATION_INFO, r) ? RELATION_INFO[r].group : 'data';
    (byGroup[g] = byGroup[g] || []).push(r);
  }
  chipGroup(rc, GROUP_LABELS, byGroup, stats.relations, f.hiddenRelations, relColor,
    (r) => `${has(RELATION_INFO, r) ? RELATION_INFO[r].desc : r}${r === 'member' ? ' (shown in the inspector; containment is the drill-down itself)' : ''}`, onChange);

  const cc = $('#confidenceChips');
  cc.textContent = '';
  const confColor: Record<string, string> = { typed: css('--conf-typed'), unique: css('--conf-unique'), ambiguous: css('--conf-ambiguous') };
  for (const c of CONFIDENCES) {
    const n = stats.confidences[c] || 0;
    const off = f.hiddenConfidences.has(c);
    const chip = h('button.chip.conf', {
      title: CONF_DESC[c], style: { background: confColor[c], color: c === 'ambiguous' ? css('--text') : '#fff' },
      onclick: () => { if (off) f.hiddenConfidences.delete(c); else f.hiddenConfidences.add(c); onChange(); },
    }, c, h('span.n', String(n)));
    if (off) chip.classList.add('off');
    cc.appendChild(chip);
  }
  renderFindings(st, onChange);
}

/** Render one filter chip. */
function toggleChip(box: HTMLElement, label: string, n: number, off: boolean, color: string, title: string, onclick: () => void): void {
  const chip = h('button.chip', { title, onclick }, h('span.dot', { style: { background: color } }), label, h('span.n', String(n)));
  chip.classList.add(n ? 'present' : 'absent');
  if (off) chip.classList.add('off');
  box.appendChild(chip);
}

/** Findings: severity, category (Docs / rules / custom) and per-rule chips. */
function renderFindings(st: AppStateRenderer, onChange: () => void): void {
  const box = $('#findingChips');
  box.textContent = '';
  const all = (st.base && st.base.findings) || [];
  const f = st.filters;
  $('#findingCount').textContent = String(all.length);
  if (!all.length) { box.appendChild(h('div.muted.small', st.base ? 'No findings. Add rules in codeatlas/rules/ (see Code search ▸ Rule).' : '')); return; }
  const sev: Record<string, number> = {}, cat: Record<string, number> = {}, rule: Record<string, number> = {};
  for (const x of all) { sev[x.severity] = (sev[x.severity] || 0) + 1; cat[findingCategory(x)] = (cat[findingCategory(x)] || 0) + 1; rule[x.rule] = (rule[x.rule] || 0) + 1; }
  const tog = (set: Set<string>, k: string) => () => { if (set.has(k)) set.delete(k); else set.add(k); onChange(); };
  box.appendChild(h('div.chip-group-label', 'Severity'));
  for (const s of SEVERITIES) if (sev[s]) toggleChip(box, s, sev[s], f.hiddenSeverities.has(s), css('--sev-' + s) || css('--muted'), SEV_DESC[s], tog(f.hiddenSeverities, s));
  box.appendChild(h('div.chip-group-label', 'Category'));
  const CAT: Record<string, [string, string, string]> = {
    docs: ['Docs', css('--sev-docs'), 'Missing docstrings / doc comments (Settings ▸ Docs rules)'],
    design: ['Design', '#9333ea', 'Architecture and code design: cycles, layer rules, large or long code, smells (see the Design view)'],
  };
  for (const c of Object.keys(cat).sort()) toggleChip(box, (CAT[c] || [c])[0], cat[c], f.hiddenCategories.has(c), CAT[c] ? CAT[c][1] : css('--muted'),
    CAT[c] ? CAT[c][2] : `Findings in category "${c}"`, tog(f.hiddenCategories, c));
  const rules = Object.entries(rule).sort((a, b) => b[1] - a[1]);
  box.appendChild(h('div.chip-group-label', `Rules (${rules.length})`));
  for (const [r, n] of rules.slice(0, 40)) {
    const info = st.base!.rules && st.base!.rules.find((x) => x.id === r);
    toggleChip(box, r, n, f.hiddenRules.has(r), css('--sev-' + ((info && info.severity) || 'info')) || css('--muted'), info ? `${info.message}\n${info.source}` : r, tog(f.hiddenRules, r));
  }
  const cb = h('input', { type: 'checkbox', onchange: (e: Event) => { f.findingBadges = (e.target as HTMLInputElement).checked; onChange(); } }) as HTMLInputElement;
  cb.checked = f.findingBadges;
  box.appendChild(h('label.check', cb, ' Counts on boxes'));
}
