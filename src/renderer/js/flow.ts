/*
 * Code Atlas renderer — the Flow view: one AI SDLC across the features, drawn as a loop — eight stages on a ring (arrows
 * going round, Commit closing back to Understand for the next change), the loop's progress and the AI's activity in the
 * middle, and the chosen stage's evidence and next actions beside it.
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
import * as flowstate from './flowstate.js';
import { proposalTree } from '../../shared/changeview.js';
import { orderedChanges } from '../../shared/proposal.js';
import type { AiFileChange, AiEventIpc, GitStatusIpc } from '../../shared/ipc.js';

/** A stage's state: done, needs attention, in progress, not started. */
type Status = 'done' | 'todo' | 'now' | 'idle';
/** What the stages show, kept between renders and updated by AI events. */
/** What a chat's round produced (its edits, the standards / docs / wiki checks, a test run). */
interface ChatData { changes: AiFileChange[]; standards: number | null; docs: number | null; wiki: { pages: number; behaviour: number } | null; tests: string | null }
/** The view's own stage while no chat has one. */
const live: { stage: string | null } = { stage: null };
/** Per chat (key '' = a chat not started yet), so one chat's edits never show as another's. */
const perChat = new Map<string, ChatData>();
/** The data of a chat (created on first use). */
function slot(chat: string | null | undefined): ChatData {
  const k = chat || '';
  let d = perChat.get(k);
  if (!d) { d = { changes: [], standards: null, docs: null, wiki: null, tests: null }; perChat.set(k, d); }
  return d;
}
let host: HTMLElement | null = null;
/** The stage the user clicked on the ring (its details stay shown until a new chat starts); null follows the AI. */
let picked: string | null = null;
/** The markup of the last render (unchanged → the DOM is kept). */
let lastSig = '';
let timer: ReturnType<typeof setTimeout> | null = null;
let wired = false;

/** Re-render after `ms` (default 150; coalesces bursts of events). */
function soon(ms = 150): void { if (timer) clearTimeout(timer); timer = setTimeout(() => { timer = null; if (host && host.isConnected) void render(host); }, ms); }

/** Listen to the AI events and app signals that change the stages (once). The stage of a chat comes from flowstate; only events without a chat move the view's own stage. Each chat's edits and checks are kept apart. */
function wire(): void {
  if (wired) return;
  wired = true;
  window.atlas.onAiEvent(({ chat, event }: { chat?: string; event: AiEventIpc }) => {
    const d = slot(chat || ai.chatState().chat);
    if (event.type === 'changes') d.changes = event.changes;
    else if (event.type === 'standards') d.standards = event.result.findings.length;
    else if (event.type === 'docs') d.docs = event.result.counts['docs-required'] || 0;
    else if (event.type === 'wiki') d.wiki = { pages: event.pages.length, behaviour: event.behaviour.length };
    else if (event.type === 'proposal') { /* the chat's stage comes from flowstate */ }
    else if (event.type !== 'settled' && event.type !== 'message_end') return;
    soon();
  });
  // the stage of a chat comes from flowstate; an event without a chat moves the view's own stage (no chat yet)
  window.addEventListener('atlas:flow', (e) => { const d = (e as CustomEvent<{ stage?: string; chat?: string }>).detail || {}; if (d.stage && d.chat === undefined) live.stage = d.stage; soon(); });
}

/** A stage of the loop: what it shows and what you can do next. */
interface StageDef { id: string; ic: IconName; title: string; status: Status; evidence: (Node | string)[]; acts: (HTMLElement | null)[] }
/** Words for a stage's state. */
const STATE_WORD = (st: Status): string => (st === 'done' ? t('Done') : st === 'todo' ? t('Needs attention') : st === 'now' ? t('In progress') : t('Not started'));
/** A point on the ring (percent of the loop box) at an angle in degrees, 0 = top, clockwise. */
const at = (deg: number, r = 38): [number, number] => { const a = ((deg - 90) * Math.PI) / 180; return [50 + r * Math.cos(a), 50 + r * Math.sin(a)]; };

