/* Code Atlas renderer — left panel: kind / relation / confidence chips. */
(function () {
  'use strict';
  const CA = (window.CA = window.CA || {});
  const { h } = CA;

  const LEVEL_LABELS = { folder: 'Folders & repos', module: 'Modules', file: 'Files', type: 'Types', callable: 'Callables', value: 'Values' };
  const GROUP_LABELS = { flow: 'Control flow', service: 'Cross-service', type: 'Types & inheritance', data: 'Data', meta: 'Metadata', structure: 'Structure', test: 'Tests' };

  /**
   * @param {object} st app state ({filters, model})
   * @param {() => void} onChange
   */
  function render(st, onChange) {
    const M = CodeAtlas.model;
    const stats = st.model ? st.model.stats() : { kinds: {}, relations: {}, confidences: {} };
    const f = st.filters;

    // ---- kinds, grouped by level; every catalogue kind is listed (absent ones greyed)
    const kc = CA.$('#kindChips');
    kc.textContent = '';
    const byLevel = {};
    const extra = Object.keys(stats.kinds).filter((k) => !M.KIND_INFO[k]);
    for (const k of M.KINDS.concat(extra)) {
      const lvl = (M.KIND_INFO[k] || { level: 'value' }).level;
      (byLevel[lvl] = byLevel[lvl] || []).push(k);
    }
    for (const lvl of Object.keys(LEVEL_LABELS)) {
      const list = byLevel[lvl] || [];
      if (!list.length) continue;
      kc.appendChild(h('div.chip-group-label', LEVEL_LABELS[lvl]));
      for (const k of list) {
        const n = stats.kinds[k] || 0;
        const off = f.hiddenKinds.has(k);
        const chip = h('button.chip', {
          title: `${(M.KIND_INFO[k] || {}).desc || k}${n ? '' : ' — none in this index'}`,
          onclick: () => { if (!n) return; off ? f.hiddenKinds.delete(k) : f.hiddenKinds.add(k); onChange(); },
        }, h('span.dot', { style: { background: CA.palette.kind(k) } }), k.replace('_', ' '), n ? h('span.n', String(n)) : null);
        chip.classList.add(n ? 'present' : 'absent');
        if (off) chip.classList.add('off');
        kc.appendChild(chip);
      }
    }

    // ---- relations, grouped
    const rc = CA.$('#relationChips');
    rc.textContent = '';
    const relExtra = Object.keys(stats.relations).filter((r) => !M.RELATION_INFO[r]);
    const byGroup = {};
    for (const r of M.RELATIONS.concat(relExtra)) {
      const g = (M.RELATION_INFO[r] || { group: 'data' }).group;
      (byGroup[g] = byGroup[g] || []).push(r);
    }
    for (const g of Object.keys(GROUP_LABELS)) {
      const list = byGroup[g] || [];
      if (!list.length) continue;
      rc.appendChild(h('div.chip-group-label', GROUP_LABELS[g]));
      for (const r of list) {
        const n = stats.relations[r] || 0;
        const off = f.hiddenRelations.has(r);
        const chip = h('button.chip', {
          title: `${(M.RELATION_INFO[r] || {}).desc || r}${r === 'member' ? ' (shown in the inspector; containment is the drill-down itself)' : ''}`,
          onclick: () => { if (!n) return; off ? f.hiddenRelations.delete(r) : f.hiddenRelations.add(r); onChange(); },
        }, h('span.dot', { style: { background: CA.palette.rel(r) } }), r.replace('_', ' '), n ? h('span.n', String(n)) : null);
        chip.classList.add(n ? 'present' : 'absent');
        if (off) chip.classList.add('off');
        rc.appendChild(chip);
      }
    }

    // ---- confidence
    const cc = CA.$('#confidenceChips');
    cc.textContent = '';
    const confColor = { typed: CA.css('--conf-typed'), unique: CA.css('--conf-unique'), ambiguous: CA.css('--conf-ambiguous') };
    const confDesc = {
      typed: 'Resolved by scope or import (ast-index: local / scoped / import)',
      unique: 'Resolved because the name is unique in the project',
      ambiguous: 'Several candidates — drawn as dashed grey edges',
    };
    for (const c of M.CONFIDENCES) {
      const n = stats.confidences[c] || 0;
      const off = f.hiddenConfidences.has(c);
      const chip = h('button.chip.conf', {
        title: confDesc[c], style: { background: confColor[c], color: c === 'ambiguous' ? CA.css('--text') : '#fff' },
        onclick: () => { off ? f.hiddenConfidences.delete(c) : f.hiddenConfidences.add(c); onChange(); },
      }, c, h('span.n', String(n)));
      if (off) chip.classList.add('off');
      cc.appendChild(chip);
    }
  }

  CA.filters = { render };
})();
