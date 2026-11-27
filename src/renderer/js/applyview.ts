/*
 * Code Atlas renderer — apply a reviewed proposal without AI. The proposal's own code (unified
 * diffs, before / after snippets, the code of new symbols) is turned into file edits by
 * src/shared/applycode.ts in the main process; this dialog shows every file with its change
 * counts and a side-by-side diff, lists conflicts and the changes that have no code, and writes
 * only when the user presses Apply (each file hash-checked). Undo restores what was written.
 * Changes without code can then be handed to the AI, on request.
 */
import { h, toast, errText, plural } from './util.js';
import { state, actions, aiReady, type LoadedProposal } from './context.js';
import { orderedChanges } from '../../shared/proposal.js';
import { icon, iconButton } from './icons.js';
import * as dock from './dock.js';
import type { ProposalChange } from '../../shared/types.js';
import type { CodeChangeIpc, ProposalEditsIpc } from '../../shared/ipc.js';

/** Hands changes that need the AI to the AI tab (set by ai.ts). */
export const hooks: { implementWithAi: (p: LoadedProposal, ids: string[], applied: string[]) => void } = { implementWithAi: () => undefined };

const CLASSLIKE = new Set(['class', 'struct', 'interface', 'trait', 'enum', 'object', 'impl', 'module', 'record', 'protocol']);

/** Where a change's code goes: its file, line range and (for a new member) its parent class (also used by the verification). */
export function siteOf(c: ProposalChange): CodeChangeIpc['site'] {
  const model = state.model;
  const id = c.target || (c.node && c.node.id) || (c.edge && c.edge.from) || '';
  const base = state.base ? new Map(state.base.nodes.map((n) => [n.id, n])) : new Map();
  const n = base.get(id) || (model && model.get(id));
  const file = (n && n.path) || id.split('::')[0] || undefined;
  const site: NonNullable<CodeChangeIpc['site']> = { file, line: n && n.line, endLine: n && n.endLine };
  if (c.op === 'add_node') {
    const parentId = (c.node && c.node.parent) || (id.includes('::') && id.lastIndexOf('.') > id.indexOf('::') ? id.slice(0, id.lastIndexOf('.')) : '');
    const p = parentId ? base.get(parentId) : undefined;
    if (p && CLASSLIKE.has(p.kind) && p.line && p.endLine) site.parent = { kind: p.kind, line: p.line, endLine: p.endLine };
  }
  return site;
}

/** The accepted changes of a proposal (not rejected), in review order (what Apply writes and Verify checks). */
export function accepted(p: LoadedProposal): ProposalChange[] {
  return orderedChanges(p).filter((c) => (state.review[`${p.id}/${c.id}`] || c.review) !== 'rejected');
}

const STATUS: Record<string, [string, string]> = {
  applied: ['Applies', 'its code is applied as written'], already: ['Already in the code', 'nothing to do'],
  conflict: ['Conflict', 'the code changed since the proposal was written'], 'needs-ai': ['Needs the AI', 'no code to apply'], 'no-code': ['No code needed', ''],
};

