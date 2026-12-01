/*
 * Code Atlas renderer — the Flow view: one AI SDLC across the features, as stages with their state and next action.
 *
 *   1 Understand   behaviour docs and the docs wiki                 Write behaviour docs · Update wiki
 *   2 Ask          describe the change; the assistant asks first   Start · answer its questions
 *   3 Plan         the proposal as a code-shape tree                Review · Propose · Load · plan / change first
 *   4 Implement    the edits (the chat's, or uncommitted)            Apply (no AI) · Implement with AI · Show as proposal
 *   5 Test         the tests the changes affect                       Run tests with AI
 *   6 Verify       standards and docs checks of the changes          Check standards · Check docs
 *   7 Document     behaviour docs and wiki pages citing the changes  Update them · AI context files
 *   8 Commit       working-tree changes                               Source control
 *
 * Works with or without a proposal or chat: without them the stages run on the uncommitted changes.
 * Everything comes from existing state, AI events and IPC calls; the view re-renders when they change.
 */
import { h, plural, toast } from './util.js';
import { icon, type IconName } from './icons.js';
import { state, actions } from './context.js';
import * as ai from './ai.js';
import * as commands from './commands.js';
import * as workbench from './workbench.js';
import { t } from './i18n.js';
import { proposalTree } from '../../shared/changeview.js';
import { orderedChanges } from '../../shared/proposal.js';
import type { AiFileChange, AiEventIpc, GitStatusIpc } from '../../shared/ipc.js';

/** A stage's state: done, needs attention, in progress, not started. */
type Status = 'done' | 'todo' | 'now' | 'idle';
/** What the stages show, kept between renders and updated by AI events. */
const live: { changes: AiFileChange[]; standards: number | null; docs: number | null; wiki: { pages: number; behaviour: number } | null; tests: string | null; stage: string | null } = { changes: [], standards: null, docs: null, wiki: null, tests: null, stage: null };
let host: HTMLElement | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;
let wired = false;

/** Re-render soon (coalesces bursts of events). */
function soon(): void { if (timer) clearTimeout(timer); timer = setTimeout(() => { timer = null; if (host && host.isConnected) void render(host); }, 150); }

/** Listen to the AI events and app signals that change the stages (once). */
function wire(): void {
  if (wired) return;
  wired = true;
  window.atlas.onAiEvent(({ event }: { event: AiEventIpc }) => {
    if (event.type === 'changes') { live.changes = event.changes; live.stage = 'implement'; }
    else if (event.type === 'standards') { live.standards = event.result.findings.length; live.stage = 'verify'; }
    else if (event.type === 'docs') live.docs = event.result.counts['docs-required'] || 0;
    else if (event.type === 'wiki') { live.wiki = { pages: event.pages.length, behaviour: event.behaviour.length }; live.stage = 'document'; }
    else if (event.type === 'proposal') live.stage = 'plan';
    else if (event.type !== 'settled' && event.type !== 'message_end') return;
    soon();
  });
  window.addEventListener('atlas:flow', (e) => { const st = (e as CustomEvent<{ stage?: string }>).detail?.stage; if (st) live.stage = st; soon(); });
}

/** One stage card. */
function stage(n: number, id: string, ic: IconName, title: string, status: Status, evidence: (Node | string)[], ...acts: (HTMLElement | null)[]): HTMLElement {
  const now = live.stage === id;
  return h('section.flow-stage', { class: `flow-stage ${status}${now ? ' current' : ''}`, 'data-stage': id },
    h('div.flow-head', h('span.flow-num', String(n)), icon(ic), h('b', title), h('span.flow-state', { title: status }, status === 'done' ? icon('check') : status === 'todo' ? icon('sev-warning') : status === 'now' ? icon('play') : '')),
    h('div.flow-ev', ...evidence),
    h('div.flow-acts', ...acts.filter((a): a is HTMLElement => !!a)));
}
/** A small action button. */
const act = (label: string, fn: () => unknown, o: { primary?: boolean; id?: string; ic?: IconName; title?: string } = {}) =>
  h(o.primary ? 'button.tiny.primary' : 'button.tiny', { id: o.id, title: o.title, onclick: () => { void fn(); } }, o.ic ? icon(o.ic) : null, label);

