/* Code Atlas renderer — the proposal's plan document (slides over the canvas). */
import { $, h, md, plural } from './util.js';
import { state, actions } from './context.js';
import { runImpact } from './sidebar.js';
import { describe as describeChange, impactSeeds, orderedChanges } from '../../shared/proposal.js';
import type { ProposalPlan } from '../../shared/types.js';

/** A titled block of the plan document. */
function mdBlock(title: string, value: string | string[] | undefined): HTMLElement | null {
  if (!value || (Array.isArray(value) && !value.length)) return null;
  const body = Array.isArray(value) ? value.map((t) => '- ' + (typeof t === 'string' ? t : JSON.stringify(t))).join('\n') : String(value);
  return h('div', h('h4', title), h('div.md', { html: md(body) }));
}

/** Render the plan document of the active proposal, with Apply (its code, no AI) and the proposal's impact. */
export function render(): void {
  const panel = $('#planPanel');
  const active = actions.activeProposals();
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
      p.base && p.base.index_rev ? h('span', `base ${p.base.index_rev}${p.base.branch ? ` (${p.base.branch})` : ''}`) : null,
      h('span', plural(p.changes.length, 'change'))));
    const v = p._validation || { errors: [], warnings: [] };
    for (const e of v.errors) panel.appendChild(h('div.err', e));
    for (const w of (state.overlay ? state.overlay.warnings : []).filter((x) => x.proposal === p.id)) panel.appendChild(h('div.warn', (w.change ? w.change + ': ' : '') + w.message));
    if (v.warnings.length) panel.appendChild(h('details', h('summary.muted.small', `${v.warnings.length} format notes`), ...v.warnings.map((w) => h('div.warn', w))));

    const sections: [string, keyof ProposalPlan][] = [['Summary', 'summary'], ['Motivation', 'motivation'], ['Approach', 'approach']];
    for (const [title, key] of sections) { const b = mdBlock(title, plan[key] as string | undefined); if (b) panel.appendChild(b); }
    if (plan.steps && plan.steps.length) {
      panel.appendChild(h('h4', 'Steps'));
      plan.steps.forEach((s, i) => {
        const changes = orderedChanges(p).filter((c) => c.step === s.id || (s.changes || []).includes(c.id));
        panel.appendChild(h('div.step',
          h('div.step-title', `${i + 1}. ${s.title || s.id}`),
          s.detail ? h('div.md', { html: md(s.detail) }) : null,
          changes.length ? h('div.row', { style: { marginTop: '4px' } }, ...changes.map((c) =>
            h('button.tiny', { onclick: () => actions.reviewTo(p, c), title: describeChange(c) }, `#${c.seq ?? ''} ${c.id} · ${c.op}`))) : null));
      });
    }
    const rest: [string, keyof ProposalPlan][] = [['Risks', 'risks'], ['Testing', 'testing'], ['Rollout', 'rollout'], ['Open questions', 'open_questions'], ['Out of scope', 'out_of_scope'], ['Alternatives considered', 'alternatives']];
    for (const [title, key] of rest) { const b = mdBlock(title, plan[key] as string | string[] | undefined); if (b) panel.appendChild(b); }
    const impactBox = h('div');
    panel.appendChild(h('div.actions',
      h('button.primary#planApply', { title: 'Apply the accepted changes\' code to the files (no AI); you review every file first', onclick: () => { void actions.applyProposal(p); } }, 'Apply accepted changes…'),
      h('button#planImpact', { onclick: () => {
        const seeds = state.base ? impactSeeds(p, state.base) : [];
        if (!seeds.length) { impactBox.textContent = 'This proposal only adds new code — nothing existing depends on it yet.'; return; }
        void runImpact(seeds, p.title, { target: impactBox, source: `proposal:${p.id}` });
      } }, 'Impact of this proposal'),
      h('button', { onclick: () => { void actions.saveReviewedProposal(p); } }, 'Save reviewed proposal…')));
    panel.appendChild(impactBox);
  }
}

/** Show, hide or toggle the plan document (the Proposals view's button reads Show plan / Hide plan). */
export function toggle(force?: boolean): void {
  const panel = $('#planPanel');
  const show = force == null ? panel.hidden : force;
  panel.hidden = !show;
  $('#btnPlan').textContent = show ? 'Hide plan' : 'Show plan';
  if (show) render();
}

/** Is the plan document open? */
export const isOpen = () => !$('#planPanel').hidden;