/** Review and apply a proposal's code (no AI). */
export async function applyProposal(p: LoadedProposal): Promise<void> {
  if (!state.root) { toast('Open a repository first', 'error'); return; }
  const changes = accepted(p);
  if (!changes.length) { toast('Every change is rejected', 'error'); return; }
  let res: ProposalEditsIpc;
  try {
    res = await window.atlas.proposalEdits(state.root, changes.map((c) => ({ id: c.id, op: c.op, seq: c.seq, title: c.rationale, code: c.code, site: siteOf(c) })));
  } catch (e) { toast(errText(e), 'error'); return; }
  const byId = new Map(changes.map((c) => [c.id, c]));
  /** The outcomes with one status. */
  const by = (s: string) => res.outcomes.filter((o) => o.status === s);
  const applying = by('applied'), conflicts = by('conflict'), needAi = by('needs-ai'), already = by('already');
  let written: { path: string; original: string | null; writtenHash: string }[] | null = null;

  const footer = h('div.ask-actions');
  const body = h('div.apply-body');
  const dlg = h('dialog.apply-dlg#applyDialog', h('div.ask-body',
    h('h3', icon('play'), `Apply "${p.title}"`),
    h('div.small.muted', 'The proposal\'s code is applied as written — no AI. Review each file, then Apply. Every file is checked before it is written, and you can undo.'),
    body), footer) as HTMLDialogElement;

  /** A small chip naming a change (#seq id) with its op and rationale. */
  const changeChip = (id: string) => { const c = byId.get(id); return h('span.chg-chip', { title: c ? `${c.op}: ${c.rationale || ''}` : id }, `#${c && c.seq != null ? c.seq : '?'} ${id}`); };
  /** One block of outcomes (conflicts, needing AI, already done). */
  const block = (title: string, cls: string, list: ProposalEditsIpc['outcomes']) => (list.length ? h(`div.apply-sec.${cls}`, h('div.sec-label', `${title} · ${list.length}`),
    h('ul.plain-list', ...list.map((o) => h('li', changeChip(o.id), h('span.small.muted', ` ${o.reason || STATUS[o.status][1]}`))))) : null);

  /** The summary, the files with their diffs, and the conflicts / AI / already-done lists. */
  const renderBody = () => {
    body.textContent = '';
    body.append(h('div.apply-sum',
      h('span.apply-stat.ok', icon('check2'), `${plural(applying.length, 'change')} in ${plural(res.edits.length, 'file')}`),
      ...(conflicts.length ? [h('span.apply-stat.bad', icon('sev-warning'), plural(conflicts.length, 'conflict'))] : []),
      ...(needAi.length ? [h('span.apply-stat', icon('sparkle'), `${needAi.length} need${needAi.length === 1 ? 's' : ''} the AI`)] : [])));
    if (res.edits.length) {
      body.appendChild(h('ul.apply-files', ...res.edits.map((e) => h('li.apply-file', { 'data-path': e.path },
        icon('file'), h('span.apply-path', { title: e.path }, e.path), e.original == null ? h('span.badge-new', 'new') : null,
        h('span.apply-n', h('span.add', `+${e.added}`), ' ', h('span.del', `−${e.removed}`)),
        h('span.apply-chg', ...e.changes.map(changeChip)),
        iconButton('diff', 'View the change side by side', () => { void dock.compare(e.path, e.original || '', e.updated, e.original == null ? '(new file)' : 'Now', 'After apply'); }, { cls: 'apply-view' })))));
    } else body.appendChild(h('div.empty-state', icon('info'), h('span', 'No code in this proposal applies to the files as they are now.')));
    for (const b of [block('Conflicts', 'bad', conflicts), block('Needs the AI (no code)', 'ai', needAi), block('Already in the code', 'muted', already)]) if (b) body.appendChild(b);
  };

  /** Cancel / Apply before writing; Undo / Implement the rest with AI / Done after. */
  const renderFooter = () => {
    footer.textContent = '';
    if (!written) {
      footer.append(
        h('button#applyCancel', { onclick: () => dlg.close() }, 'Cancel'),
        h('button.primary#applyWrite', { disabled: !res.edits.length, onclick: () => { void write(); } }, icon('check2'), res.edits.length ? `Apply ${plural(res.edits.length, 'file')}` : 'Nothing to apply'));
    } else {
      const rest = [...needAi, ...conflicts].map((o) => o.id);
      footer.append(
        h('button#applyUndo', { title: 'Restore the files as they were before Apply', onclick: () => { void undo(); } }, icon('undo'), 'Undo'),
        ...(rest.length ? [h('button#applyRestAi', { disabled: !aiReady(), title: aiReady() ? 'Ask the AI (Agent mode) to implement only the changes that had no code or conflicted' : 'Set up the AI assistant in Settings', onclick: () => { dlg.close(); hooks.implementWithAi(p, rest, applying.map((o) => o.id)); } }, icon('sparkle'), `Implement the other ${rest.length} with AI`)] : []),
        h('button.primary#applyDone', { onclick: () => dlg.close() }, 'Done'));
    }
  };

  /** Write every file (hash-checked); stop at the first failure and report it. */
  const write = async () => {
    const done: { path: string; original: string | null; writtenHash: string }[] = [];
    try {
      for (const e of res.edits) {
        await window.atlas.fileWrite(state.root!, e.path, e.updated, e.hash);
        done.push({ path: e.path, original: e.original, writtenHash: e.writtenHash });
      }
    } catch (x) {
      toast(`${errText(x).replace(/^CONFLICT: /, '')} — ${done.length} of ${res.edits.length} files were written; undo them or apply again.`, 'error', 10000);
    }
    written = done;
    body.prepend(h('div.dnote.good-note', icon('check2'), h('div', h('b', `Applied ${plural(done.length, 'file')}.`), ' The graph is re-indexing.')));
    renderFooter();
    toast(`Applied ${plural(done.length, 'file')} from "${p.title}"`);
    void actions.reindex();
  };

  /** Restore what Apply wrote. */
  const undo = async () => {
    if (!written) return;
    let n = 0;
    for (const w of written.slice().reverse()) {
      try {
        if (w.original == null) await window.atlas.fileDelete(state.root!, w.path, w.writtenHash);
        else await window.atlas.fileWrite(state.root!, w.path, w.original, w.writtenHash);
        n++;
      } catch (x) { toast(`${w.path}: ${errText(x).replace(/^CONFLICT: /, '')}`, 'error', 8000); }
    }
    toast(`Restored ${plural(n, 'file')}`);
    void actions.reindex();
    dlg.close();
  };

  renderBody();
  renderFooter();
  document.body.appendChild(dlg);
  dlg.addEventListener('close', () => dlg.remove());
  dlg.showModal();
}