/** Render the Flow view into its host. */
export async function render(el: HTMLElement): Promise<void> {
  host = el;
  wire();
  const root = state.root && !String(state.root).startsWith('workspace:') ? state.root : null;
  const [beh, wiki, ctx, git] = await Promise.all([
    root ? window.atlas.behaviourStatus(root).catch(() => null) : null,
    root ? window.atlas.wikiStatus(root).catch(() => null) : null,
    root ? window.atlas.aiContextStatus(root).catch(() => null) : null,
    root ? (window.atlas.gitOp(root, null, 'status') as Promise<GitStatusIpc>).catch(() => null) : null,
  ]);
  const chat = ai.chatState();
  const props = actions.activeProposals();
  const p = props[0] || null;
  const changed = live.changes.length ? live.changes.map((c) => c.file) : (git && git.repo ? git.files.map((f) => f.path) : []);
  const docsFor = root && changed.length ? await window.atlas.docsForChanges(root, changed.slice(0, 200)).catch(() => null) : null;
  const changeFirst = !!state.settings && state.settings.proposalFlow === 'change-first';

  // 1 Understand
  const behOk = beh ? beh.items.filter((i) => i.status === 'ok').length : 0;
  const s1: Status = beh && beh.items.length && behOk === beh.items.length && wiki && wiki.exists && !wiki.stale.length ? 'done' : beh || wiki ? 'todo' : 'idle';
  // 2 Ask
  const s2: Status = chat.questions.length ? 'now' : chat.chat ? 'done' : 'idle';
  // 3 Plan
  const reviewed = p ? orderedChanges(p).filter((c) => state.review[`${p.id}/${c.id}`]).length : 0;
  const s3: Status = p ? (reviewed === p.changes.length ? 'done' : 'now') : 'idle';
  // 4 Implement
  const s4: Status = changed.length ? 'done' : p ? 'todo' : 'idle';
  // 5 Test, 6 Verify, 7 Document
  const s5: Status = live.tests ? 'done' : changed.length ? 'todo' : 'idle';
  const s6: Status = live.standards === null && live.docs === null ? (changed.length ? 'todo' : 'idle') : (live.standards || 0) + (live.docs || 0) ? 'todo' : 'done';
  const cite = docsFor ? docsFor.pages.length + docsFor.behaviour.length : 0;
  const ctxOk = !!ctx && ctx.every((f) => f.state === 'current' || (f.state === 'no-file' && f.file !== 'AGENTS.md'));
  const s7: Status = changed.length ? (cite ? 'todo' : 'done') : ctxOk ? 'done' : 'idle';
  const s8: Status = git && git.repo ? (git.files.length ? 'todo' : 'done') : 'idle';
  const order: [string, Status][] = [['understand', s1], ['ask', s2], ['plan', s3], ['implement', s4], ['test', s5], ['verify', s6], ['document', s7], ['commit', s8]];
  if (!live.stage) live.stage = (order.find(([, s]) => s === 'now') || order.find(([, s]) => s === 'todo') || order[1])[0];

  const ask = h('textarea.flow-ask#flowAsk', { rows: 2, placeholder: t('Describe the change — the assistant asks if something is unclear…') }) as HTMLTextAreaElement;
  const answer = h('textarea.flow-ask#flowAnswer', { rows: 2, placeholder: t('Your answers (or "use the defaults")') }) as HTMLTextAreaElement;
  const tree = p ? proposalTree(p, (x) => (state.model ? state.model.get(x) : undefined)) : [];

  const cards = [
    stage(1, 'understand', 'book', t('Understand'), s1,
      [beh ? `${t('Behaviour docs')}: ${behOk}/${beh.items.length}` : t('Open a repository'), h('br'), wiki ? (wiki.exists ? `${t('Wiki')}: ${plural(wiki.pages, 'page')}${wiki.stale.length ? ` · ${wiki.stale.length} out of date` : ''}` : t('No wiki yet')) : ''],
      act(t('Write behaviour docs'), () => ai.writeBehaviourDocs(beh ? beh.items.filter((i) => i.status !== 'ok') : []), { ic: 'sparkle' }),
      wiki && wiki.exists ? act(t('Update wiki'), () => ai.generateWiki('update'), { ic: 'refresh' }) : act(t('Docs view'), () => workbench.showView('wiki'))),
    stage(2, 'ask', 'chat', t('Ask'), s2,
      chat.questions.length ? [h('ol.flow-qs', ...chat.questions.map((q) => h('li', q))), answer] : [ask],
      chat.questions.length ? act(t('Answer'), () => ai.answerFromFlow(answer.value), { primary: true, id: 'flowAnswerSend' }) : act(changeFirst ? t('Start (change first)') : t('Start (plan first)'), () => ai.startFromFlow(ask.value), { primary: true, id: 'flowStart', ic: 'sparkle' })),
    stage(3, 'plan', 'list', t('Plan'), s3,
      p ? [h('div.small', `${p.title} · ${reviewed}/${p.changes.length} ${t('reviewed')}`), h('pre.prop-tree.flow-tree', ...tree.slice(0, 14).map((l) => h('span', { class: /^\+/.test(l) ? 'add' : /^-/.test(l) ? 'del' : /^~/.test(l) ? 'mod' : '' }, l + '\n'))), tree.length > 14 ? h('div.small.muted', `+ ${tree.length - 14} more`) : '']
        : [changeFirst ? t('Change first: the edits will show here as a proposal.') : t('No proposal yet.')],
      p ? act(t('Review'), () => actions.reviewTo(p, orderedChanges(p)[0]), { primary: true, id: 'flowReview', ic: 'play' }) : act(t('Propose with AI'), () => commands.run('ai.plan'), { ic: 'sparkle' }),
      act(t('Load proposal…'), () => commands.run('proposal.load')),
      act(changeFirst ? t('Switch to plan first') : t('Switch to change first'), async () => { state.settings = await window.atlas.setSettings({ proposalFlow: changeFirst ? 'plan-first' : 'change-first' }); soon(); }, { id: 'flowMode' })),
    stage(4, 'implement', 'edit', t('Implement'), s4,
      changed.length ? [h('ul.plain-list.flow-files', ...changed.slice(0, 6).map((f) => h('li.mono', f))), changed.length > 6 ? h('div.small.muted', `+ ${changed.length - 6} more`) : ''] : [t('Nothing changed yet.')],
      p && p.status !== 'applied' ? act(t('Apply (no AI)'), () => actions.applyProposal(p), { ic: 'check2' }) : null,
      p && p.status !== 'applied' ? act(t('Implement with AI'), () => ai.implementProposal(p), { ic: 'sparkle' }) : null,
      live.changes.length ? act(t('Show as proposal'), () => ai.showChangesAsProposal(live.changes), { ic: 'graph', id: 'flowAsProposal' }) : null),
    stage(5, 'test', 'check2', t('Test'), s5, [live.tests || (changed.length ? t('Run the tests your changes affect.') : t('No changes to test.'))],
      act(t('Run tests with AI'), () => { live.tests = t('Running…'); soon(); commands.run('tests.run'); }, { ic: 'play' }), act(t('Tests view'), () => workbench.showView('tests'))),
    stage(6, 'verify', 'shield', t('Verify'), s6,
      [live.standards === null ? t('Standards: not checked') : live.standards ? `${t('Standards')}: ${plural(live.standards, 'finding')}` : t('Meets your standards'), h('br'), live.docs === null ? t('Docs: not checked') : live.docs ? `${t('Docs')}: ${live.docs} ${t('to update')}` : t('Docs are in step with the code.')],
      act(t('Check standards'), async () => { await ai.checkStandardsNow(); }, { ic: 'shield' }), act(t('Check docs'), async () => { live.docs = 0; await ai.checkUncommitted(); soon(); }, { ic: 'book' })),
    stage(7, 'document', 'book', t('Document'), s7,
      [docsFor ? (cite ? `${plural(cite, 'doc')} ${t('describe the changed code')}` : t('No docs cite the changed files.')) : t('No changes.'), h('br'), ctx ? `${t('AI context files')}: ${ctxOk ? t('up to date') : t('need an update')}` : ''],
      cite && docsFor ? act(t('Update them'), () => ai.updateDocsFor(changed, docsFor.pages, docsFor.behaviour), { primary: true, ic: 'sparkle', id: 'flowDocsUpdate' }) : null,
      !ctxOk ? act(t('Update AI context files'), async () => { if (root) { await window.atlas.aiContextWrite(root); toast(t('AI context files updated')); soon(); } }) : null),
    stage(8, 'commit', 'commit', t('Commit'), s8,
      [git && git.repo ? (git.files.length ? `${plural(git.files.length, 'changed file')} on ${git.branch || 'HEAD'}` : t('Nothing to commit.')) : t('Not a git repository.')],
      act(t('Source control'), () => workbench.showView('scm'), { ic: 'branch' })),
  ];
  el.textContent = '';
  el.append(h('div.flow-view#flowView', h('div.flow-title', icon('flow'), h('b', t('Flow')), h('span.muted.small', ` — ${t('understand, ask, plan, implement, test, verify, document, commit')}`), h('span.grow'),
    h('button.tiny', { onclick: () => commands.run('center.graph') }, icon('graph'), t('Graph'))), h('div.flow-grid', ...cards)));
}

/** Point the Flow view at a stage (and re-render). */
export function focus(stageId: string): void { live.stage = stageId; soon(); }
/** Forget the changes of an earlier chat (a new chat starts). */
export function resetChanges(): void { live.changes = []; live.standards = null; live.docs = null; live.wiki = null; live.tests = null; soon(); }