/** The ring: arcs with arrowheads between the stages (coloured by the stage they leave), the AI's arc animated while it works. */
function ringSvg(defs: StageDef[], current: string, busy: boolean): string {
  const n = defs.length, step = 360 / n;
  const arcs = defs.map((d, i) => {
    const [x1, y1] = at(i * step + 9), [x2, y2] = at((i + 1) * step - 9);
    const live = busy && defs[(i + 1) % n].id === current;
    const cls = live ? 'now' : d.status === 'done' ? 'done' : d.status === 'todo' ? 'todo' : 'idle';
    return `<path class="flow-arc ${cls}${live ? ' live' : ''}" d="M${x1.toFixed(2)} ${y1.toFixed(2)} A38 38 0 0 1 ${x2.toFixed(2)} ${y2.toFixed(2)}" marker-end="url(#flowArrow-${cls})"/>`;
  }).join('');
  /** An arrowhead marker for one state colour. */
  const mk = (c: string) => `<marker id="flowArrow-${c}" viewBox="0 0 10 10" refX="7" refY="5" markerWidth="5" markerHeight="5" orient="auto"><path class="flow-tip ${c}" d="M1 1L9 5L1 9z"/></marker>`;
  return `<svg class="flow-ring" viewBox="0 0 100 100" aria-hidden="true"><defs>${['done', 'todo', 'idle', 'now'].map(mk).join('')}</defs><circle class="flow-track" cx="50" cy="50" r="38"/>${arcs}</svg>`;
}

/** One stage on the ring: icon in a status ring, its name; clicking shows its details. */
function ringNode(d: StageDef, i: number, n: number, current: string, shown: string): HTMLElement {
  const [x, y] = at((i * 360) / n);
  return h('button.flow-stage', { class: `flow-stage ${d.status}${d.id === current ? ' current' : ''}${d.id === shown ? ' shown' : ''}`, 'data-stage': d.id, style: `left:${x}%;top:${y}%`, title: `${i + 1}. ${d.title} — ${STATE_WORD(d.status)}`, 'aria-pressed': String(d.id === shown), onclick: () => { picked = d.id; soon(0); } },
    h('span.flow-dot', icon(d.ic), h('span.flow-state', d.status === 'done' ? icon('check') : d.status === 'todo' ? icon('sev-warning') : d.status === 'now' ? icon('play') : '')),
    h('span.flow-name', d.title));
}

/** A small action button. */
const act = (label: string, fn: () => unknown, o: { primary?: boolean; id?: string; ic?: IconName; title?: string } = {}) =>
  h(o.primary ? 'button.tiny.primary' : 'button.tiny', { id: o.id, title: o.title, onclick: () => { void fn(); } }, o.ic ? icon(o.ic) : null, label);

