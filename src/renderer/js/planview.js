/* Code Atlas renderer — the proposal's plan document (slides over the canvas). */
(function () {
  'use strict';
  const CA = (window.CA = window.CA || {});
  const { h } = CA;
  const app = () => CA.app;

  function mdBlock(title, text) {
    if (!text || (Array.isArray(text) && !text.length)) return null;
    const body = Array.isArray(text) ? text.map((t) => '- ' + (typeof t === 'string' ? t : JSON.stringify(t))).join('\n') : String(text);
    return h('div', h('h4', title), h('div.md', { html: CA.md(body) }));
  }

  function render() {
    const panel = CA.$('#planPanel');
    const st = app().state;
    const active = app().activeProposals();
    panel.textContent = '';
    panel.appendChild(h('button.close.icon', { onclick: () => toggle(false), title: 'Close' }, '✕'));
    if (!active.length) {
      panel.appendChild(h('h2', 'No proposal selected'));
      panel.appendChild(h('p.muted', 'Load a proposal (codeatlas.proposal/v1 JSON) and pick it in the toolbar. Its plan document — summary, motivation, approach, steps, risks and testing — appears here.'));
      return;
    }
    for (const p of active) {
      const plan = p.plan || {};
      panel.appendChild(h('h2', p.title));
      panel.appendChild(h('div.meta',
        h('span', 'status: ', h('b', p.status || 'draft')),
        p.author ? h('span', 'by ' + p.author) : null,
        p.created ? h('span', new Date(p.created).toLocaleString()) : null,
        p.base && p.base.index_rev ? h('span', 'base ' + p.base.index_rev + (p.base.branch ? ` (${p.base.branch})` : '')) : null,
        h('span', CA.plural(p.changes.length, 'change'))));
      const v = p._validation || { errors: [], warnings: [] };
      const overlayWarn = (st.overlay && st.overlay.warnings || []).filter((w) => w.proposal === p.id);
      for (const e of v.errors) panel.appendChild(h('div.err', e));
      for (const w of overlayWarn) panel.appendChild(h('div.warn', (w.change ? w.change + ': ' : '') + w.message));
      if (v.warnings.length) panel.appendChild(h('details', h('summary.muted.small', `${v.warnings.length} format notes`), ...v.warnings.map((w) => h('div.warn', w))));

      for (const [title, key] of [['Summary', 'summary'], ['Motivation', 'motivation'], ['Approach', 'approach']]) {
        const b = mdBlock(title, plan[key]);
        if (b) panel.appendChild(b);
      }
      if (plan.steps && plan.steps.length) {
        panel.appendChild(h('h4', 'Steps'));
        plan.steps.forEach((s, i) => {
          const changes = p.changes.filter((c) => c.step === s.id || (s.changes || []).includes(c.id));
          panel.appendChild(h('div.step',
            h('div.step-title', `${i + 1}. ${s.title || s.id}`),
            s.detail ? h('div.md', { html: CA.md(s.detail) }) : null,
            changes.length ? h('div.row', { style: { marginTop: '4px' } }, ...changes.map((c) =>
              h('button.tiny', { onclick: () => app().focusChange(p, c), title: CodeAtlas.proposal.describe(c) }, `${c.id} · ${c.op}`))) : null));
        });
      }
      for (const [title, key] of [['Risks', 'risks'], ['Testing', 'testing'], ['Rollout', 'rollout'], ['Open questions', 'open_questions'], ['Out of scope', 'out_of_scope'], ['Alternatives considered', 'alternatives']]) {
        const b = mdBlock(title, plan[key]);
        if (b) panel.appendChild(b);
      }
      const impactBox = h('div');
      panel.appendChild(h('div.actions',
        h('button.primary', { onclick: () => {
          const seeds = CodeAtlas.proposal.impactSeeds(p, st.base);
          if (!seeds.length) { impactBox.textContent = 'This proposal only adds new code — nothing existing depends on it yet.'; return; }
          CA.sidebar.runImpact(seeds, p.title, { target: impactBox });
        } }, 'Impact of this proposal'),
        h('button', { onclick: () => app().saveReviewedProposal(p) }, 'Save reviewed proposal…')));
      panel.appendChild(impactBox);
    }
  }

  function toggle(force) {
    const panel = CA.$('#planPanel');
    const show = force == null ? panel.hidden : force;
    panel.hidden = !show;
    CA.$('#btnPlan').textContent = show ? 'Proposal ◂' : 'Proposal ▸';
    if (show) render();
  }

  CA.plan = { render, toggle, isOpen: () => !CA.$('#planPanel').hidden };
})();
