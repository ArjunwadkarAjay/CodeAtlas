/* Code Atlas renderer — left panel: kind / relation / confidence chips. */
import { $, h, css } from './util.js';
import { kindColor, relColor } from './palette.js';
import { KINDS, KIND_INFO, RELATIONS, RELATION_INFO, CONFIDENCES } from '../../shared/model.js';
import type { AppStateRenderer } from './context.js';

const LEVEL_LABELS: Record<string, string> = { folder: 'Folders & projects', module: 'Modules', file: 'Files', type: 'Types', callable: 'Callables', value: 'Values' };
const GROUP_LABELS: Record<string, string> = { flow: 'Control flow', service: 'Cross-service', type: 'Types & inheritance', data: 'Data', meta: 'Metadata', structure: 'Structure', test: 'Tests' };
const CONF_DESC: Record<string, string> = {
  typed: 'Resolved by scope, package or import (local / scoped / import / typed receiver)',
  unique: 'Resolved because the name is unique in the project',
  ambiguous: 'Several candidates — drawn as dashed grey edges',
};

const has = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o, k);

function chipGroup(box: HTMLElement, groups: Record<string, string>, members: Record<string, string[]>,
  counts: Record<string, number>, hidden: Set<string>, color: (k: string) => string, desc: (k: string) => string, onChange: () => void) {
  for (const g of Object.keys(groups)) {
    const list = members[g] || [];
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

export function render(st: AppStateRenderer, onChange: () => void): void {
  const stats = st.model ? st.model.stats() : { kinds: {}, relations: {}, confidences: {} } as ReturnType<NonNullable<AppStateRenderer['model']>['stats']>;
  const f = st.filters;

  const kc = $('#kindChips');
  kc.textContent = '';
  const byLevel: Record<string, string[]> = {};
  for (const k of KINDS.concat(Object.keys(stats.kinds).filter((k) => !has(KIND_INFO, k)))) {
    const lvl = has(KIND_INFO, k) ? KIND_INFO[k].level : 'value';
    (byLevel[lvl] = byLevel[lvl] || []).push(k);
  }
  chipGroup(kc, LEVEL_LABELS, byLevel, stats.kinds, f.hiddenKinds, kindColor, (k) => (has(KIND_INFO, k) ? KIND_INFO[k].desc : k), onChange);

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
}
