/*
 * Code Atlas renderer — verify a proposal against the project's standards before it is applied.
 *   code       each change's code is applied to a scratch copy (main: proposalVerify) and the
 *              project's ast-grep rules run on the files as they would be; only new findings count
 *   structure  the design analysis (design.yml: layers, allowed dependencies, limits) runs on the
 *              graph with the proposal and without it (src/shared/verify.ts designDelta)
 * Each change gets a verdict: pass (its code checked, nothing new), fail (with the findings it
 * adds) or not checked (no code). With Settings ▸ Standards ▸ "Verify and auto-approve", changes
 * that pass and are not yet reviewed are accepted; the rest wait for the user.
 */
import { h, toast, errText, plural } from './util.js';
import { state, type LoadedProposal } from './context.js';
import { icon } from './icons.js';
import { accepted, siteOf } from './applyview.js';
import { openFile } from './dock.js';
import { apply as applyProposals } from '../../shared/proposal.js';
import { configOf, designDelta, type ChangeVerdict } from '../../shared/verify.js';
import { groupByRule } from '../../shared/prompts.js';
import type { Finding, ProposalChange } from '../../shared/types.js';

/** A finding a proposal would add, with the changes it comes from. */
export type VerifyFinding = Finding & { changes: string[]; source: 'rules' | 'design' };
/** The last verification of a proposal. */
export interface VerifyResult { running: boolean; verdicts: Map<string, ChangeVerdict>; findings: VerifyFinding[]; files: number; rules: number; errors: string[]; approved: number; at: number }

/** Results by proposal id. */
export const results = new Map<string, VerifyResult>();
/** Set by app.ts / ai.ts: re-render the Proposals view; revise a proposal with the AI. */
export const hooks: { changed: () => void; revise: (p: LoadedProposal, findings: VerifyFinding[]) => void } = { changed: () => undefined, revise: () => undefined };

/** Does a change carry code that the check can run on? */
const hasCode = (c: ProposalChange) => !!(c.code && (c.code.diff || c.code.after || c.code.before));

/** The files a change touches in a graph (its target, new node, or the source of its relation). */
function filesOf(c: ProposalChange, nodes: Map<string, { path?: string }>): string[] {
  const ids = [c.target, c.node && c.node.id, c.edge && c.edge.from].filter(Boolean) as string[];
  return [...new Set(ids.map((id) => (nodes.get(id) && nodes.get(id)!.path) || id.split('::')[0]))];
}

/** Verify a proposal (its accepted and not-yet-reviewed changes) and, when set, accept the changes that pass. */
export async function verifyProposal(p: LoadedProposal, opts?: { quiet?: boolean }): Promise<VerifyResult | null> {
  if (!state.root || !state.base) { if (!opts || !opts.quiet) toast('Open a repository first', 'error'); return null; }
  const changes = accepted(p);
  const prev = results.get(p.id);
  const res: VerifyResult = { running: true, verdicts: prev ? prev.verdicts : new Map(), findings: prev ? prev.findings : [], files: 0, rules: 0, errors: [], approved: 0, at: Date.now() };
  results.set(p.id, res);
  hooks.changed();
  try {
    // 1. Rules on the code as it would be after Apply.
    const r = await window.atlas.proposalVerify(state.root, changes.map((c) => ({ id: c.id, op: c.op, seq: c.seq, title: c.rationale, code: c.code, site: siteOf(c) })));
    const found: VerifyFinding[] = r.findings.map((f) => ({ ...f, changes: f.changes || [], source: 'rules' as const }));
    // 2. design.yml on the graph with this proposal (its review decisions) vs without.
    const base = state.base;
    const merged = applyProposals(base, [p], { review: state.review }).index;
    const nodes = new Map(merged.nodes.map((n) => [n.id, n]));
    const design = designDelta(base, merged, configOf(base.design));
    for (const f of design) {
      const ids = changes.filter((c) => filesOf(c, nodes).includes(f.file) || (f.node && [c.target, c.node && c.node.id, c.edge && c.edge.from].includes(f.node))).map((c) => c.id);
      found.push({ ...f, changes: ids, source: 'design' });
    }
    // 3. A verdict per change.
    const conflicts = new Map(r.outcomes.filter((o) => o.status === 'conflict').map((o) => [o.id, o.reason || 'conflict']));
    const verdicts = new Map<string, ChangeVerdict>();
    for (const c of changes) {
      const mine = found.filter((f) => f.changes.includes(c.id));
      if (mine.length) verdicts.set(c.id, { status: 'fail', findings: mine });
      else if (conflicts.has(c.id) || !hasCode(c)) verdicts.set(c.id, { status: c.op === 'add_edge' || c.op === 'remove_edge' ? 'pass' : 'unchecked', findings: [] });
      else verdicts.set(c.id, { status: 'pass', findings: [] });
    }
    Object.assign(res, { running: false, verdicts, findings: found, files: r.files, rules: r.rules, errors: r.errors, at: Date.now() });
    // 4. Auto-approve what passed (only changes nobody reviewed yet).
    if (state.settings.proposalCheck === 'verify-approve') {
      for (const c of changes) {
        const key = `${p.id}/${c.id}`;
        if (verdicts.get(c.id)!.status === 'pass' && !state.review[key] && !c.review) { state.review[key] = 'accepted'; res.approved++; }
      }
    }
    return res;
  } catch (e) {
    res.running = false;
    res.errors = [errText(e)];
    if (!opts || !opts.quiet) toast(errText(e), 'error');
    return res;
  } finally {
    hooks.changed();
  }
}

