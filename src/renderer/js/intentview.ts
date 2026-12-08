/*
 * Code Atlas renderer — a proposal's intent table (proposal-only view): one row per change with the symbol, file,
 * action, shape before and after, impact and state (pending, accepted, rejected, conflict, applied), and no code. The
 * states come from the review decisions and from what Apply would find in the files now (proposal:edits, nothing is
 * written). The real code diff stays in Review and Apply.
 */
import { h } from './util.js';
import { state, type LoadedProposal } from './context.js';
import { siteOf } from './applyview.js';
import { changeIntent, type ApplyOutcome, type ChangeIntent } from '../../shared/schemaview.js';
import { orderedChanges } from '../../shared/proposal.js';

/** Every change of a proposal as intent, with its state now. */
export async function intents(p: LoadedProposal): Promise<ChangeIntent[]> {
  const changes = orderedChanges(p);
  const outcomes = new Map<string, ApplyOutcome>();
  const withCode = changes.filter((c) => c.code);
  if (state.root && withCode.length) {
    try {
      const res = await window.atlas.proposalEdits(state.root, withCode.map((c) => ({ id: c.id, op: c.op, seq: c.seq, title: c.rationale, code: c.code, site: siteOf(c) })));
      for (const o of res.outcomes) outcomes.set(o.id, o.status as ApplyOutcome);
    } catch { /* states from the review only */ }
  }
  const model = state.model;
  const incoming = new Map<string, number>();
  if (model) for (const e of model.edges) incoming.set(e.to, (incoming.get(e.to) || 0) + 1);
  return changes.map((c) => changeIntent(c, { get: (id) => (model ? model.get(id) : undefined), review: state.review[`${p.id}/${c.id}`], outcome: outcomes.get(c.id), incoming: (id) => incoming.get(id) || 0 }));
}

/** The intent table of a proposal (filled in when the states are known). */
export function intentTable(p: LoadedProposal): HTMLElement {
  const box = h('div.intent', h('div.small.muted', 'Checking the changes against the files…'));
  void intents(p).then((list) => {
    box.textContent = '';
    box.appendChild(h('table.intent-table',
      h('thead', h('tr', ...['Symbol', 'File', 'Action', 'Before', 'After', 'Impact', 'State'].map((t) => h('th', t)))),
      h('tbody', ...list.map((i) => h(`tr.intent-${i.state}`, { title: i.rationale },
        h('td', h('code', i.symbol)), h('td.muted', i.file), h('td', `${i.action}${i.kind ? ' ' + i.kind : ''}`),
        h('td', i.before || '—'), h('td', i.after || '—'), h('td.num', String(i.impact)), h('td', h(`span.intent-state.${i.state}`, i.state)))))));
    box.appendChild(h('div.small.muted', 'Intent only — the code is shown by Review and Apply.'));
  });
  return box;
}