/** Render the Flow view into its host: the loop of stages (ring, hub) and the chosen stage's details; the DOM is replaced only when the markup changed. The current stage, its note and the stages passed come from the shown chat (flowstate), so the ring agrees with the chat's strip; the Plan stage picks how changes are made. Shows every chat in the loop (stage, working, waiting) as chips that switch chats; the data is the shown chat's. */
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
  const L = slot(chat.chat);
  const props = actions.activeProposals();
  const p = props[0] || null;
  const changed = L.changes.length ? L.changes.map((c) => c.file) : (git && git.repo ? git.files.map((f) => f.path) : []);
  const docsFor = root && changed.length ? await window.atlas.docsForChanges(root, changed.slice(0, 200)).catch(() => null) : null;
  const how = (state.settings && state.settings.proposalFlow) || 'plan-first';
  const changeFirst = how === 'change-first';
  const fs = flowstate.of(chat.chat);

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
  const s5: Status = L.tests ? 'done' : changed.length ? 'todo' : 'idle';
  const s6: Status = L.standards === null && L.docs === null ? (changed.length ? 'todo' : 'idle') : (L.standards || 0) + (L.docs || 0) ? 'todo' : 'done';
  const cite = docsFor ? docsFor.pages.length + docsFor.behaviour.length : 0;
  const ctxOk = !!ctx && ctx.every((f) => f.state === 'current' || (f.state === 'no-file' && f.file !== 'AGENTS.md'));
  const s7: Status = changed.length ? (cite ? 'todo' : 'done') : ctxOk ? 'done' : 'idle';
  const s8: Status = git && git.repo ? (git.files.length ? 'todo' : 'done') : 'idle';
  const order: [string, Status][] = [['understand', s1], ['ask', s2], ['plan', s3], ['implement', s4], ['test', s5], ['verify', s6], ['document', s7], ['commit', s8]];
  if (!live.stage) live.stage = (order.find(([, s]) => s === 'now') || order.find(([, s]) => s === 'todo') || order[1])[0];

  const ask = h('textarea.flow-ask#flowAsk', { rows: 2, placeholder: t('Describe the change — the assistant asks if something is unclear…') }) as HTMLTextAreaElement;
  const answer = h('textarea.flow-ask#flowAnswer', { rows: 2, placeholder: t('Your answers (or "use the defaults")') }) as HTMLTextAreaElement;
  const tree = p ? proposalTree(p, (x) => (state.model ? state.model.get(x) : undefined)) : [];

  /** A stage definition. */
  const mk = (id: string, ic: IconName, title: string, status: Status, evidence: (Node | string)[], ...acts: (HTMLElement | null)[]): StageDef => ({ id, ic, title, status, evidence, acts });
  const defs: StageDef[] = [
    mk('understand', 'book', t('Understand'), s1,
      [beh ? `${t('Behaviour docs')}: ${behOk}/${beh.items.length}` : t('Open a repository'), h('br'), wiki ? (wiki.exists ? `${t('Wiki')}: ${plural(wiki.pages, 'page')}${wiki.stale.length ? ` · ${wiki.stale.length} out of date` : ''}` : t('No wiki yet')) : ''],
      act(t('Write behaviour docs'), () => ai.writeBehaviourDocs(beh ? beh.items.filter((i) => i.status !== 'ok') : []), { ic: 'sparkle' }),
      wiki && wiki.exists ? act(t('Update wiki'), () => ai.generateWiki('update'), { ic: 'refresh' }) : act(t('Docs view'), () => workbench.showView('wiki'))),
    mk('ask', 'chat', t('Ask'), s2,
      chat.questions.length ? [h('ol.flow-qs', ...chat.questions.map((q) => h('li', q))), answer] : [ask],
      chat.questions.length ? act(t('Answer'), () => ai.answerFromFlow(answer.value), { primary: true, id: 'flowAnswerSend' }) : act(changeFirst ? t('Start (change first)') : how === 'plan-continue' ? t('Start (plan, then implement)') : t('Start (plan first)'), () => ai.startFromFlow(ask.value), { primary: true, id: 'flowStart', ic: 'sparkle' })),
    mk('plan', 'list', t('Plan'), s3,
      p ? [h('div.small', `${p.title} · ${reviewed}/${p.changes.length} ${t('reviewed')}`), h('pre.prop-tree.flow-tree', ...tree.slice(0, 14).map((l) => h('span', { class: /^\+/.test(l) ? 'add' : /^-/.test(l) ? 'del' : /^~/.test(l) ? 'mod' : '' }, l + '\n'))), tree.length > 14 ? h('div.small.muted', `+ ${tree.length - 14} more`) : '']
        : [changeFirst ? t('Change first: the edits will show here as a proposal.') : t('No proposal yet.')],
      p ? act(t('Review'), () => actions.reviewTo(p, orderedChanges(p)[0]), { primary: true, id: 'flowReview', ic: 'play' }) : act(t('Propose with AI'), () => commands.run('ai.plan'), { ic: 'sparkle' }),
      act(t('Load proposal…'), () => commands.run('proposal.load')),
      p && fs && fs.waiting && fs.stage === 'plan' ? act(t('Implement with AI'), () => ai.implementProposal(p), { ic: 'sparkle', id: 'flowImplement' }) : null,
      h('label.flow-how', { title: t('How changes are made (Settings ▸ Standards)') }, h('select#flowMode', { onchange: async (e: Event) => { state.settings = await window.atlas.setSettings({ proposalFlow: (e.target as HTMLSelectElement).value as typeof how }); soon(0); } },
        ...([['plan-first', t('Plan first (wait for my review)')], ['plan-continue', t('Plan, then implement')], ['change-first', t('Change first')]] as const).map(([v, l]) => h('option', { value: v, selected: v === how ? true : null }, l))))),
    mk('implement', 'edit', t('Implement'), s4,
      changed.length ? [h('ul.plain-list.flow-files', ...changed.slice(0, 6).map((f) => h('li.mono', f))), changed.length > 6 ? h('div.small.muted', `+ ${changed.length - 6} more`) : ''] : [t('Nothing changed yet.')],
      p && p.status !== 'applied' ? act(t('Apply (no AI)'), () => actions.applyProposal(p), { ic: 'check2' }) : null,
      p && p.status !== 'applied' ? act(t('Implement with AI'), () => ai.implementProposal(p), { ic: 'sparkle' }) : null,
      L.changes.length ? act(t('Show as proposal'), () => ai.showChangesAsProposal(L.changes), { ic: 'graph', id: 'flowAsProposal' }) : null),
    mk('test', 'check2', t('Test'), s5, [L.tests || (changed.length ? t('Run the tests your changes affect.') : t('No changes to test.'))],
      act(t('Run tests with AI'), () => { L.tests = t('Running…'); soon(); commands.run('tests.run'); }, { ic: 'play' }), act(t('Tests view'), () => workbench.showView('tests'))),
    mk('verify', 'shield', t('Verify'), s6,
      [L.standards === null ? t('Standards: not checked') : L.standards ? `${t('Standards')}: ${plural(L.standards, 'finding')}` : t('Meets your standards'), h('br'), L.docs === null ? t('Docs: not checked') : L.docs ? `${t('Docs')}: ${L.docs} ${t('to update')}` : t('Docs are in step with the code.')],
      act(t('Check standards'), async () => { await ai.checkStandardsNow(); }, { ic: 'shield' }), act(t('Check docs'), async () => { L.docs = 0; await ai.checkUncommitted(); soon(); }, { ic: 'book' })),
    mk('document', 'book', t('Document'), s7,
      [docsFor ? (cite ? `${plural(cite, 'doc')} ${t('describe the changed code')}` : t('No docs cite the changed files.')) : t('No changes.'), h('br'), ctx ? `${t('AI context files')}: ${ctxOk ? t('up to date') : t('need an update')}` : ''],
      cite && docsFor ? act(t('Update them'), () => ai.updateDocsFor(changed, docsFor.pages, docsFor.behaviour), { primary: true, ic: 'sparkle', id: 'flowDocsUpdate' }) : null,
      !ctxOk ? act(t('Update AI context files'), async () => { if (root) { await window.atlas.aiContextWrite(root); toast(t('AI context files updated')); soon(); } }) : null),
    mk('commit', 'commit', t('Commit'), s8,
      [git && git.repo ? (git.files.length ? `${plural(git.files.length, 'changed file')} on ${git.branch || 'HEAD'}` : t('Nothing to commit.')) : t('Not a git repository.')],
      act(t('Source control'), () => workbench.showView('scm'), { ic: 'branch' })),
  ];
  const current = fs ? fs.stage : live.stage || 'ask';
  // the shown chat's round decides what is passed and where it is, so the ring agrees with the chat's loop strip
  if (fs) for (const x of defs) { if (fs.visited.has(x.id as flowstate.StageId)) x.status = 'done'; if (x.id === fs.stage) x.status = fs.waiting ? 'todo' : 'now'; }
  const shown = picked && defs.some((d) => d.id === picked) ? picked : current;
  const di = defs.findIndex((d) => d.id === shown), d = defs[di];
  const done = defs.filter((x) => x.status === 'done').length;
  const cur = defs.find((x) => x.id === current);
  const loop = h('div.flow-loop');
  loop.innerHTML = ringSvg(defs, current, chat.busy);
  loop.append(...defs.map((x, i) => ringNode(x, i, defs.length, current, shown)),
    h('div.flow-hub', icon('refresh'), h('b', `${done} / ${defs.length}`), h('span.small.muted', t('stages done')),
      h('span.flow-hub-now', { class: chat.busy ? 'flow-hub-now busy' : 'flow-hub-now' }, chat.busy ? t('AI working…') : cur ? cur.title : ''),
      fs && fs.note ? h('span.flow-hub-note.small', fs.note) : null,
      fs && fs.waiting ? h('span.ai-flow-turn', t('Your turn')) : null),
    h('span.flow-next', { style: `left:${at(-22.5, 47)[0]}%;top:${at(-22.5, 47)[1]}%` }, '↻ ', t('next change')));
  const detail = h('section.flow-detail', { class: `flow-detail ${d.status}`, 'data-stage': d.id },
    h('div.flow-head', h('span.flow-num', String(di + 1)), icon(d.ic), h('b', d.title), h('span.flow-word', STATE_WORD(d.status)), h('span.grow'),
      h('button.icon-btn.tiny', { title: t('Previous stage'), onclick: () => { picked = defs[(di + defs.length - 1) % defs.length].id; soon(0); } }, icon('arrow-left')),
      h('button.icon-btn.tiny', { title: t('Next stage'), onclick: () => { picked = defs[(di + 1) % defs.length].id; soon(0); } }, icon('arrow-right'))),
    h('div.flow-ev', ...d.evidence),
    h('div.flow-acts', ...d.acts.filter((a): a is HTMLElement => !!a)));
  // every chat in the loop: where each is, which waits for you; click to switch
  const chats = ai.flowChats();
  const chatRow = chats.length > 1 || (chats.length === 1 && !chats[0].current) ? h('div.flow-chats', { role: 'list', 'aria-label': t('Chats in the flow') },
    h('span.small.muted', t('Chats')),
    ...chats.map((c) => h('button.flow-chat', { role: 'listitem', class: `flow-chat${c.current ? ' current' : ''}${c.waiting ? ' wait' : c.busy ? ' busy' : ''}`, 'data-chat': c.id, title: `${c.title} — ${t(flowstate.STAGES.find((x) => x.id === c.stage)!.title)}${c.note ? ': ' + c.note : ''}`, onclick: () => { void ai.openChat(c.id); } },
      h('span.flow-chat-dot'), h('span.flow-chat-title', c.title), h('span.flow-chat-stage', t(flowstate.STAGES.find((x) => x.id === c.stage)!.title)), c.waiting ? h('span.ai-flow-turn', t('Your turn')) : null))) : null;
  const view = h('div.flow-view#flowView', h('div.flow-title', icon('flow'), h('b', t('Flow')), h('span.muted.small', ` — ${t('understand, ask, plan, implement, test, verify, document, commit')}`), h('span.grow'),
    h('button.tiny', { onclick: () => commands.run('center.graph') }, icon('graph'), t('Graph'))), chatRow, h('div.flow-body', loop, detail));
  // replace the DOM only when something changed (keeps typed text, focus and a button being clicked)
  const sig = view.outerHTML;
  if (sig === lastSig && el.querySelector('#flowView')) return;
  lastSig = sig;
  el.textContent = '';
  el.append(view);
}

/** Point the Flow view at a stage (the AI's current one; clears the user's pick) and re-render. */
export function focus(stageId: string): void { live.stage = stageId; picked = null; soon(); }
/** Show a stage's details (the user picked it, e.g. on the chat's loop strip). */
export function show(stageId: string): void { picked = stageId; soon(0); }
/** A new chat starts: forget what a chat not started yet had and the user's picked stage (other chats keep theirs). */
export function resetChanges(): void { picked = null; perChat.delete(''); soon(); }