/** The standards row of the proposal card: counts, Verify, and the findings grouped by rule with "Revise with AI". */
export function card(p: LoadedProposal): HTMLElement {
  const r = results.get(p.id);
  const box = h('div.std-box#proposalStandards');
  const verifyBtn = h('button.tiny#btnVerifyProposal', { title: 'Check every change against the rules and design.yml (Ctrl/Cmd+Alt+V)', disabled: r && r.running, onclick: () => { void verifyProposal(p).then((x) => { if (x && x.approved) toast(`Auto-approved ${plural(x.approved, 'change')} that meet the standards`); }); } }, icon('shield'), r && !r.running ? 'Verify again' : 'Verify');
  if (!r) { box.append(h('div.std-line', icon('shield'), h('span.muted', 'Not verified against your standards yet'), h('span.grow'), verifyBtn)); return box; }
  if (r.running) { box.append(h('div.std-line', icon('shield'), h('span.muted', 'Verifying against the rules and design.yml…'), h('span.grow'), verifyBtn)); return box; }
  const v = [...r.verdicts.values()];
  const pass = v.filter((x) => x.status === 'pass').length, fail = v.filter((x) => x.status === 'fail').length, un = v.filter((x) => x.status === 'unchecked').length;
  box.append(h('div.std-line' + (fail ? '.bad' : '.ok'), icon(fail ? 'sev-warning' : 'shield'),
    h('span', fail ? `${plural(fail, 'change')} break${fail === 1 ? 's' : ''} your standards` : 'Meets your standards'),
    h('span.grow'), verifyBtn));
  box.append(h('div.std-stats.small.muted', h('span', h('b', String(pass)), ' pass'), h('span', h('b', String(fail)), ' fail'), un ? h('span', { title: 'Changes without code: only their structure was checked' }, h('b', String(un)), ' not checked') : null,
    h('span', `${plural(r.rules, 'rule')} · design.yml`), r.approved ? h('span', `${r.approved} auto-approved`) : null));
  if (r.errors.length) box.append(h('div.small.err', r.errors[0]));
  if (r.findings.length) {
    const groups = groupByRule(r.findings);
    box.append(h('div.std-findings', ...groups.map((g) => h('details.std-group', { open: groups.length <= 2 ? true : null },
      h('summary', h('span.sev-ico.s-' + g.items[0].severity, icon(('sev-' + g.items[0].severity) as Parameters<typeof icon>[0])), h('span.std-rule', g.rule), h('span.muted.small', g.items[0].source === 'design' ? ' design.yml' : ' rule'), h('span.count', String(g.items.length))),
      h('ul', ...g.items.slice(0, 20).map((f) => h('li', h('button.link.mono', { title: f.message, onclick: () => { void openFile(f.file, f.line); } }, `${f.file}:${f.line}`), h('span.small', ` ${f.message}`), f.changes.length ? h('span.muted.small', ` · #${f.changes.join(', #')}`) : null)))))),
    h('div.std-acts', h('button.tiny#btnReviseProposal', { title: 'Ask the AI (Propose mode, a new chat) for a revised proposal that meets the standards', onclick: () => hooks.revise(p, r.findings) }, icon('sparkle'), 'Revise with AI')));
  }
  return box;
}

/** The standards mark of one change row: a shield (passes), a count (fails), or nothing. */
export function badge(p: LoadedProposal, c: ProposalChange): HTMLElement | null {
  const r = results.get(p.id);
  const v = r && !r.running ? r.verdicts.get(c.id) : undefined;
  if (!v) return null;
  if (v.status === 'pass') return h('span.std-badge.ok', { title: 'Meets your standards (rules and design.yml)' }, icon('shield'));
  if (v.status === 'fail') return h('span.std-badge.bad', { title: v.findings.map((f) => `${f.rule}: ${f.message}`).join('\n') }, icon('sev-warning'), String(v.findings.length));
  return h('span.std-badge', { title: 'No code to check; only its structure was checked against design.yml' }, '–');
}
