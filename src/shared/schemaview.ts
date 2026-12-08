/*
 * The proposal-only (intent) view of a proposal: what each change does, without its code. Per change: the symbol, its
 * file, the action (add / update / delete / move / link), the kind, the shape before and after (signatures, relation),
 * how many places depend on it (impact) and its state (pending, accepted, rejected, conflict, applied). The real code
 * diff is shown only by Apply and the review screens. Shared by the Electron app and the IDE.
 */
import type { IndexNode, Proposal, ProposalChange, ReviewDecision } from './types.js';
import { changeTarget, fileOf, shortName, verb } from './changeview.js';

/** The state of a change: not decided yet, accepted or rejected by the reviewer, its code no longer matching the file, or already in the file. */
export type IntentState = 'pending' | 'accepted' | 'rejected' | 'conflict' | 'applied';

/** One change, without its code. */
export interface ChangeIntent {
  id: string;
  /** e.g. "formatMoney" */
  symbol: string;
  /** node id or "a → b" for a link */
  target: string;
  file: string;
  action: 'add' | 'update' | 'delete' | 'move' | 'link' | 'unlink';
  kind: string;
  /** the shape before (signature, or the relation), when known */
  before: string;
  /** the shape after */
  after: string;
  /** places that depend on the symbol (incoming relations), when known */
  impact: number;
  state: IntentState;
  rationale: string;
}

/** What Apply found for a change (computeEdits outcomes): would apply, already applied, conflicts, needs AI, has no code. */
export type ApplyOutcome = 'applied' | 'already' | 'conflict' | 'needs-ai' | 'no-code';

/** The state of a change from the reviewer's decision and what Apply found (an outcome wins: conflict or already applied). */
export function intentState(review: ReviewDecision | undefined, outcome?: ApplyOutcome): IntentState {
  if (outcome === 'already') return 'applied';
  if (outcome === 'conflict') return 'conflict';
  return review === 'accepted' ? 'accepted' : review === 'rejected' ? 'rejected' : 'pending';
}

/** One change as intent: the node as it is (from the graph) and as the change leaves it, no code. */
export function changeIntent(c: ProposalChange, opts: { get?: (id: string) => IndexNode | undefined; review?: ReviewDecision; outcome?: ApplyOutcome; incoming?: (id: string) => number } = {}): ChangeIntent {
  const get = opts.get || (() => undefined);
  const edge = c.op === 'add_edge' || c.op === 'remove_edge';
  const target = edge && c.edge ? `${c.edge.from} → ${c.edge.to}` : changeTarget(c);
  const id = edge && c.edge ? String(c.edge.from) : target;
  const cur = get(id);
  const node = c.node;
  const kind = String((node && node.kind) || (cur && cur.kind) || (edge && c.edge ? c.edge.relation : '') || '');
  const action: ChangeIntent['action'] = edge ? (c.op === 'add_edge' ? 'link' : 'unlink') : verb(c) as ChangeIntent['action'];
  const sigBefore = cur && cur.signature ? cur.signature : '';
  const sigAfter = (c.patch && c.patch.signature) || (node && node.signature) || '';
  const before = edge ? (c.op === 'remove_edge' && c.edge ? `${c.edge.relation} ${shortName(c.edge.to)}` : '') : action === 'add' ? '' : sigBefore || (cur ? `${cur.kind} ${cur.name}` : '');
  const after = edge ? (c.op === 'add_edge' && c.edge ? `${c.edge.relation} ${shortName(c.edge.to)}` : '') : action === 'delete' ? '' : sigAfter || (c.patch && c.patch.doc ? `${before || kind} (documented)` : before || `${kind} ${shortName(id)}`.trim());
  const file = (cur && cur.path) || (node && node.path) || fileOf(id);
  return {
    id: c.id, symbol: shortName(id), target, file, action, kind, before, after,
    impact: opts.incoming ? opts.incoming(id) : 0, state: intentState(opts.review || c.review, opts.outcome), rationale: c.rationale || '',
  };
}

/** Escape a table cell. */
const cell = (s: string) => (s || '—').replace(/\|/g, '\\|').replace(/\n/g, ' ');

/** The proposal as an intent table in Markdown (no code): one row per change, then the counts per state. */
export function intentMarkdown(p: Pick<Proposal, 'title' | 'plan'>, intents: ChangeIntent[]): string {
  const counts = new Map<IntentState, number>();
  for (const i of intents) counts.set(i.state, (counts.get(i.state) || 0) + 1);
  const lines = [
    `# ${p.title}`, '',
    p.plan && p.plan.summary ? p.plan.summary : '', '',
    '| # | Symbol | File | Action | Before | After | Impact | State |',
    '| --- | --- | --- | --- | --- | --- | --- | --- |',
    ...intents.map((i, n) => `| ${n + 1} | \`${cell(i.symbol)}\` | ${cell(i.file)} | ${i.action}${i.kind ? ' ' + cell(i.kind) : ''} | ${cell(i.before)} | ${cell(i.after)} | ${i.impact} | ${i.state} |`),
    '',
    [...counts].map(([s, n]) => `${n} ${s}`).join(' · '),
    '',
    '_Intent only: the code of each change is shown by Review and Apply._',
  ];
  return lines.join('\n');
}
