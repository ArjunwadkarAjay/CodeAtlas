/*
 * Code Atlas renderer — AI tab (pi coding agent).
 *
 *   Plan  read-only tools; the agent ends with a proposal that is drawn on
 *         the graph for review (accept / reject per change), then
 *         "Apply accepted" hands the accepted changes to an Auto run
 *   Auto  the agent edits files; every edit is snapshotted, shown as a diff
 *         and can be reverted per file or all; the repo is re-indexed after
 *
 * Nodes the agent reads light up on the graph (heat); nodes it edits too.
 * "Document this / Document missing" (inspector findings) and "Suggest
 * cross-repo links" (workspaces) are prompts on the same pipeline.
 */
import * as i18n from './i18n.js';
import * as flowstate from './flowstate.js';
import { STAGES, type StageId } from './flowstate.js';
import { BRIEF_FILE } from '../../shared/behaviour.js';
import { proposalTree } from '../../shared/changeview.js';
import { proposalFromChanges } from '../../shared/fromchanges.js';
/** The wiki folder (prefix of its files). */
const WIKI_ROOT = BRIEF_FILE.split('/')[0] + '/';
import { isTestPath } from '../../shared/model.js';
import { $, h, plural, toast, diffHtml, md, askText } from './util.js';
import { state, actions, aiReady, type LoadedProposal } from './context.js';
import { select as selectTab, openFile } from './dock.js';
import { ruleTitle } from './findings.js';
import { findingActions } from './sidebar.js';
import { icon, iconButton } from './icons.js';
import * as applyview from './applyview.js';
import * as verifyview from './verifyview.js';
import * as design from './design.js';
import { orderedChanges } from '../../shared/proposal.js';
import { wikiGeneratePrompt, wikiAskPrompt, fixFindingsPrompt, groupByRule, standardsFixPrompt, reviseProposalPrompt, improveRulePrompt, writeTestsPrompt, runTestsPrompt, replyLanguage, behaviourDocsPrompt, wikiSyncPrompt, BEHAVIOUR_CONTEXT, clarifyFirstPrompt } from '../../shared/prompts.js';
import * as falsepos from './falsepos.js';
import * as testsView from './tests.js';
import { designDelta, configOf } from '../../shared/verify.js';
import type { AiEventIpc, AiFileChange, AiLink, AiMode, DocsCheckIpc, DocsCheckItemIpc, StandardsIpc, RuleEntryIpc, FalsePositiveIpc, TestFileIpc } from '../../shared/ipc.js';
import type { CodeAtlasIndex, Finding, Proposal } from '../../shared/types.js';

let mode: AiMode = 'plan';
let session: { id: number; mode: AiMode; root: string } | null = null;
/** The chat shown in the tab (null: a new chat not started yet). */
let chatId: string | null = null;
/** Running agent per chat (several chats can run at once). */
const sessions = new Map<string, { id: number; mode: AiMode; root: string }>();
/** Chats whose agent is busy, and chats with news since they were last shown. */
const busyChats = new Set<string>();
const unseen = new Set<string>();
/** Model chosen for the shown chat ('' = the default from Settings). */
let chatModel = '';
/** The label the history shows for the next quiet prompt. */
let pendingLabel = '';
let busy = false;
let current: HTMLElement | null = null; // assistant message being streamed
let currentText = '';
const tools = new Map<string, HTMLElement>();
const touched = new Set<string>();
let lastProposal: LoadedProposal | null = null;
/** "Plan, then implement": per chat, the plan it implements once its planning turn settles (raw data for chats that are not shown). */
const pendingImplement = new Map<string, LoadedProposal | Proposal>();
/** Plans of chats that were not shown when they arrived: loaded and shown when the chat is opened. */
const parked = new Map<string, Proposal>();
/** Chats that stopped with an error the user has not seen yet (cleared when the chat is opened). */
const errored = new Map<string, string>();
/** Text of the message a chat that is not shown is writing (to spot its questions). */
const bgText = new Map<string, string>();
/** Which chat wrote a proposal (so Implement with AI continues in that chat). */
const proposalChat = new Map<string, string>();
/** Chats whose current round changed files (their loop goes on to verify, document and commit). */
const edited = new Set<string>();
let pendingLinks: AiLink[] = [];
let settleWaiter: (() => void) | null = null;
/** Waiters for a specific chat's next settle (the fix queue keeps working while another chat is shown). */
const chatWaiters = new Map<string, () => void>();
let everythingRunning = false;
let stopEverything = false;

/** The AI log element. */
const log = () => $('#aiLog');

/** Show or clear the busy state of the AI tab: the status text, the send button as send / stop, `.ai-busy` on the pane and the loop strip's activity dot. */
function setBusy(b: boolean, label?: string): void {
  busy = b;
  $('#aiStatus').textContent = label || (b ? 'Working…' : session ? 'Ready' : '');
  const send = $('#aiSend') as HTMLButtonElement;
  send.textContent = '';
  send.append(icon(b ? 'stop' : 'send'));
  send.title = b ? 'Stop (the chat is kept)' : 'Send (Ctrl/Cmd+Enter)';
  send.setAttribute('aria-label', b ? 'Stop' : 'Send');
  send.classList.toggle('busy', b);
  if (document.getElementById('aiFlow')) renderStrip();
  const pane = document.getElementById('aiPane');
  if (pane) pane.classList.toggle('ai-busy', b);
}

/** A short relative time ("just now", "5 min ago", "yesterday", or the date). */
function ago(iso: string): string {
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  if (s < 172800) return 'yesterday';
  return new Date(iso).toLocaleDateString();
}

/** Prompts offered on an empty chat. */
const SUGGESTIONS: [string, string][] = [
  ['graph', 'Explain the architecture of this repository: the main parts, how they depend on each other, and where to start reading.'],
  ['target', 'What does the selected code do, who calls it, and what would break if I changed it?'],
  ['wand', 'Find the worst design problems in the selection and propose how to fix them.'],
  ['edit', 'Write the missing documentation in the selected folder.'],
  ['check2', 'Write tests for the untested code of this project, business rules first: use the inline docs, the requirements and the docs wiki (atlas_guide "tests").'],
];

/** The welcome screen of an empty chat: what it does, suggested prompts and the recent chats to continue. */
function welcome(): HTMLElement {
  const box = h('div.ai-welcome',
    h('div.ai-hero', icon('sparkle'), h('div', h('div.ai-hero-title', 'Ask about this code'), h('div.small.muted', INTRO))),
    h('div.ai-suggest', ...SUGGESTIONS.map(([ic, text]) => h('button.ai-sug', { title: 'Use this prompt', onclick: () => { const t = $('#aiInput') as HTMLTextAreaElement; t.value = text; t.dispatchEvent(new Event('input')); t.focus(); } }, icon(ic as Parameters<typeof icon>[0]), h('span', text)))));
  const recent = chatList.slice(0, 6);
  if (recent.length) {
    box.appendChild(h('div.ai-recent',
      h('div.ai-recent-head', h('span', 'Recent chats'), h('span.grow'), chatList.length > recent.length ? h('button.link.small', { onclick: () => toggleHistory(true) }, `All ${chatList.length}`) : null),
      ...recent.map((c) => h('button.ai-recent-item', { title: `Continue "${c.title}"`, onclick: () => { void openChat(c.id); } },
        icon('chat'), h('span.ai-recent-title', c.title),
        sessions.has(c.id) ? h('span.live-dot', { title: busyChats.has(c.id) ? 'working' : 'open' }) : null,
        h('span.ai-recent-meta', `${ago(c.updated)} · ${c.messages}`)))));
  }
  return box;
}

/** Show or hide the chat history panel. */
function toggleHistory(show?: boolean): void {
  const b = $('#aiHistory');
  b.hidden = show == null ? !b.hidden : !show;
  if (!b.hidden) void refreshChats();
}

/** Scroll the AI log to the end. */
function scroll(): void { const l = log(); l.scrollTop = l.scrollHeight; syncJump(); }
/** Is the log scrolled to (near) the end? New text only follows the end then. */
function nearBottom(): boolean { const l = log(); return l.scrollHeight - l.scrollTop - l.clientHeight < 80; }
/** Show the "jump to latest" button when the log is scrolled up. */
function syncJump(): void { const b = document.getElementById('aiJump'); if (b) b.hidden = nearBottom(); }

/** Append a message to the AI log. */
function addMsg(role: 'user' | 'assistant' | 'note' | 'error', text: string): HTMLElement {
  const el = h(`div.ai-msg.${role}`);
  if (role === 'assistant') el.innerHTML = md(text); else el.textContent = text;
  if (role === 'user') pendingLabel = text;
  const stick = nearBottom();
  log().appendChild(el);
  if (stick || role === 'user') scroll();
  return el;
}

/** Node ids mentioned in tool arguments / results (for graph highlighting). */
function idsOf(v: unknown): string[] {
  const out: string[] = [];
  const model = state.model;
  if (!model) return out;
  const visit = (x: unknown) => {
    if (typeof x === 'string') { if (model.get(x)) out.push(x); return; }
    if (Array.isArray(x)) { x.forEach(visit); return; }
    if (x && typeof x === 'object') Object.values(x as Record<string, unknown>).forEach(visit);
  };
  visit(v);
  return out;
}

/** Node ids of files the agent touched. */
function fileIds(files: unknown): string[] {
  const model = state.model;
  if (!model || !Array.isArray(files)) return [];
  return (files as string[]).map((f) => String(f)).filter((f) => model.get(f));
}

/** Light up nodes the agent read or edited. */
function light(ids: string[]): void {
  if (!ids.length) return;
  for (const id of ids) touched.add(id);
  for (const id of [...touched]) if (!state.model || !state.model.get(id)) touched.delete(id);
  actions.highlight(new Set(touched));
}

/** Handle one event streamed from the agent (text, tools, proposals with Review / Apply / Implement with AI, links, changes with a re-index, the docs and standards checks, settle). An answer naming false positives gets Mark buttons. After code changes, offers to add tests. Includes the wiki / behaviour docs sync notice. Proposals show as a compact tree. Moves the chat's loop: a proposal waits for the review (plan first) or is implemented once the turn settles (plan, then implement); questions wait for answers. A plan from a chat that is not shown is parked (or implemented in the background for plan, then implement) instead of taking over the graph. */
function onEvent(e: AiEventIpc): void {
  switch (e.type) {
    case 'status':
      if (e.state === 'running') setBusy(true);
      if (e.state === 'idle') setBusy(false);
      if (e.state === 'starting') setBusy(true, `starting the assistant${e.detail ? ' (' + e.detail + ')' : ''}…`);
      if (e.state === 'exited') { if (chatId) sessions.delete(chatId); session = null; setBusy(false, `stopped${e.detail ? ' · ' + e.detail : ''}`); }
      break;
    case 'text':
      if (!current) { current = addMsg('assistant', ''); currentText = ''; }
      currentText += e.delta;
      current.innerHTML = md(currentText);
      scroll();
      break;
    case 'message_end':
      if (current) offerFalsePositives(current, currentText);
      if (/^\s*Q\s*\d*[:.)]/im.test(currentText)) flowstate.set(chatId, 'ask', i18n.t('Waiting for your answers'), true);
      current = null;
      break;
    case 'tool_start': {
      current = null;
      const args = JSON.stringify(e.args);
      const card = h('details.ai-tool', h('summary', h('span.tool-name', e.name), ' ', h('span.muted.small', args.length > 90 ? args.slice(0, 89) + '…' : args)));
      tools.set(e.id, card);
      log().appendChild(card);
      light(idsOf(e.args));
      scroll();
      break;
    }
    case 'tool_end': {
      const card = tools.get(e.id);
      if (card) {
        card.classList.add(e.isError ? 'error' : 'done');
        card.appendChild(h('pre.tool-out', e.text.slice(0, 6000)));
        const ids = [...idsOf(e.details && e.details.ids), ...fileIds(e.details && e.details.files)];
        if (ids.length) card.appendChild(h('div.small', ...ids.slice(0, 12).map((id) => h('button.link', { onclick: () => actions.reveal(id) }, id + ' '))));
        light(ids);
      }
      break;
    }
    case 'settled':
      setBusy(false);
      if (settleWaiter) { const w = settleWaiter; settleWaiter = null; w(); }
      if (e.aborted) { addMsg('note', 'Stopped.'); pendingImplement.delete(chatId || ''); }
      { const pi = pendingImplement.get(chatId || ''); if (pi) { pendingImplement.delete(chatId || ''); void implementHere(pi as LoadedProposal); } else settleStage(chatId); }
      break;
    case 'error':
      addMsg('error', e.message);
      break;
    case 'stderr':
      if (/error|fail|denied|unauthori[sz]ed|not found/i.test(e.text)) addMsg('error', e.text.trim().split('\n').slice(-3).join('\n'));
      break;
    case 'proposal': {
      const p = actions.addProposal(e.data, 'assistant');
      if (p) showProposal(p, mode === 'plan');
      break;
    }
    case 'links':
      pendingLinks = e.links;
      renderLinks();
      break;
    case 'docs':
      showDocsCheck(e.result, e.autofix);
      break;
    case 'changes':
      renderChanges(e.changes);
      noteEdits(chatId, e.changes);
      offerTests(e.changes);
      break;
    case 'standards':
      void onStandards(chatId, e.result, e.autofix);
      break;
    case 'wiki':
      void onWikiSync(chatId, e);
      break;
    default:
      break;
  }
}

/** Start an agent session in a mode (Propose = plan, Agent = auto) if none is running for this chat. A chat that gets its id keeps its loop stage. */
async function ensureSession(m: AiMode): Promise<boolean> {
  if (!state.root) { toast('Open a repository first', 'error'); return false; }
  const cur = chatId ? sessions.get(chatId) : undefined;
  if (cur && cur.mode === m && cur.root === state.root) { session = cur; return true; }
  try {
    setBusy(true, 'starting the assistant…');
    const info = await window.atlas.aiStart(state.root, m, chatId || undefined, chatModel || undefined);
    if (info.chat && info.chat !== chatId) flowstate.rename(chatId, info.chat);
    chatId = info.chat || chatId;
    session = { id: info.id, mode: m, root: state.root };
    if (chatId) sessions.set(chatId, session);
    void refreshChats();
    void loadModels();
    addMsg('note', `${info.engine ? info.engine : 'Assistant'} started in ${m === 'plan' ? 'Propose (read-only; writes a reviewable proposal with the code)' : 'Agent (edits files; every edit is revertible)'} mode in ${info.workspace ? 'workspace ' + info.workspace : info.cwd}.`);
    setBusy(false);
    return true;
  } catch (e) {
    setBusy(false, 'not started');
    addMsg('error', (e as Error).message);
    return false;
  }
}

/** Whether the selected node goes with the next prompt (the chip's ×). */
let useSelection = true;
/** The context chip above the composer: the selected node (or the open level) that goes with the prompt. */
export function renderContext(): void {
  const box = document.getElementById('aiContext');
  if (!box) return;
  box.textContent = '';
  const model = state.model;
  const id = model && state.selected && model.get(state.selected) ? state.selected : model && state.container && model.get(state.container) ? state.container : null;
  if (!id || !model) { box.hidden = true; return; }
  const n = model.get(id)!;
  box.hidden = false;
  box.appendChild(h('span.ctx-chip' + (useSelection ? '' : '.off'), { title: useSelection ? `${n.kind} ${n.id} goes with your prompt — click × to leave it out` : 'Left out — click to include it again', onclick: () => { if (!useSelection) { useSelection = true; renderContext(); } } },
    icon(n.kind === 'dir' || n.kind === 'package' || n.kind === 'repository' ? 'folder' : n.kind === 'file' ? 'file' : 'target'), h('span', n.name || n.id), h('span.muted', ` ${n.kind}`),
    useSelection ? iconButton('x', 'Leave it out of the prompt', () => { useSelection = false; renderContext(); }) : null));
}

/** Context the agent gets with every prompt: the selected node (unless the context chip was removed), the open level and the workspace. */
function context(): string {
  const model = state.model;
  const bits: string[] = [];
  if (!useSelection) return '';
  if (model && state.selected && model.get(state.selected)) {
    const n = model.get(state.selected)!;
    bits.push(`Selected node: ${n.id} (${n.kind}${n.path ? `, ${n.path}${n.line ? ':' + n.line : ''}` : ''})`);
  }
  if (model && state.container && model.get(state.container)) bits.push(`Graph view is inside: ${state.container}`);
  if (state.workspace) bits.push(`Workspace graph: ${state.workspace}`);
  return bits.length ? `\n\n[Code Atlas context]\n${bits.join('\n')}` : '';
}

/** Send a prompt to the shown chat with the current context, or (`opts.chat`) straight to a task chat that is not shown; Propose prompts ask for the code of every change so Apply needs no AI. Asks for replies in the display language when it is not English. Adds the behaviour-docs line when the repository has behaviour docs. Shows the Flow view at the chat's stage; Propose asks for compact proposals. Starts a round of the chat's loop (Plan or Implement). */
export async function ask(text: string, m: AiMode = mode, opts?: { quiet?: boolean; chat?: string | null }): Promise<void> {
  if (!text.trim()) return;
  const instructions = m === 'plan'
    ? '\n\n(Propose mode: investigate with the atlas_* tools and read; do not modify files. Finish by calling atlas_propose with a codeatlas.proposal/v1 proposal. Give every change that changes code its exact code so it can be applied without you: prefer `code.diff`, a unified diff with `--- a/<path>` / `+++ b/<path>` headers and 3 lines of context taken from the current file; for a new symbol give `code.after`; for a replacement give `code.before` copied exactly from the file and `code.after`. Keep it compact: a 1–2 sentence summary, short step titles, one-sentence rationales, ops written as add_function / update_method / delete_class / add_calls.)'
    : '\n\n(Agent mode: make the change with edit / write / atlas_rewrite, run the affected tests with atlas_run_tests, then summarize.)';
  const extra = (await hasBehaviourDocs()) ? BEHAVIOUR_CONTEXT : '';
  // A task chat that is not shown (a fix queue, Document everything) keeps working in the background.
  const target = opts && opts.chat;
  if (target && target !== chatId) {
    const label = pendingLabel || text.slice(0, 200);
    pendingLabel = '';
    if (!sessions.has(target)) throw new Error('That chat\'s assistant has stopped');
    await window.atlas.aiPrompt(text + instructions + extra + replyLanguage(i18n.info().english), target, label);
    beginStage(target, m, !!extra);
    busyChats.add(target);
    renderChatPicker();
    return;
  }
  if (!(await ensureSession(m))) return;
  beginStage(chatId, m, !!extra);
  // the Flow view follows the chat (Settings ▸ AI assistant ▸ Show the Flow view when a chat starts)
  window.dispatchEvent(new CustomEvent('atlas:flow-show', { detail: { stage: m === 'plan' ? 'plan' : 'implement' } }));
  if (!opts || !opts.quiet) addMsg('user', text);
  const label = !opts || !opts.quiet ? text : (pendingLabel || text.slice(0, 200));
  pendingLabel = '';
  try { await window.atlas.aiPrompt(text + context() + instructions + extra + replyLanguage(i18n.info().english), chatId || undefined, label); setBusy(true); if (chatId) busyChats.add(chatId); } catch (e) { addMsg('error', (e as Error).message); }
}

/** A plan arrived in the shown chat: the loop waits for the review (plan first) or goes on once the turn settles (plan, then implement — only from Propose, so it never loops); then the plan's tree and actions. */
function showProposal(p: LoadedProposal, fromPropose: boolean): void {
  lastProposal = p;
  if (chatId) proposalChat.set(p.id, chatId);
  const goOn = !!state.settings && state.settings.proposalFlow === 'plan-continue' && fromPropose;
  if (goOn) { pendingImplement.set(chatId || '', p); flowstate.set(chatId, 'implement', i18n.t('Plan ready — implementing without waiting')); }
  else flowstate.set(chatId, 'plan', i18n.t('Plan ready — waiting for your review'), true);
  addMsg('note', goOn ? `Proposal "${p.title}" (${plural(p.changes.length, 'change')}) is on the graph. Implementing it next without waiting (Settings ▸ Standards ▸ How changes are made).`
    : `Proposal "${p.title}" (${plural(p.changes.length, 'change')}) is on the graph. Waiting for your review: step through it, then Apply (no AI) or Implement with AI.`);
  proposalCard(p);
}

/** The plan's compact tree and its actions (Review changes, Apply without AI, Implement with AI in this chat). */
function proposalCard(p: LoadedProposal): void {
  const tree = proposalTree(p, (x) => (state.model ? state.model.get(x) : undefined));
  if (tree.length) log().appendChild(h('pre.prop-tree', ...tree.map((l) => h('span', { class: /^\+/.test(l) ? 'add' : /^-/.test(l) ? 'del' : /^~/.test(l) ? 'mod' : '' }, l + '\n'))));
  log().appendChild(h('div.ai-actions',
    h('button.tiny', { onclick: () => actions.reviewTo(p, orderedChanges(p)[0]) }, icon('play'), 'Review changes'),
    h('button.tiny.primary.ai-apply', { title: 'Apply the proposal\'s code to the files as written (no AI); you see every file first', onclick: () => { flowstate.set(chatId, 'implement', i18n.t('Applying the proposal (no AI)')); void actions.applyProposal(p); } }, icon('check2'), 'Apply'),
    h('button.tiny.ai-implement', { title: 'Ask the AI (Agent mode, in this chat) to implement the accepted changes', onclick: () => { void implementHere(p); } }, icon('sparkle'), 'Implement with AI')));
  scroll();
}

/** A plan arrived in a chat that is not shown: plan first parks it (loaded when the chat is opened) and the chat waits; plan, then implement goes on in the background once that turn settles. */
function onBackgroundProposal(chat: string, data: Proposal, wasPropose: boolean): void {
  if (data && data.id) proposalChat.set(String(data.id), chat);
  if (state.settings && state.settings.proposalFlow === 'plan-continue' && wasPropose) {
    pendingImplement.set(chat, data);
    flowstate.set(chat, 'implement', i18n.t('Plan ready — implementing without waiting'));
  } else {
    parked.set(chat, data);
    flowstate.set(chat, 'plan', i18n.t('Plan ready — open the chat to review it'), true);
    toast(i18n.t('A chat is waiting for your review: {title}', { title: (chatList.find((c) => c.id === chat) || { title: data.title || '' }).title }));
  }
}

/** Implement a plan in a chat that is not shown (plan, then implement): its assistant restarts in Agent mode and gets the plan. */
async function implementInBackground(chat: string, data: Proposal | LoadedProposal): Promise<void> {
  if (!state.root) return;
  try {
    const info = await window.atlas.aiStart(state.root, 'auto', chat, undefined);
    sessions.set(chat, { id: info.id, mode: 'auto', root: state.root });
    await ask(implementText(data as LoadedProposal, (data.changes || []) as LoadedProposal['changes']), 'auto', { chat });
  } catch {
    parked.set(chat, data as Proposal);
    flowstate.set(chat, 'plan', i18n.t('Plan ready — open the chat to implement it'), true);
  }
}

/** The chats with a stage in the loop (for the Flow view and the strip): title, stage, note, working / waiting, shown. */
export function flowChats(): { id: string; title: string; stage: StageId; note: string; waiting: boolean; busy: boolean; current: boolean }[] {
  return flowstate.all().filter(([k]) => k).map(([k, st]) => ({ id: k, title: (chatList.find((c) => c.id === k) || { title: i18n.t('Chat') }).title, stage: st.stage, note: st.note, waiting: st.waiting, busy: busyChats.has(k), current: k === chatId }));
}

/** A request was sent to a chat: a new round of the loop (after an answer or a commit-ready round) at Plan (Propose) or Implement (Agent); Ask and Understand (behaviour docs present) count as passed. */
function beginStage(chat: string | null, m: AiMode, understood: boolean): void {
  const prev = flowstate.of(chat);
  const answering = !!prev && prev.stage === 'ask' && prev.waiting;
  if (!prev || (!prev.waiting && (prev.stage === 'commit' || prev.stage === 'ask'))) { flowstate.restart(chat); if (chat) edited.delete(chat); }
  flowstate.set(chat, m === 'plan' ? 'plan' : 'implement', m === 'plan' ? i18n.t('The assistant is planning…') : i18n.t('The assistant is making the change…'));
  flowstate.pass(chat, 'ask', ...(understood ? ['understand' as StageId] : []));
  if (answering) flowstate.pass(chat, 'ask');
}

/** A chat settled: after edits it is ready to commit (the checks that follow may send it back to Verify / Document); without edits or a proposal it answered. */
function settleStage(chat: string | null): void {
  const st = flowstate.of(chat);
  if (!st || st.waiting) return;
  if (chat && edited.has(chat)) flowstate.set(chat, 'commit', i18n.t('Ready to commit — review the changes in Source control'));
  else if (st.stage === 'plan' || st.stage === 'implement') flowstate.set(chat, 'ask', i18n.t('Answered — nothing changed'));
}

/** Move a chat's loop on its events (also for chats that are not shown): tests run, files changed, standards / docs checks, docs that cite the changes. Findings waiting for Fix / Ignore make it the user's turn. */
function trackStage(chat: string | null, e: AiEventIpc): void {
  if (!flowstate.of(chat)) return;
  const idle = !chat || !busyChats.has(chat);
  switch (e.type) {
    case 'tool_start': if (/run_tests/.test(e.name)) flowstate.set(chat, 'test', i18n.t('Running the affected tests')); break;
    case 'changes': if (chat) edited.add(chat); flowstate.set(chat, 'implement', `${plural(e.changes.length, 'file')} ${i18n.t('changed')}`); break;
    case 'standards': {
      const n = e.result.findings.length;
      if (n) flowstate.set(chat, 'verify', e.autofix ? `${plural(n, 'finding')} ${i18n.t('against your standards')} — ${i18n.t('fixing')}` : `${plural(n, 'finding')} — ${i18n.t('fix or ignore')}`, !e.autofix);
      else if (idle) flowstate.set(chat, 'commit', i18n.t('Meets your standards — ready to commit'));
      break;
    }
    case 'docs': { const n = e.result.counts['docs-required'] || 0; if (n) flowstate.set(chat, 'document', `${plural(n, 'symbol')} ${i18n.t('need their docs updated')}`); break; }
    case 'wiki': { const n = e.pages.length + e.behaviour.length; if (n) flowstate.set(chat, 'document', `${plural(n, 'doc')} ${i18n.t('describe the changed code')}`); break; }
    default: break;
  }
}

/** Implement a reviewed proposal in the shown chat (Agent mode): the next step of its loop. */
async function implementHere(p: LoadedProposal): Promise<void> {
  if (!needAi()) return;
  const accepted = p.changes.filter((c) => (state.review[`${p.id}/${c.id}`] || c.review) !== 'rejected');
  if (!accepted.length) { toast('Every change is rejected', 'error'); return; }
  setMode('auto');
  addMsg('note', `Implementing ${plural(accepted.length, 'accepted change')} of "${p.title}".`);
  await ask(implementText(p, accepted), 'auto', { quiet: true });
}

/** The prompt that implements accepted changes of a reviewed proposal. */
const implementText = (p: LoadedProposal, accepted: LoadedProposal['changes'], applied?: string[]): string =>
  `Implement these accepted changes of the reviewed proposal exactly (code snippets are guidance; keep the codebase compiling and tests passing):${applied && applied.length ? `\n\nThese changes of the same proposal are already applied in the files (do not redo them): ${applied.join(', ')}.` : ''}\n\n${JSON.stringify({ id: p.id, title: p.title, plan: p.plan, changes: accepted }, null, 2)}`;

/** The default mode of a new chat from Settings ▸ Standards ▸ How changes are made (change first → Agent, otherwise Propose). */
const defaultMode = (): AiMode => (state.settings && state.settings.proposalFlow === 'change-first' ? 'auto' : 'plan');

/** Whether a chat needs the user: it waits (plan to review, questions, findings to decide) or stopped with an error. */
const needsYou = (id: string): boolean => !!(flowstate.of(id) && flowstate.of(id)!.waiting) || errored.has(id);

/** Show or hide the chat list (on a narrow pane it opens as an overlay; on a wide one the choice is remembered). */
function toggleChatList(force?: boolean): void {
  const pane = $('#aiPane');
  if (pane.getBoundingClientRect().width < 520) { pane.classList.toggle('chats-open', force); return; }
  pane.classList.toggle('chats-off', force === undefined ? undefined : !force);
  try { localStorage.setItem('codeatlas.aiChatsOff', pane.classList.contains('chats-off') ? '1' : '0'); } catch { /* storage blocked */ }
}

/**
 * The chat list beside the conversation: "Needs you" (waiting for a review, answers or a decision, or stopped
 * with an error), "Working" and "Recent" chats, each with its stage or last update; click to open. The number
 * of other chats that need the user shows on the AI tab and the top bar's AI button.
 */
function renderChatList(): void {
  const el = document.getElementById('aiChats');
  if (!el) return;
  const known = new Map(chatList.map((c) => [c.id, c]));
  const ids = [...new Set([...flowstate.all().map(([k]) => k).filter(Boolean), ...busyChats, ...errored.keys(), ...chatList.slice(0, 12).map((c) => c.id)])];
  /** One row: status dot, title, stage / note or last update. */
  const row = (id: string | null) => {
    const c = id ? known.get(id) : undefined;
    const st = id ? flowstate.of(id) : flowstate.of(null);
    const need = !!id && needsYou(id), busyNow = !!id && busyChats.has(id);
    const stage = st ? STAGES.find((x) => x.id === st.stage) : undefined;
    const sub = id && errored.has(id) ? i18n.t('Stopped with an error') : st && stage ? `${i18n.t(stage.title)}${st.note ? ' — ' + st.note : ''}` : c ? `${ago(c.updated)} · ${plural(c.messages, 'message')}` : i18n.t('Not started');
    const cur = (id || null) === (chatId || null);
    return h('button.ai-chat-row', { class: `ai-chat-row${cur ? ' current' : ''}${need ? ' need' : busyNow ? ' busy' : id && unseen.has(id) ? ' unseen' : ''}`, 'data-chat': id || '', 'aria-current': cur ? 'true' : null, title: `${c ? c.title : i18n.t('New chat')} — ${sub}`, onclick: () => { if (!cur) void openChat(id); if ($('#aiPane').classList.contains('chats-open')) toggleChatList(false); } },
      h('span.ai-chat-dot'),
      h('span.ai-chat-text', h('span.ai-chat-title', c ? c.title : i18n.t('New chat')), h('span.ai-chat-sub', sub)),
      need ? h('span.ai-flow-turn', i18n.t('Your turn')) : null);
  };
  const needIds = ids.filter((id) => needsYou(id));
  const workIds = ids.filter((id) => !needsYou(id) && busyChats.has(id));
  const restIds = ids.filter((id) => !needsYou(id) && !busyChats.has(id)).sort((a, b) => String((known.get(b) || { updated: '' }).updated).localeCompare(String((known.get(a) || { updated: '' }).updated)));
  /** A titled group (left out when empty). */
  const group = (title: string, cls: string, rows: HTMLElement[]) => rows.length ? h('div.ai-chats-group', { class: `ai-chats-group ${cls}` }, h('div.ai-chats-label', title, h('span.count', String(rows.length))), ...rows) : null;
  const others = needIds.filter((id) => id !== chatId).length;
  el.textContent = '';
  el.append(
    h('div.ai-chats-head', h('b', i18n.t('Chats')), others ? h('span.ai-flow-turn', { title: i18n.t('Chats that need you') }, String(others)) : null, h('span.grow'),
      iconButton('plus', 'New chat (the others keep running)', () => newChat())),
    h('div.ai-chats-list',
      !chatId ? group(i18n.t('This chat'), 'g-new', [row(null)]) : null,
      group(i18n.t('Needs you'), 'g-need', needIds.map(row)),
      group(i18n.t('Working'), 'g-busy', workIds.map(row)),
      group(i18n.t('Recent'), 'g-recent', restIds.map(row))));
  // the count of other chats that need the user, on the AI tab and the top bar's AI button
  for (const sel of ['#aiTab', '#btnAI']) {
    const b = document.querySelector<HTMLElement>(sel);
    if (!b) continue;
    if (others) b.dataset.attn = String(others); else delete b.dataset.attn;
    b.setAttribute('aria-description', others ? `${others} ${i18n.t('chats need you')}` : '');
  }
}

/** "2 other chats · 1 waiting for you": switches to the first other chat that waits for you (or else one that works); null when no other chat is busy or waiting. */
function othersButton(): HTMLElement | null {
  const others = flowChats().filter((c) => !c.current && (c.busy || c.waiting));
  if (!others.length) return null;
  const wait = others.filter((c) => c.waiting);
  const go = wait[0] || others[0];
  return h('button.link.small#aiFlowOthers', { title: `${i18n.t('Open')} "${go.title}"`, onclick: () => { void openChat(go.id); } },
    `${plural(others.length, 'other chat')}${wait.length ? ` · ${wait.length} ${i18n.t('waiting for you')}` : ` · ${i18n.t('working')}`}`);
}

/** The chat's loop strip: the eight stages (passed ✓, current highlighted), "↻" back to the start, and where the chat is ("Plan — waiting for your review"). Clicking opens the Flow view at that stage. Shows "N other chats · M waiting for you" (switches to the waiting one), also when this chat has no stage. */
function renderStrip(): void {
  const el = document.getElementById('aiFlow');
  if (!el) return;
  const st = flowstate.of(chatId);
  el.hidden = !st;
  el.textContent = '';
  if (!st) { const o = othersButton(); if (o) { el.hidden = false; el.append(h('div.ai-flow-label', h('span.grow'), o)); } return; }
  const i = STAGES.findIndex((s) => s.id === st.stage);
  /** Open the Flow view at a stage. */
  const show = (stage: string) => window.dispatchEvent(new CustomEvent('atlas:flow-show', { detail: { stage, force: true } }));
  el.append(
    h('div.ai-flow-track', { role: 'list', 'aria-label': i18n.t('Where this chat is in the flow') },
      ...STAGES.map((s, k) => h('button.ai-flow-dot', { role: 'listitem', class: `ai-flow-dot${k === i ? ' now' : st.visited.has(s.id) ? ' done' : ''}${k === i && st.waiting ? ' wait' : ''}`, 'data-stage': s.id, title: `${k + 1}. ${i18n.t(s.title)}`, onclick: () => show(s.id) }, icon(s.ic))),
      h('span.ai-flow-loop', { title: i18n.t('next change') }, '↻')),
    h('div.ai-flow-label',
      h('b', `${i + 1}. ${i18n.t(STAGES[i].title)}`),
      st.note ? h('span.muted', ` — ${st.note}`) : null,
      st.waiting ? h('span.ai-flow-turn', i18n.t('Your turn')) : busy ? h('span.ai-flow-busy', '●') : null,
      h('span.grow'),
      othersButton(),
      h('button.link.small#aiFlowOpen', { onclick: () => show(st.stage) }, icon('flow'), i18n.t('Flow'))));
}

/**
 * Start a task (fix findings, add docs, implement a proposal, a design review…) in a new chat
 * titled by the task, so every piece of work has its own history, diffs and revert. Chats that
 * are already running keep running in parallel; an empty new chat is reused. Tells the Flow view a new chat started. */
async function startTask(title: string, m: AiMode, card?: HTMLElement | null): Promise<void> {
  open();
  window.dispatchEvent(new CustomEvent('atlas:flow-show', { detail: { stage: 'ask', fresh: true } }));
  if (chatId || log().querySelector('.ai-msg')) await openChat(null);
  setMode(m);
  pendingLabel = title;
  addMsg('user', title);
  if (card) { log().appendChild(card); scroll(); }
}

/** A card listing findings grouped by rule (rule title, count, locations) for a task chat. */
function findingsCard(items: Finding[]): HTMLElement {
  const groups = groupByRule(items);
  return h('div.ai-findings',
    h('div.ai-findings-head', icon('rules'), h('b', plural(items.length, 'finding')), h('span.muted', ` · ${plural(groups.length, 'rule')}`)),
    ...groups.map((g) => h('details.ai-fgroup', { open: groups.length <= 3 ? true : null },
      h('summary', h('span.sev-ico.s-' + g.items[0].severity, icon(('sev-' + g.items[0].severity) as Parameters<typeof icon>[0])), h('span.ai-fg-title', ruleTitle(g.rule, g.items[0].message)), h('span.count', String(g.items.length))),
      h('ul', ...g.items.slice(0, 30).map((f) => h('li', h('button.link.mono', { title: 'Open this location', onclick: () => { void openFile(f.file, f.line); } }, `${f.file}:${f.line}`))),
        g.items.length > 30 ? h('li.muted', `… ${g.items.length - 30} more`) : null))));
}

/** Ask the agent (Agent mode, in a new task chat) to implement the accepted changes of a proposal — or only `ids`, when the rest was applied from the proposal's code. Uses the shared implement prompt. */
async function applyProposal(p: LoadedProposal, ids?: string[], applied?: string[]): Promise<void> {
  if (!needAi()) return;
  const accepted = p.changes.filter((c) => (state.review[`${p.id}/${c.id}`] || c.review) !== 'rejected' && (!ids || ids.includes(c.id)));
  if (!accepted.length) { toast('Every change is rejected', 'error'); return; }
  await startTask(ids ? `Implement the other ${plural(accepted.length, 'change')} of "${p.title}" with AI` : `Implement ${plural(accepted.length, 'accepted change')} of "${p.title}" with AI`, 'auto');
  await ask(implementText(p, accepted, applied), 'auto', { quiet: true });
}

/** "Document this" / "Document missing (N)" from the inspector (a new task chat). */
export const documentMissing = (nodeId: string, findings: Finding[]): void => { void documentFindings(nodeId, findings); };
/** Ask the agent, in a new task chat showing the findings grouped by rule, to document the symbols of docs findings. */
async function documentFindings(nodeId: string, findings: Finding[]): Promise<void> {
  const list = findings.slice(0, 80).map((f) => `- ${f.file}:${f.line} ${f.message}${f.node ? ` [${f.node}]` : ''}`).join('\n');
  await startTask(`Document ${plural(findings.length, 'symbol')} under ${nodeId}`, mode, findingsCard(findings));
  void ask(`Write the missing documentation for these symbols (docstrings / doc comments in the language's convention; explain purpose, parameters, return value and errors; do not change behaviour). Use atlas_read for each symbol's relations to describe it accurately.${findings.length > 80 ? ` (first 80 of ${findings.length}; then call atlas_findings with category "docs" for the rest)` : ''}\n\n${list}`, mode, { quiet: true });
}

const DOC_RULES = 'Follow the codeatlas-docs skill: house standard (summary, purpose, how in 1-3 lines, inputs, output, errors, side effects, example) in the language\'s native doc format, from references/languages. Never change behaviour; docs-only edits.';

/** "Add documentation" / "Update documentation" for one node (symbol, file or folder), in a new task chat. */
export async function addDocs(nodeId: string, update = false): Promise<void> {
  const model = state.model;
  const n = model && model.get(nodeId);
  if (!n) return;
  if (!aiReady()) { toast('Set up an AI provider in Settings ▸ AI assistant to write docs'); actions.openSettings('ai'); return; }
  const folder = n.kind === 'dir' || n.kind === 'package' || n.kind === 'repository';
  const m: AiMode = state.settings.docsAddMode === 'plan' ? 'plan' : 'auto';
  const target = folder ? `the folder ${n.id}: write or update its README.md (or the language's package doc) from its real contents using atlas_read` : `${n.kind} ${n.name} (${n.path || ''}${n.line ? ':' + n.line : ''})`;
  await startTask(`${update ? 'Update' : 'Add'} documentation for ${n.name || n.id}`, m);
  void ask(`${update ? 'The documentation is out of date for' : 'Write the missing documentation for'} ${target}. Read it with atlas_read first. ${DOC_RULES} Finish by running atlas_doc_check.`, m, { quiet: true });
}

/** Docs check card: what needs docs, what was updated, what needs none. Refreshes the Inspector's docs state for the selection (not while the Flow view is shown). */
export function showDocsCheck(r: DocsCheckIpc, autofix = false): void {
  state.docsStale = r.items.filter((i) => i.verdict === 'docs-required').map((i) => ({ file: i.file, symbol: i.symbol, line: i.line, reason: i.reason }));
  if (state.selected && !document.body.classList.contains('flow-on')) actions.reveal(state.selected); // refresh the Inspector (not while the Flow view is shown: reveal would leave it)
  const need = r.items.filter((i) => i.verdict === 'docs-required');
  const none = r.items.filter((i) => i.verdict === 'no-logic-change');
  const done = r.items.filter((i) => i.verdict === 'docs-updated');
  const item = (i: DocsCheckItemIpc) => h('li', h('span.mono', `${i.file}:${i.line}`), ' ', h('b', i.symbol), h('span.muted.small', ` — ${i.reason}`));
  const card = h('div.sec.docs-check', h('h4', 'Docs check', h('span.muted.small', ` · ${r.files} changed file(s) vs ${r.base}`)),
    need.length ? h('div', h('div.warn', `${plural(need.length, 'symbol')} need documentation changes`), h('ul.rel-list', need.map(item))) : h('div.small', 'Docs are in step with the code.'),
    done.length ? h('div.muted.small', `${plural(done.length, 'symbol')} documented with the code.`) : null,
    none.length ? h('div.muted.small', `No docs change needed for ${plural(none.length, 'symbol')} (no logical change, small refactor): ${none.slice(0, 6).map((i) => i.symbol).join(', ')}${none.length > 6 ? '…' : ''}`) : null,
    need.length ? h('div.ai-actions', h('button.tiny.primary', { onclick: () => updateDocs(need) }, 'Update docs')) : null);
  log().appendChild(card);
  scroll();
  if (need.length && autofix && !busy) updateDocs(need);
}

/** Ask the agent to update the docs of changed symbols. */
function updateDocs(items: DocsCheckItemIpc[]): void {
  if (!aiReady()) { toast('Set up an AI provider in Settings ▸ AI assistant'); actions.openSettings('ai'); return; }
  const list = items.slice(0, 60).map((i) => `- ${i.file}:${i.line} ${i.kind} ${i.symbol} — ${i.reason}`).join('\n');
  setMode('auto');
  addMsg('user', `Update docs for ${plural(items.length, 'symbol')}`);
  void ask(`Update the documentation of these changed symbols so it matches the code (read each first). ${DOC_RULES} Run atlas_doc_check when done.\n\n${list}`, 'auto', { quiet: true });
}

/** Missing-docs findings by level, in the order they are worked through. */
function docGaps(): { phase: 'folders' | 'files' | 'symbols'; findings: Finding[] }[] {
  const model = state.model;
  const list = ((state.base && state.base.findings) || []).filter((f) => f.category === 'docs' && f.node && model && model.get(f.node));
  const kind = (f: Finding) => model!.get(f.node!)!.kind;
  const folders = list.filter((f) => ['dir', 'package', 'repository'].includes(kind(f)));
  const files = list.filter((f) => kind(f) === 'file');
  const symbols = list.filter((f) => !['dir', 'package', 'repository', 'file'].includes(kind(f)));
  return [{ phase: 'folders' as const, findings: folders }, { phase: 'files' as const, findings: files }, { phase: 'symbols' as const, findings: symbols }].filter((g) => g.findings.length);
}

/** A promise that resolves when the assistant next settles. */
const waitSettled = (): Promise<void> => new Promise((res) => { settleWaiter = res; });

/** Command: write every missing doc — folders first, then files, then symbols — in Agent mode, batch by batch, in its own chat that keeps working while another chat is shown. */
export async function documentEverything(): Promise<void> {
  if (everythingRunning) { toast('Already running — use Stop in the AI tab'); return; }
  if (!state.root) { toast('Open a repository first', 'error'); return; }
  if (!aiReady()) { toast('Set up an AI provider in Settings ▸ AI assistant to write docs'); void actions.openSettings('ai'); return; }
  let gaps = docGaps();
  const total = gaps.reduce((n, g) => n + g.findings.length, 0);
  if (!total) { toast('Everything is documented'); return; }
  if (!window.confirm(`Ask the assistant to write ${total} missing docs (folders, then files, then symbols)? Files are edited; every change can be reviewed and reverted.`)) return;
  await startTask(`Document everything (${plural(total, 'missing doc')})`, 'auto');
  pendingLabel = '';
  if (!(await ensureSession('auto'))) return;
  const chat = chatId;
  if (chat && state.root) void window.atlas.aiChatRename(state.root, chat, `Document everything (${plural(total, 'missing doc')})`).then(refreshChats, () => undefined);
  everythingRunning = true; stopEverything = false;
  const status = h('div.sec.docs-all', h('h4', 'Documenting everything'));
  const lines = new Map<string, HTMLElement>();
  for (const p of ['folders', 'files', 'symbols']) { const li = h('div.small', `${p}: waiting`); lines.set(p, li); status.appendChild(li); }
  status.appendChild(h('div.ai-actions', h('button.tiny', { onclick: () => { stopEverything = true; void window.atlas.aiAbort(chat || undefined); } }, 'Stop')));
  log().appendChild(status);
  try {
    for (const phase of ['folders', 'files', 'symbols'] as const) {
      let stalled = 0;
      for (let round = 0; round < 40 && !stopEverything; round++) {
        const g = docGaps().find((x) => x.phase === phase);
        if (!g) break;
        const before = g.findings.length;
        const batch = g.findings.slice(0, phase === 'symbols' ? 15 : 8);
        lines.get(phase)!.textContent = `${phase}: ${before} left…`;
        const list = batch.map((f) => `- ${f.file}:${f.line} ${f.message}${f.node ? ` [${f.node}]` : ''}`).join('\n');
        const done = chat ? new Promise<void>((res) => chatWaiters.set(chat, res)) : waitSettled();
        pendingLabel = `Document ${phase}: ${batch.length} of ${before}`;
        await ask(`Write the missing documentation for these ${phase} (${phase === 'folders' ? "a README.md per folder, from the folder's real contents" : phase === 'files' ? 'a file header comment: purpose, main exports, dependencies' : 'docstrings in the language convention'}). Read each with atlas_read first. ${DOC_RULES} Then run atlas_findings category=docs and atlas_doc_check.\n\n${list}`, 'auto', { quiet: true, chat });
        await done;
        await actions.reindex();
        const after = (docGaps().find((x) => x.phase === phase) || { findings: [] }).findings.length;
        stalled = after >= before ? stalled + 1 : 0;
        if (stalled >= 2) { lines.get(phase)!.textContent = `${phase}: no progress, ${after} left`; break; }
      }
      const left = (docGaps().find((x) => x.phase === phase) || { findings: [] }).findings.length;
      if (!lines.get(phase)!.textContent!.includes('no progress')) lines.get(phase)!.textContent = `${phase}: ${left ? left + ' left' : 'done ✓'}`;
      if (stopEverything) break;
    }
    gaps = docGaps();
    noteIn(chat, stopEverything ? 'Stopped.' : gaps.length ? `Finished with ${gaps.reduce((n, g) => n + g.findings.length, 0)} docs findings left.` : 'Everything is documented.');
  } finally { everythingRunning = false; }
}

// ------------------------------------------------------------ fix findings

/** A note in a chat's log when it is shown (a chat in the background keeps its history on disk). */
function noteIn(chat: string | null, text: string): void { if (!chat || chat === chatId) addMsg('note', text); else { unseen.add(chat); toast(text); void refreshChats(); } }

/** Findings as prompt items. */
const fixItems = (items: Finding[]) => items.map((f) => ({ rule: f.rule, severity: f.severity, message: f.message, note: f.note, file: f.file, line: f.line, node: f.node, fix: f.fix }));

/** The prompt for a mix of code findings and missing-docs findings. */
function mixedPrompt(items: Finding[]): string {
  const code = items.filter((f) => f.category !== 'docs');
  const docs = items.filter((f) => f.category === 'docs');
  const parts: string[] = [];
  if (code.length) parts.push(fixFindingsPrompt(fixItems(code.slice(0, 40)), code.length));
  if (docs.length) {
    const list = docs.slice(0, 60).map((f) => `- ${f.file}:${f.line} ${f.message}${f.node ? ` [${f.node}]` : ''}`).join('\n');
    parts.push(`${code.length ? 'Also write' : 'Write'} the missing documentation for these${docs.length > 60 ? ` (first 60 of ${docs.length})` : ''}. Read each with atlas_read first. ${DOC_RULES} Then run atlas_doc_check.\n\n${list}`);
  }
  return parts.join('\n\n');
}

/** Fix findings with the AI engine in a new task chat: Agent edits (diff, revert) or a proposal first, as set in Settings. Docs findings are skipped (use Add documentation). */
export function fixFindings(findings: Finding[], label: string): void {
  const items = findings.filter((f) => f.category !== 'docs');
  if (!items.length) { toast('No findings to fix here (missing docs use "Add documentation")'); return; }
  void fixTogether(items, label);
}

/** Fix a selection in one prompt grouped by rule (code findings and missing docs together), in a new task chat that shows the grouped findings. */
export async function fixTogether(items: Finding[], label: string): Promise<void> {
  if (!needAi()) return;
  if (!items.length) return;
  const m: AiMode = state.settings.docsAddMode === 'plan' ? 'plan' : 'auto';
  await startTask(`Fix ${plural(items.length, 'finding')}${label ? ' (' + label + ')' : ''} together`, m, findingsCard(items));
  void ask(mixedPrompt(items), m, { quiet: true });
}

/** Is this finding (from before a fix) still in the index? Lines move, so match by rule, file and node or text. */
function stillThere(f: Finding): boolean {
  return ((state.base && state.base.findings) || []).some((g) => g.rule === f.rule && g.file === f.file
    && ((f.node && g.node === f.node && (!f.text || g.text === f.text)) || (!!f.text && g.text === f.text) || (!f.node && !f.text && g.line === f.line)));
}

/** The running fix queue, if any. */
let queue: { items: Finding[]; i: number; stop: boolean; skip: boolean; chat: string | null; results: ('fixed' | 'not fixed' | 'skipped' | 'error')[] } | null = null;

/** Render the fix-queue strip above the composer (with Show when its chat is not the one shown). */
function renderQueue(): void {
  const box = document.getElementById('aiQueue');
  if (!box) return;
  box.textContent = '';
  box.hidden = !queue;
  if (!queue) return;
  const q = queue;
  const cur = q.items[q.i];
  const done = q.results.filter((r) => r === 'fixed').length;
  box.append(
    h('div.queue-head', h('b', `Fixing one by one: ${Math.min(q.i + 1, q.items.length)} / ${q.items.length}`), h('span.muted.small', ` · ${done} fixed`),
      h('span.spacer'),
      q.chat && q.chat !== chatId ? h('button.tiny#queueShow', { title: 'Show the chat this queue runs in', onclick: () => { void openChat(q.chat); } }, 'Show') : null,
      h('button.tiny#queueSkip', { title: 'Stop this finding and go on with the next', disabled: q.stop, onclick: () => { q.skip = true; void window.atlas.aiAbort(q.chat || undefined); } }, 'Skip'),
      h('button.tiny#queueStop', { title: 'Stop the queue', disabled: q.stop, onclick: () => stopQueue() }, 'Stop')),
    ...(cur ? [h('div.small.queue-cur', `${cur.file}:${cur.line} · ${cur.message}`)] : []),
    h('ol.queue-list', ...q.items.map((f, i) => h('li', { class: i === q.i ? 'cur' : q.results[i] ? 'r-' + q.results[i].replace(' ', '-') : '' },
      `${q.results[i] ? ({ fixed: '✓', 'not fixed': '✗', skipped: '↷', error: '!' } as Record<string, string>)[q.results[i]] + ' ' : ''}${f.rule} — ${f.file.split('/').pop()}:${f.line}`))));
}

/** Stop the fix queue (the current turn is aborted). */
export function stopQueue(): void {
  if (!queue) return;
  queue.stop = true;
  void window.atlas.aiAbort(queue.chat || undefined);
  renderQueue();
}
/** Is a fix queue running? */
export const queueRunning = () => !!queue;

/** Fix findings one at a time in their own task chat: one turn per finding, a re-index after each, then the next; it keeps going while another chat is shown. */
export async function fixQueue(items: Finding[]): Promise<void> {
  if (queue) { toast('A fix queue is already running — Stop it in the AI tab'); return; }
  if (!needAi() || !items.length) return;
  if (!window.confirm(`Fix ${plural(items.length, 'finding')} one by one in one chat? Each fix edits files and can be reviewed and reverted on its own.`)) return;
  await startTask(`Fix ${plural(items.length, 'finding')} one by one`, 'auto', findingsCard(items));
  pendingLabel = '';
  if (!(await ensureSession('auto'))) return;
  if (chatId && state.root) void window.atlas.aiChatRename(state.root, chatId, `Fix ${plural(items.length, 'finding')} one by one`).then(refreshChats, () => undefined);
  queue = { items: items.slice(), i: 0, stop: false, skip: false, chat: chatId, results: [] };
  const q = queue;
  renderQueue();
  try {
    for (; q.i < q.items.length && !q.stop; q.i++) {
      const f = q.items[q.i];
      q.skip = false;
      renderQueue();
      if (!stillThere(f)) { q.results[q.i] = 'fixed'; continue; } // fixed by an earlier step
      const settled = q.chat ? new Promise<void>((res) => chatWaiters.set(q.chat!, res)) : waitSettled();
      pendingLabel = `Fix ${f.rule} at ${f.file}:${f.line}`;
      try { await ask(mixedPrompt([f]) + '\n\nFix only this finding; then stop.', 'auto', { quiet: true, chat: q.chat }); } catch (e) { q.results[q.i] = 'error'; toast((e as Error).message, 'error'); break; }
      await settled;
      if (q.skip) { q.results[q.i] = 'skipped'; continue; }
      if (q.stop) { q.results[q.i] = 'skipped'; break; }
      try { await actions.reindex(); } catch { /* keep going */ }
      q.results[q.i] = stillThere(f) ? 'not fixed' : 'fixed';
    }
    const fixed = q.results.filter((r) => r === 'fixed').length;
    noteIn(q.chat, `${q.stop ? 'Stopped. ' : ''}Fixed ${fixed} of ${q.items.length}${q.results.includes('not fixed') ? `; not fixed: ${q.results.filter((r) => r === 'not fixed').length}` : ''}.`);
  } finally {
    queue = null;
    setTimeout(renderQueue, 0);
  }
}

// ------------------------------------------------------------ standards (rules + design.yml) after AI edits

/** Per chat: the index before its last edits and the re-index after them (the design.yml part of the check compares the two). */
const beforeEdits = new Map<string, { before: CodeAtlasIndex; done: Promise<void>; files: Set<string> }>();
/** Automatic standards-fix rounds per chat; reset when the user writes in it. */
const stdRounds = new Map<string, number>();
/** At most this many automatic fix rounds in a row, then the user decides. */
const MAX_STD_ROUNDS = 2;

/** After a chat's edits: re-index, remembering the index before them for the design check. In change-first mode the edits become a proposal once re-indexed. */
function noteEdits(chat: string | null, changes: AiFileChange[]): void {
  if (!changes.length) return;
  const before = state.base;
  const done = actions.reindex().catch(() => undefined);
  if (chat && before) beforeEdits.set(chat, { before, done, files: new Set(changes.map((c) => c.file)) });
  // change first: once re-indexed, the edits show as a proposal on the graph (review, accept, reject)
  if (state.settings && state.settings.proposalFlow === 'change-first' && (!chat || chat === chatId)) void done.then(() => showChangesAsProposal(changes, true));
}

/** Show code changes that are already made as a proposal on the graph (change first): one change per symbol, reviewed in the Inspector. Marks Plan as passed in the chat's loop. */
export function showChangesAsProposal(changes: AiFileChange[], quiet = false): void {
  const model = state.model;
  if (!model || !changes.length) { if (!quiet) toast('No changes to show'); return; }
  const p = proposalFromChanges(changes, [...model.nodes.values()], model.edges, { title: 'Changes by the assistant', source: 'assistant' });
  if (!p.changes.length) { if (!quiet) toast('The changes touch no symbols the graph knows'); return; }
  const loaded = actions.addProposal(p, 'changes');
  // automatic while the Flow view is shown: stay there (its Plan stage shows the proposal); otherwise step to the first change
  if (loaded) { if (!(quiet && document.body.classList.contains('flow-on'))) actions.reviewTo(loaded, orderedChanges(loaded)[0]); flowstate.pass(chatId, 'plan'); emitFlow(); }
}

/**
 * The standards check of a chat's edits arrived (rule findings from main). Add the design.yml
 * findings (the index before vs after the edits), then: nothing new → a "passed" line; new
 * findings → fix them in that chat automatically (Settings ▸ Standards ▸ "Check and fix", up to
 * MAX_STD_ROUNDS rounds) or show them with Fix / Ignore. A chat that is not shown keeps going on
 * its own (automatic) or is marked with news (ask).
 */
async function onStandards(chat: string | null, r: StandardsIpc, autofix: boolean): Promise<void> {
  const b = chat ? beforeEdits.get(chat) : undefined;
  let design: Finding[] = [];
  if (b && chat) {
    beforeEdits.delete(chat);
    await b.done;
    try { if (state.base) design = designDelta(b.before, state.base, configOf(state.base.design), b.files); } catch { /* the rules part still counts */ }
  }
  const all: Finding[] = [...r.findings, ...design];
  const rounds = chat ? stdRounds.get(chat) || 0 : 0;
  const auto = autofix && all.length > 0 && rounds < MAX_STD_ROUNDS;
  const shown = !chat || chat === chatId;
  if (shown) {
    log().appendChild(standardsCard(all, r, { auto: auto ? rounds + 1 : 0, exhausted: autofix && all.length > 0 && !auto, fix: () => { void fixStandards(chat, all); } }));
    scroll();
  } else if (all.length && !auto) {
    if (chat) unseen.add(chat);
    toast(`A chat's changes add ${plural(all.length, 'finding')} against your standards — open it to fix or ignore`, 'info', 8000);
    void refreshChats();
  }
  if (auto) {
    if (chat) stdRounds.set(chat, rounds + 1);
    pendingLabel = `Fix ${plural(all.length, 'finding')} against the standards (automatic, round ${rounds + 1})`;
    try { await ask(standardsFixPrompt(fixItems(all.slice(0, 40)), all.length), 'auto', { quiet: true, chat }); } catch (e) { toast((e as Error).message, 'error'); }
  }
}

/** "Fix as per standards": ask the chat that made the edits to fix what they added. */
async function fixStandards(chat: string | null, items: Finding[]): Promise<void> {
  if (!needAi()) return;
  if (chat && chat !== chatId) await openChat(chat);
  setMode('auto');
  addMsg('user', `Fix ${plural(items.length, 'finding')} against the standards`);
  pendingLabel = `Fix ${plural(items.length, 'finding')} against the standards`;
  await ask(standardsFixPrompt(fixItems(items.slice(0, 40)), items.length), 'auto', { quiet: true });
}

/** The standards card in a chat: passed, or the new findings grouped by rule with Fix / Ignore (or the automatic round). Ignore moves the chat's loop on to Commit. */
function standardsCard(all: Finding[], r: StandardsIpc, o: { auto: number; exhausted: boolean; fix: () => void; label?: string }): HTMLElement {
  const scope = `${plural(r.files, 'changed file')} · ${plural(r.rules, 'rule')}${o.label ? '' : ' · design.yml'}`;
  if (!all.length) return h('div.ai-std.ok', icon('shield'), h('span', h('b', 'Meets your standards'), h('span.muted', ` — ${scope}`)));
  const card = h('div.ai-std.bad',
    h('div.ai-std-head', icon('sev-warning'), h('b', o.label || `These changes add ${plural(all.length, 'finding')} against your standards`), h('span.muted.small', ` · ${scope}`)),
    findingsCard(all));
  if (r.errors.length) card.appendChild(h('div.small.err', r.errors[0]));
  if (o.auto) card.appendChild(h('div.small.muted.ai-std-note', icon('sparkle'), ` Fixing them automatically (round ${o.auto} of ${MAX_STD_ROUNDS}) — change this in Settings ▸ Standards.`));
  else {
    if (o.exhausted) card.appendChild(h('div.small.muted.ai-std-note', `Still there after ${MAX_STD_ROUNDS} automatic rounds — your call.`));
    const acts = h('div.ai-actions',
      h('button.tiny.primary#stdFix', { title: 'Ask the assistant to fix these so the code meets the rules and design.yml', onclick: () => { acts.remove(); o.fix(); } }, icon('wand'), 'Fix as per standards'),
      h('button.tiny#stdIgnore', { title: 'Keep the code as it is', onclick: () => { acts.replaceWith(h('div.small.muted', 'Ignored.')); const st = flowstate.of(chatId); if (st && st.stage === 'verify') flowstate.set(chatId, 'commit', i18n.t('Findings ignored — ready to commit')); } }, 'Ignore'));
    card.appendChild(acts);
  }
  return card;
}

/** Command: check uncommitted changes (vs git HEAD) against the rules; the result shows in the AI tab, Fix starts a task chat. */
export async function checkStandardsNow(): Promise<void> {
  if (!state.root) { toast('Open a repository first', 'error'); return; }
  let r: StandardsIpc;
  try { r = await window.atlas.standardsCheck(state.root, 'head'); } catch (e) { toast((e as Error).message, 'error'); return; }
  if (!r.files) { toast('No uncommitted changes to check'); return; }
  open();
  log().querySelector('.ai-welcome')?.remove();
  log().appendChild(standardsCard(r.findings, r, { auto: 0, exhausted: false, label: r.findings.length ? `Uncommitted changes add ${plural(r.findings.length, 'finding')} against your rules` : undefined,
    fix: () => { void startTask(`Fix ${plural(r.findings.length, 'finding')} against the standards`, 'auto', findingsCard(r.findings)).then(() => ask(standardsFixPrompt(fixItems(r.findings.slice(0, 40)), r.findings.length), 'auto', { quiet: true })); } }));
  scroll();
}

/** "Revise with AI" from a failed proposal verification: a new Propose chat that writes a revised proposal meeting the standards. */
async function reviseProposal(p: LoadedProposal, findings: Finding[]): Promise<void> {
  if (!needAi()) return;
  await startTask(`Revise "${p.title}" to meet the standards`, 'plan', findingsCard(findings));
  await ask(reviseProposalPrompt({ id: p.id, title: p.title, plan: p.plan, changes: p.changes }, fixItems(findings.slice(0, 40))), 'plan', { quiet: true });
}

/** Start a change from the Flow view: a new task chat (Propose for plan first, Agent for change first) that asks clarifying questions first. Plan, then implement starts in Propose like plan first. The chat's loop shows Ask. */
export async function startFromFlow(request: string): Promise<void> {
  if (!needAi() || !request.trim()) return;
  const m: AiMode = state.settings && state.settings.proposalFlow === 'change-first' ? 'auto' : 'plan';
  await startTask(request.slice(0, 80), m);
  await ask(clarifyFirstPrompt(request, m), m, { quiet: false });
  flowstate.set(chatId, 'ask', i18n.t('The assistant may ask questions first'));
}
/** Answer the assistant's questions in the shown chat (from the Flow view). The chat's loop moves on from Ask. */
export async function answerFromFlow(text: string): Promise<void> { if (text.trim()) await ask(text, mode); }
/** Update the wiki pages and behaviour docs that describe changed files, in a new task chat (from the Flow view). The chat's loop shows Document. */
export async function updateDocsFor(files: string[], pages: { page: string; title: string }[], behaviour: { doc: string; files: string[] }[]): Promise<void> {
  if (!needAi()) return;
  behaviourChanged();
  await startTask('Update the docs that describe the changes', 'auto');
  await ask(wikiSyncPrompt(files, pages, behaviour), 'auto', { quiet: true });
  flowstate.set(chatId, 'document', i18n.t('Updating the docs that describe the changes'));
}
/** Ask the assistant to implement a proposal (Agent mode), from the Flow view: in the chat that wrote it (opened first when another chat is shown), otherwise in a new task chat. */
export async function implementProposal(p: LoadedProposal): Promise<void> {
  const owner = proposalChat.get(p.id);
  if (!owner) return applyProposal(p);
  if (owner !== chatId) await openChat(owner);
  return implementHere(p);
}
/** The shown chat: its id, the latest assistant message and the questions in it (lines starting with "Q:"). */
export function chatState(): { chat: string | null; busy: boolean; last: string; questions: string[] } {
  const msgs = [...document.querySelectorAll<HTMLElement>('#aiLog .ai-msg.assistant')];
  const last = msgs.length ? (msgs[msgs.length - 1].textContent || '').trim() : '';
  return { chat: chatId, busy: !!chatId && busyChats.has(chatId), last, questions: last.split('\n').map((l) => l.trim()).filter((l) => /^Q\s*\d*[:.)]/i.test(l)).map((l) => l.replace(/^Q\s*\d*[:.)]\s*/i, '')) };
}

/** Tell the Flow view that the AI state changed (stage, changes, checks). With a stage, moves the shown chat's loop there (with a note). */
export function emitFlow(stage?: string, note = ''): void { if (stage) flowstate.set(chatId, stage as StageId, note); else window.dispatchEvent(new CustomEvent('atlas:flow', { detail: { chat: chatId || '' } })); }

// ------------------------------------------------------------ docs wiki (OpenWiki tools; no OpenWiki model)

let behaviourCache: { root: string; at: number; yes: boolean } | null = null;
/** Does the open repository have behaviour docs (openwiki/behaviour)? Cached for a minute. */
async function hasBehaviourDocs(): Promise<boolean> {
  const root = state.root;
  if (!root || String(root).startsWith('workspace:')) return false;
  if (behaviourCache && behaviourCache.root === root && Date.now() - behaviourCache.at < 60_000) return behaviourCache.yes;
  let yes = false;
  try { yes = (await window.atlas.behaviourStatus(root)).exists; } catch { yes = false; }
  behaviourCache = { root, at: Date.now(), yes };
  return yes;
}
/** Forget the cached behaviour-docs state (after they are written). */
export function behaviourChanged(): void { behaviourCache = null; }

/** Write the behaviour docs (all, or only the parts not ok) in a new Agent task chat. */
export async function writeBehaviourDocs(gaps: { label: string; detail: string }[] = []): Promise<void> {
  if (!needAi() || !state.root) return;
  let wiki = false;
  try { wiki = (await window.atlas.wikiStatus(state.root)).exists; } catch { wiki = false; }
  behaviourChanged();
  await startTask(gaps.length ? 'Fill the gaps in the behaviour docs' : 'Write the behaviour docs', 'auto');
  await ask(behaviourDocsPrompt(gaps, wiki), 'auto', { quiet: true });
}

const wikiSynced = new Map<string, string>();
/** After an Agent run: the wiki pages and behaviour docs that cite the changed files — tell (Update them / Ignore) or update them in the same chat (once per set of changes). */
async function onWikiSync(chat: string | null, e: { pages: { page: string; title: string }[]; behaviour: { doc: string; files: string[] }[]; files: string[]; autofix: boolean }): Promise<void> {
  const sig = [...e.files].sort().join('|');
  if (chat && wikiSynced.get(chat) === sig) return;
  if (chat) wikiSynced.set(chat, sig);
  /** Ask the chat to update the docs. */
  const update = () => { pendingLabel = `Update ${plural(e.pages.length + e.behaviour.length, 'doc')} that describe the changes`; behaviourChanged(); return ask(wikiSyncPrompt(e.files, e.pages, e.behaviour), 'auto', { quiet: true, chat }); };
  const shown = !chat || chat === chatId;
  if (e.autofix) { try { await update(); } catch (err) { toast((err as Error).message, 'error'); } if (!shown) return; }
  if (!shown) { if (chat) unseen.add(chat); toast('A chat changed code that docs describe — open it to update them', 'info', 8000); void refreshChats(); return; }
  const docs = [...e.behaviour.map((b) => b.doc), ...e.pages.map((p) => p.page)];
  const card = h('div.ai-std.bad.ai-wiki-sync',
    h('div.ai-std-head', icon('book'), h('b', `${plural(docs.length, 'doc')} describe the code you changed`), h('span.muted.small', ' · behaviour docs and wiki pages')),
    h('ul.plain-list.small', ...docs.slice(0, 8).map((d) => h('li', h('button.link.mono', { onclick: () => { void openFile(d); } }, d)))));
  if (e.autofix) card.appendChild(h('div.small.muted.ai-std-note', icon('sparkle'), ' Updating them now — change this in Settings ▸ Documentation.'));
  else {
    const acts = h('div.ai-actions',
      h('button.tiny.primary#wikiSyncUpdate', { title: 'Ask the assistant to update these docs so they say what the code now does', onclick: () => { acts.remove(); void update(); } }, icon('sparkle'), 'Update them'),
      h('button.tiny', { onclick: () => { acts.replaceWith(h('div.small.muted', 'Ignored.')); } }, 'Ignore'));
    card.appendChild(acts);
  }
  log().appendChild(card);
  scroll();
}

/** Generate or update the repository wiki with the selected engine through OpenWiki's page-job lifecycle, in a new task chat. With the behaviour brief setting, adds openwiki/INSTRUCTIONS.md first (without asking) when the repository has none. */
export async function generateWiki(kind: 'init' | 'update'): Promise<void> {
  if (!needAi() || !state.root) return;
  // The IDE default brief: the Code Atlas behaviour docs (added on Generate, never over an existing brief).
  if (state.settings && state.settings.wikiBrief !== 'plain') {
    try {
      const b = await window.atlas.wikiBrief(state.root);
      if (!b.exists) await window.atlas.wikiBriefWrite(state.root, 'create'); // no question: the brief is always kept in openwiki/INSTRUCTIONS.md
    } catch (e) { toast((e as Error).message, 'error'); return; }
  }
  behaviourChanged();
  await startTask(kind === 'init' ? 'Generate the docs wiki' : 'Update the docs wiki', 'auto');
  await ask(wikiGeneratePrompt(kind), 'auto', { quiet: true });
}
/** Answer a question from the wiki (search, read sections, verify against source) in a new task chat. */
export async function askWiki(question?: string): Promise<void> {
  if (!needAi()) return;
  const q = question || await askText('Ask the wiki', { label: 'Answered from this repository\'s wiki, checked against the code.', placeholder: 'e.g. How does checkout compute tax?', ok: 'Ask' });
  if (!q) return;
  await startTask(`Ask the wiki: ${q}`, 'plan');
  void ask(wikiAskPrompt(q), 'plan', { quiet: true });
}

// ------------------------------------------------------------ design review

const scopeText = (id: string | null) => { const n = id && state.model ? state.model.get(id) : null; return n ? `${n.kind} ${n.id}` : 'the whole repository'; };
/** Is an AI provider set? Otherwise point the user to Settings. */
const needAi = (): boolean => {
  if (aiReady()) return true;
  toast('Set up an AI provider in Settings ▸ AI assistant');
  void actions.openSettings('ai');
  return false;
};

/** Explain the architecture of a node (or the repository) in plain English, from the design analysis, in a new task chat. */
export function explainDesign(id: string | null): void {
  if (!needAi()) return;
  void startTask(`Explain the design of ${scopeText(id)}`, 'plan').then(() => ask(`Explain the design of ${scopeText(id)} for a senior engineer joining the team. Start with atlas_design${id ? ` (scope "${id}")` : ''}, then atlas_read the key types and entry points. Cover: responsibilities of each part and how they collaborate, dependency direction and layering, the design patterns in use (with their participants), coupling numbers that matter, and the top 3 risks (cycles, hotspots, smells) with file references. Answer in prose with short sections; do not call atlas_propose and do not change files.`, 'plan', { quiet: true }));
}

/** Ask for refactorings that fix the worst design problems, as a reviewable proposal, in a new task chat. */
export function suggestRefactoring(id: string | null): void {
  if (!needAi()) return;
  void startTask(`Suggest refactorings for ${scopeText(id)}`, 'plan').then(() => ask(`Propose refactorings for ${scopeText(id)} that improve its design. Use atlas_design${id ? ` (scope "${id}")` : ''} and atlas_findings category=design to find the worst problems (dependency cycles first, then layer violations, then large classes/files, long functions and high coupling). For each change name the principle or pattern it applies (e.g. Dependency Inversion to break a cycle, Extract Class for a large class, Strategy to replace a type switch) and keep behaviour unchanged. Verify with atlas_read and atlas_impact, then submit ONE proposal with atlas_propose, numbering changes with seq in review order (foundations first, then callers, then tests).`, 'plan', { quiet: true }));
}

/** Draft an architecture decision record for a node (or the repository) in a new task chat. */
export function draftAdr(id: string | null): void {
  if (!needAi()) return;
  void startTask(`Draft an ADR for ${scopeText(id)}`, 'plan').then(() => ask(`Draft an Architecture Decision Record (Markdown: Title, Status: proposed, Context, Decision, Consequences, Alternatives considered) documenting the current design of ${scopeText(id)}, based on atlas_design${id ? ` (scope "${id}")` : ''}, atlas_read of its main types and the existing docs. Make the decision the one the code actually embodies, list measured consequences (coupling, cycles, hotspots) and one recommended follow-up. Reply with the ADR text only; do not change files.`, 'plan', { quiet: true }));
}

/** Command: check uncommitted changes against git HEAD. Also lists the wiki pages and behaviour docs that cite the changed files. */
export async function checkUncommitted(): Promise<void> {
  if (!state.root) { toast('Open a repository first', 'error'); return; }
  try {
    const r = await window.atlas.docsCheck(state.root, 'head');
    open();
    if (!r.items.length) { toast('No code changes to check'); return; }
    showDocsCheck(r, false);
    // the wiki pages and behaviour docs that describe the changed files
    const files = [...new Set(r.items.map((i) => i.file))].filter((f) => !f.startsWith(WIKI_ROOT));
    const d = await window.atlas.docsForChanges(state.root, files);
    if (d.pages.length || d.behaviour.length) void onWikiSync(null, { ...d, files, autofix: false });
  } catch (e) { toast((e as Error).message, 'error'); }
}

/** Workspaces: ask the agent to propose cross-repo links the rule linker could not make. */
async function suggestLinks(): Promise<void> {
  const base = state.base;
  if (!base || !state.workspace) { toast('Open a workspace first (Wiki ▾ → a workspace)', 'error'); return; }
  const sites = (base.sites || []).slice(0, 300).map((s) => `${s.role} ${s.method || ''} ${s.path || s.topic || ''} @ ${s.file}:${s.line}${s.handler ? ' → ' + s.handler : ''}`.replace(/\s+/g, ' '));
  const ambiguous = base.nodes.filter((n) => n.ambiguousLinks && n.ambiguousLinks.length).slice(0, 60)
    .map((n) => `${n.id}: ${n.ambiguousLinks!.map((a) => `${a.relation} ${a.detail} → ${a.candidates.slice(0, 4).join(' | ')}`).join('; ')}`);
  const unresolved = base.nodes.filter((n) => n.unresolvedImports && n.unresolvedImports.length).slice(0, 60).map((n) => `${n.id}: ${n.unresolvedImports!.slice(0, 6).join(', ')}`);
  const existing = base.edges.filter((e) => e.crossProject).slice(0, 80).map((e) => `${e.from} -${e.relation}-> ${e.to}`);
  open();
  setMode('plan');
  addMsg('user', `Suggest cross-repo links for workspace ${state.workspace}`);
  await ask(`Find cross-repository links in this workspace that the rule-based linker missed: HTTP clients → route handlers (method + normalized path, base URLs from config/env), message producers → consumers (topic names, constants), package/library dependencies. Verify each with atlas_read / read / atlas_grep and submit them with atlas_propose_links (node ids from this workspace graph, evidence "repo/file:line" on both sides). Do not repeat existing links.\n\nLink sites:\n${sites.join('\n')}\n\nAmbiguous matches (not drawn):\n${ambiguous.join('\n') || '(none)'}\n\nUnresolved imports:\n${unresolved.join('\n') || '(none)'}\n\nExisting cross-repo links:\n${existing.join('\n') || '(none)'}`, 'plan', { quiet: true });
}

/** Render the suggested cross-repo links for review. */
function renderLinks(): void {
  const box = $('#aiReview');
  box.textContent = '';
  if (!pendingLinks.length) return;
  const checks: HTMLInputElement[] = [];
  const ul = h('ul.ai-links');
  for (const l of pendingLinks) {
    const cb = h('input', { type: 'checkbox' }) as HTMLInputElement;
    cb.checked = true;
    checks.push(cb);
    ul.appendChild(h('li', h('label', cb, ' ', h('b', l.relation), ` ${l.from} → ${l.to}`), l.rationale ? h('div.muted.small', l.rationale) : null,
      l.evidence.length ? h('div.small.mono', l.evidence.join('  ')) : null));
  }
  box.appendChild(h('div.sec', h('h4', `Suggested cross-repo links · ${pendingLinks.length}`), ul,
    h('div.ai-actions',
      h('button.tiny.primary', { onclick: async () => {
        const ws = state.workspace;
        if (!ws) return;
        const keep = pendingLinks.filter((_l, i) => checks[i].checked);
        const n = await window.atlas.aiLinksSave(ws, keep);
        toast(`${plural(keep.length, 'link')} accepted (${n} AI links in ${ws})`);
        pendingLinks = [];
        box.textContent = '';
        await reopenWorkspace(ws);
      } }, 'Save checked links'),
      h('button.tiny', { onclick: () => { pendingLinks = []; box.textContent = ''; } }, 'Discard'))));
}

/** Reopens a workspace (set at startup). */
let reopenWorkspace: (name: string) => Promise<void> = async () => undefined;
/** The repository whose chats are listed. */
let shownRoot: string | null = null;

/** Render the files the agent changed with diffs. Offers Show as proposal. */
function renderChanges(changes: AiFileChange[]): void {
  const box = $('#aiReview');
  box.textContent = '';
  if (!changes.length) return;
  const sec = h('div.sec', h('h4', `Changed by the agent · ${plural(changes.length, 'file')}`,
    h('button.tiny#aiAsProposal', { title: 'Show these edits as a proposal on the graph: one change per symbol, reviewed in the Inspector', onclick: () => showChangesAsProposal(changes) }, icon('graph'), 'Show as proposal'),
    h('button.tiny', { title: 'Restore every file to its state before the agent edited it', onclick: () => { void revert(); } }, 'Revert all')));
  for (const c of changes) {
    sec.appendChild(h('details', { open: changes.length <= 3 ? true : null },
      h('summary', h('span.mono', c.file), c.created ? ' (new)' : c.deleted ? ' (deleted)' : '',
        h('button.tiny', { onclick: (e: Event) => { e.preventDefault(); void revert(c.file); } }, 'Revert'),
        state.model && state.model.get(c.file) ? h('button.tiny', { onclick: (e: Event) => { e.preventDefault(); actions.reveal(c.file); } }, 'Show') : null),
      h('pre.diff.code-diff', { html: diffHtml(c.diff) })));
  }
  box.appendChild(sec);
  light(changes.map((c) => c.file).filter((f) => state.model && state.model.get(f)));
}

/** Revert one file or all agent edits. */
async function revert(file?: string): Promise<void> {
  if (!window.confirm(file ? `Revert ${file} to its state before the agent changed it?` : 'Revert every file the agent changed?')) return;
  const done = await window.atlas.aiRevert(file, chatId || undefined);
  toast(`Reverted ${plural(done.length, 'file')}`);
  renderChanges(await window.atlas.aiChanges(chatId || undefined));
  await actions.reindex();
}

/** Set the AI mode (plan or auto) and its buttons. */
function setMode(m: AiMode): void {
  mode = m;
  $('#aiModePlan').classList.toggle('on', m === 'plan');
  $('#aiModeAuto').classList.toggle('on', m === 'auto');
}

/** Bring the AI tab forward. */
function open(): void { selectTab('ai'); }

/** Refresh the AI tab after the index changed. */
export function onIndexChanged(): void {
  ($('#aiLinks') as HTMLButtonElement).hidden = !state.workspace;
  // Another repository: show its chats; this one starts as a new chat.
  if (state.root !== shownRoot) { shownRoot = state.root || null; if (chatId) void openChat(null); void refreshChats(); }
}

// ------------------------------------------------------------ chats: history, switching, models

const INTRO = 'Ask about the code or request a change. Propose returns a reviewable proposal with the code, which you apply; Agent edits files directly (revertible). Every chat is saved.';
let chatList: Awaited<ReturnType<typeof window.atlas.aiChats>> = [];

/** Refresh the chat picker, the history list and the recent chats of the welcome screen for the open repository. */
async function refreshChats(): Promise<void> {
  if (!state.root) { chatList = []; renderChatPicker(); return; }
  try { chatList = await window.atlas.aiChats(state.root); } catch { chatList = []; }
  renderChatPicker();
  if (!$('#aiHistory').hidden) renderHistoryList();
  const w = log().querySelector('.ai-welcome');
  if (w) w.replaceWith(welcome());
}

/** The chat picker in the header ("New chat" or this chat's title, every saved chat with its date, state and loop stage; ◆ marks a chat waiting for you) and the history button's dot for other chats still working or waiting. Also redraws the chat list and the needs-you badge. */
function renderChatPicker(): void {
  const sel = document.getElementById('aiChatSelect') as HTMLSelectElement | null;
  if (!sel) return;
  sel.textContent = '';
  sel.appendChild(h('option', { value: '' }, 'New chat'));
  for (const c of chatList.slice(0, 40)) {
    const live = sessions.has(c.id) ? (busyChats.has(c.id) ? ' · working' : ' · open') : '';
    const st = flowstate.of(c.id);
    const where = st ? ` · ${i18n.t(STAGES.find((x) => x.id === st.stage)!.title)}${st.waiting ? ' — ' + i18n.t('Your turn') : ''}` : '';
    sel.appendChild(h('option', { value: c.id, 'data-desc': `${new Date(c.updated).toLocaleString()} · ${plural(c.messages, 'message')}${c.engine ? ' · ' + c.engine : ''}${live}${where}` }, `${st && st.waiting && c.id !== chatId ? '◆ ' : unseen.has(c.id) ? '● ' : ''}${c.title}`));
  }
  sel.value = chatId && chatList.some((c) => c.id === chatId) ? chatId : '';
  // Other chats still working in the background show as a dot on the history button.
  const hb = document.getElementById('aiHistoryBtn');
  const others = [...busyChats].filter((c) => c !== chatId).length;
  const waiting = flowstate.all().filter(([k, st]) => k && k !== chatId && st.waiting).length;
  renderChatList();
  if (hb) { hb.classList.toggle('has-running', others > 0 || waiting > 0); hb.title = others || waiting ? `All chats of this repository${others ? ` · ${plural(others, 'other chat')} working` : ''}${waiting ? ` · ${waiting} waiting for you` : ''}` : 'All chats of this repository'; }
}

/** Under an answer that calls findings false positives ("FALSE POSITIVE: file:line — why"), a button per finding to mark it (and one for all). */
function offerFalsePositives(el: HTMLElement, text: string): void {
  const found = falsepos.inAnswer(text);
  if (!found.length) return;
  const bar = h('div.ai-fp', h('div.ai-fp-head', icon('x'), `The assistant says ${found.length === 1 ? 'this finding is a false positive' : `these ${found.length} findings are false positives`}. Mark ${found.length === 1 ? 'it' : 'them'} to hide ${found.length === 1 ? 'it' : 'them'} and improve the rule:`));
  for (const x of found) {
    const btn = h('button.tiny.ai-fp-btn', { title: x.reason || 'Mark as false positive', onclick: async () => { if (await falsepos.mark(x.finding, x.reason)) { btn.textContent = `✓ ${x.finding.file.split('/').pop()}:${x.finding.line} marked`; (btn as HTMLButtonElement).disabled = true; } } },
      icon('x'), `Mark ${x.finding.file.split('/').pop()}:${x.finding.line} (${x.finding.rule.replace(/@.*$/, '')}) as false positive`);
    bar.appendChild(btn);
  }
  if (found.length > 1) bar.appendChild(h('button.tiny.primary', { onclick: async () => { for (const x of found) await falsepos.mark(x.finding, x.reason); bar.querySelectorAll('button').forEach((b) => ((b as HTMLButtonElement).disabled = true)); } }, `Mark all ${found.length}`));
  el.after(bar);
}

/** Describe test cases in a new chat: a short doc comment (or docstring) above each case saying what behaviour it checks; the test code itself is not changed. */
function documentTests(files: TestFileIpc[]): void {
  if (!needAi()) return;
  const list = files.slice(0, 30).map((f) => `- ${f.file}: ${f.cases.filter((c) => !c.suite && !c.doc).slice(0, 40).map((c) => `${c.name} (line ${c.line})`).join('; ')}`).join('\n');
  const n = files.reduce((s, f) => s + f.cases.filter((c) => !c.suite && !c.doc).length, 0);
  void (async () => {
    await startTask(`Describe ${plural(n, 'test case')}`, 'auto');
    void ask(`Describe these test cases: above each one, add a one- or two-sentence doc comment that says what behaviour it checks and why it matters (a /** … */ comment in JS / TS, a docstring in Python, a // comment in Go, the language's doc comment elsewhere). Read each test and the code it tests first (atlas_read). Do not change the test code, names or assertions. ${files.length > 30 ? `Start with these ${30} files, then the rest.` : ''}\n\n${list}`, 'auto', { quiet: true });
  })();
}

/** Chats where tests were offered already (once per chat), and code just changed by the agent with no tests yet. */
const testsOffered = new Set<string>();

/** After the agent changed code (not only tests or docs), offer once per chat to add tests for it — or, in a repository without tests, to set them up. */
function offerTests(changes: AiFileChange[]): void {
  const key = chatId || '';
  if (testsOffered.has(key)) return;
  const code = changes.filter((c) => !c.deleted && !isTestPath(c.file) && /\.(m|c)?[jt]sx?$|\.(py|go|java|kt|cs|rb|rs|php|swift|scala)$/.test(c.file)).map((c) => c.file);
  if (!code.length) return;
  testsOffered.add(key);
  const hasTests = !!state.base && state.base.nodes.some((n) => n.test && n.kind === 'file');
  const card = h('div.ai-offer',
    h('div.ai-offer-head', icon('check2'), hasTests ? `Add tests for the ${plural(code.length, 'file')} just changed?` : 'This repository has no tests yet. Set them up and test the code just changed?'),
    h('div.small.muted', hasTests ? 'The assistant tests the new behaviour the way your tests are written: business rules from the docs and the wiki first, each test described.' : 'The assistant picks the standard test runner for your stack, adds the minimal setup and writes the first tests.'),
    h('div.ai-offer-acts',
      h('button.tiny.primary', { onclick: () => { card.remove(); writeTests(code, plural(code.length, 'changed file'), { setup: !hasTests, changed: true }); } }, icon('sparkle'), hasTests ? 'Add tests' : 'Set up tests'),
      h('button.tiny', { onclick: () => card.remove() }, 'Not now')));
  log().appendChild(card);
  scroll();
}

/** Write tests with the assistant in a new chat (Agent mode, every edit reviewable and revertible): for files, or the whole project with none; `setup` when the repository has no tests. Also from a description (focus) or picked scenarios. */
export function writeTests(files: string[], label: string, opts: Parameters<typeof writeTestsPrompt>[1] = {}): void {
  if (!needAi()) return;
  void (async () => {
    await startTask(opts.setup ? 'Set up tests' + (label ? ` (${label})` : '') : opts.scenarios ? `Add ${plural(opts.scenarios.length, 'test scenario')}` : `Write tests${label ? ` for ${label}` : ''}`, 'auto');
    void ask(writeTestsPrompt(files, opts), 'auto', { quiet: true });
  })();
}

/** Run tests with the assistant deciding which (what the changes affect, a selection, or all); it reports failures with their likely cause and edits nothing. */
export function runTestsAi(scope: 'changes' | 'selection' | 'all', target?: string): void {
  if (!needAi()) return;
  void (async () => {
    await startTask(scope === 'changes' ? 'Run the tests my changes affect' : scope === 'selection' ? `Run the tests of ${target}` : 'Run all tests', 'auto');
    void ask(runTestsPrompt(scope, target), 'auto', { quiet: true });
  })();
}

/** Improve a rule from its false positives in a new chat: the assistant writes a project rule with the same id that no longer flags them (they become its good examples) and still flags its bad example. */
function improveRule(rule: RuleEntryIpc, fps: FalsePositiveIpc[]): void {
  if (!needAi()) return;
  void (async () => {
    await startTask(`Improve rule ${rule.id} from ${plural(fps.length, 'false positive')}`, 'auto');
    void ask(improveRulePrompt(rule, fps), 'auto', { quiet: true });
  })();
}

/** Show the saved entries of a chat in the log, including standards results (the welcome screen for an empty chat). Saved answers that name false positives get Mark buttons too. */
function renderEntries(entries: Awaited<ReturnType<typeof window.atlas.aiChatLoad>>): void {
  const l = log();
  l.textContent = '';
  if (!entries.length) { l.appendChild(welcome()); return; }
  for (const e of entries) {
    if (e.t === 'user' && e.text) l.appendChild(h('div.ai-msg.user', e.text));
    else if (e.t === 'assistant' && e.text) { const el = h('div.ai-msg.assistant'); el.innerHTML = md(e.text); l.appendChild(el); offerFalsePositives(el, e.text); }
    else if (e.t === 'error' && e.text) l.appendChild(h('div.ai-msg.error', e.text));
    else if (e.t === 'tool') l.appendChild(h('details.ai-tool' + (e.ok === false ? '.error' : '.done'), h('summary', h('span.tool-name', e.name || 'tool'), ' ', h('span.muted.small', (e.args || '').slice(0, 90))), e.text ? h('pre.tool-out', e.text) : null));
    else if (e.t === 'proposal') l.appendChild(h('div.ai-msg.note', `Proposal: ${e.text}`));
    else if (e.t === 'changes') l.appendChild(h('div.ai-msg.note', `Changed: ${e.text}`));
    else if (e.t === 'standards') l.appendChild(h('div.ai-msg.note', `Standards: ${e.text}`));
    else if (e.t === 'meta' && (e.engine || e.mode)) l.appendChild(h('div.ai-msg.note', `${e.engine || 'Assistant'} · ${e.mode === 'auto' ? 'Agent' : 'Propose'}${e.model ? ' · ' + e.model : ''} · ${new Date(e.at).toLocaleString()}`));
  }
  scroll();
}

/** Open a saved chat (its agent keeps running if it was) and refresh the fix-queue strip. A new chat starts in the mode of Settings ▸ Standards ▸ How changes are made; the loop strip shows the chat's stage. A plan the chat wrote while it was not shown is loaded and offered for review; the Flow view refreshes for the opened chat. Opening a chat clears its error mark. */
export async function openChat(id: string | null): Promise<void> {
  chatId = id;
  current = null; currentText = ''; tools.clear();
  $('#aiReview').textContent = '';
  if (id) { unseen.delete(id); errored.delete(id); }
  session = id ? sessions.get(id) || null : null;
  chatModel = '';
  if (id && state.root) {
    renderEntries(await window.atlas.aiChatLoad(state.root, id));
    const meta = chatList.find((c) => c.id === id);
    if (meta && meta.mode) setMode(meta.mode === 'auto' ? 'auto' : 'plan');
    if (meta && meta.model) chatModel = meta.model;
    if (session) renderChanges(await window.atlas.aiChanges(id));
  } else { renderEntries([]); setMode(defaultMode()); }
  setBusy(id ? busyChats.has(id) : false);
  // a plan this chat wrote while it was not shown: load it now and offer the review
  const pk = id ? parked.get(id) : undefined;
  if (pk && id) {
    parked.delete(id);
    const p = actions.addProposal(pk, 'assistant');
    if (p) { lastProposal = p; proposalChat.set(p.id, id); addMsg('note', `Proposal "${p.title}" (${plural(p.changes.length, 'change')}) is on the graph. Waiting for your review: step through it, then Apply (no AI) or Implement with AI.`); proposalCard(p); }
  }
  renderStrip();
  window.dispatchEvent(new CustomEvent('atlas:flow', { detail: { chat: chatId || '' } }));
  renderChatPicker();
  renderQueue();
  void loadModels();
}

/** Start a new chat (other chats keep running). */
export function newChat(): void { void openChat(null); ($('#aiInput') as HTMLTextAreaElement).focus(); }

/** The History list: every saved chat (searchable) with open, rename and delete. */
function renderHistoryList(): void {
  const box = $('#aiHistory');
  box.textContent = '';
  const q = h('input#aiHistSearch', { type: 'search', placeholder: 'Search chats…', 'aria-label': 'Search chats' }) as HTMLInputElement;
  const ul = h('ul.ai-hist');
  /** List the chats matching the search box. */
  const fill = () => {
    ul.textContent = '';
    const want = q.value.trim().toLowerCase();
    const list = chatList.filter((c) => !want || c.title.toLowerCase().includes(want));
    if (!list.length) { ul.appendChild(h('li.muted.small', chatList.length ? 'No chat matches.' : 'No saved chats yet.')); return; }
    for (const c of list) {
      ul.appendChild(h('li' + (c.id === chatId ? '.on' : ''),
        icon('chat'),
        h('div.ai-hist-text',
          h('button.link.ai-hist-title', { title: 'Open this chat', onclick: () => { box.hidden = true; void openChat(c.id); } }, c.title),
          h('div.muted.small', `${ago(c.updated)} · ${plural(c.messages, 'message')}${c.engine ? ' · ' + c.engine : ''}${c.model ? ' · ' + c.model : ''}${sessions.has(c.id) ? ' · running' : ''}`)),
        h('div.ai-hist-actions',
          iconButton('edit', 'Rename', async () => { const t = await askText('Rename chat', { value: c.title }); if (t && state.root) { await window.atlas.aiChatRename(state.root, c.id, t); void refreshChats(); } }),
          iconButton('trash', 'Delete this chat and stop its assistant', async () => { if (!state.root || !window.confirm(`Delete the chat "${c.title}"?`)) return; await window.atlas.aiChatDelete(state.root, c.id); sessions.delete(c.id); if (chatId === c.id) await openChat(null); void refreshChats(); }))));
    }
  };
  q.addEventListener('input', fill);
  box.append(h('div.ai-hist-head', h('b', 'Chats'), h('span.muted.small', ` · ${chatList.length}`), h('span.grow'), iconButton('x', 'Close', () => { box.hidden = true; })), q, ul);
  fill();
  q.focus();
}

/** Fill the model picker: the engine's models for a running chat, else the last ones it listed. */
async function loadModels(): Promise<void> {
  const sel = document.getElementById('aiModel') as HTMLSelectElement | null;
  if (!sel) return;
  let list: { id: string; label: string }[] = [];
  let current: string | undefined;
  try {
    if (chatId && sessions.has(chatId)) { const r = await window.atlas.aiModels(chatId); list = r.models; current = r.current; }
    if (!list.length) list = await window.atlas.aiKnownModels(state.settings.aiEngine || 'pi');
  } catch { /* keep empty */ }
  const def = state.settings.aiModel || '';
  sel.textContent = '';
  sel.appendChild(h('option', { value: '' }, def ? `Default (${def})` : 'Default model'));
  for (const m of list) sel.appendChild(h('option', { value: m.id, 'data-desc': m.label !== m.id ? m.id : '' }, m.label));
  const want = chatModel || current || '';
  if (want && ![...sel.options].some((o) => o.value === want)) sel.appendChild(h('option', { value: want }, want));
  sel.value = chatModel || (current && current !== def ? current : '');
}

/** Settings changed (engine or default model): refresh the model picker. An empty new chat takes the mode the setting asks for. */
export function onSettingsChanged(): void { void loadModels(); if (!chatId && !log().querySelector('.ai-msg')) setMode(defaultMode()); }

/** Wire up the AI tab: icon header, welcome screen, composer (context chip, Propose / Agent, model, send), the fix-queue strip, per-chat settle waiters, standards checks of background chats and the hooks for fixing findings, implementing and revising proposals. Hooks Improve the rule with AI. Hooks Describe test cases. Hooks Write tests. Hooks Run tests with AI. Routes the wiki sync events of other chats. Adds the chat's loop strip and moves every chat's loop on its events. Background chats' plans are parked or implemented in the background; stage changes refresh the picker and the strip. Adds the chat list beside the conversation (toggle in the header); errors, and questions from chats that are not shown, mark a chat as needing the user. */
export function init(hooks: { reopenWorkspace: (name: string) => Promise<void> }): void {
  reopenWorkspace = hooks.reopenWorkspace;
  const pane = $('#aiPane');
  pane.append(
    h('div.ai-head',
      iconButton('list', 'Show or hide the chat list (which chats work or need you)', () => toggleChatList(), { id: 'aiChatsToggle' }),
      h('select#aiChatSelect', { title: 'Switch chat (every chat is saved; several can run at once)', onchange: (e: Event) => { const v = (e.target as HTMLSelectElement).value; if (v !== (chatId || '')) void openChat(v || null); } }),
      h('span.grow'),
      iconButton('plus', 'New chat (the others keep running)', () => newChat(), { id: 'aiNewChat' }),
      iconButton('history', 'All chats of this repository', () => toggleHistory(), { id: 'aiHistoryBtn' }),
      iconButton('link', 'Ask the assistant for cross-repo links the rule linker could not make', () => { void suggestLinks(); }, { id: 'aiLinks' }),
      iconButton('trash', 'Clear the conversation view and graph highlights (the saved chat is kept)', () => { log().textContent = ''; $('#aiReview').textContent = ''; touched.clear(); actions.highlight(null); log().appendChild(welcome()); }, { id: 'aiClear' }),
      iconButton('x', 'Stop this chat\'s assistant', () => { void window.atlas.aiStop(chatId || undefined); if (chatId) { sessions.delete(chatId); busyChats.delete(chatId); } session = null; setBusy(false, 'Stopped'); }, { id: 'aiStop' })),
    h('div.ai-body',
    h('aside#aiChats.ai-chats', { 'aria-label': 'Chats' }),
    h('div.ai-main',
    h('div#aiFlow.ai-flow', { hidden: true }),
    h('div#aiHistory.ai-history', { hidden: true }),
    h('div.ai-log-wrap',
      h('div#aiLog.ai-log'),
      h('button#aiJump.tiny.ai-jump', { hidden: true, title: 'Jump to the latest message', onclick: () => scroll() }, icon('arrow-down'), 'Latest')),
    h('div#aiReview.ai-review'),
    h('div#aiQueue.ai-queue', { hidden: true }),
    h('div.ai-composer',
      h('div#aiContext.ai-context'),
      h('textarea#aiInput', { rows: 2, placeholder: 'Ask a question or describe a change…', spellcheck: 'false' }),
      h('div.ai-ctools',
        h('div.seg.ai-mode', { title: 'Propose: the assistant decides the change and writes a proposal with its code for you to review and apply. Agent: it edits the files itself.' },
          h('button#aiModePlan.on', { title: 'Propose: read-only. The assistant decides the change and writes a proposal with its code; you review it on the graph and Apply it (no AI needed to apply)', onclick: () => setMode('plan') }, 'Propose'),
          h('button#aiModeAuto', { title: 'Agent: the assistant edits files itself (every edit is snapshotted; revert per file or all)', onclick: () => setMode('auto') }, 'Agent')),
        h('select#aiModel', { title: 'Model for this chat (default: Settings ▸ AI assistant ▸ Model)', onchange: async (e: Event) => {
          chatModel = (e.target as HTMLSelectElement).value;
          if (chatModel && chatId && sessions.has(chatId)) { try { await window.atlas.aiSetModel(chatModel, chatId); addMsg('note', `Model: ${chatModel}`); } catch (x) { addMsg('error', (x as Error).message); } }
        } }),
        h('span#aiStatus.ai-status'),
        h('span.grow'),
        h('button#aiSend.ai-send', { title: 'Send (Ctrl/Cmd+Enter)', 'aria-label': 'Send', onclick: () => { void submit(); } }, icon('send')))))));
  try { if (localStorage.getItem('codeatlas.aiChatsOff') === '1') pane.classList.add('chats-off'); } catch { /* storage blocked */ }
  renderChatList();
  ($('#aiLinks') as HTMLElement).hidden = true;
  log().appendChild(welcome());
  renderContext();
  void loadModels();
  const grow = () => { const t = $('#aiInput') as HTMLTextAreaElement; t.style.height = 'auto'; t.style.height = `${Math.min(160, t.scrollHeight)}px`; };
  ($('#aiInput') as HTMLTextAreaElement).addEventListener('input', grow);
  ($('#aiInput') as HTMLTextAreaElement).addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); void submit(); } });
  log().addEventListener('scroll', syncJump);
  window.addEventListener('atlas:flow', () => { renderChatPicker(); renderStrip(); });
  setMode(defaultMode());
  window.atlas.onAiEvent(({ session: id, chat, event }) => {
    trackStage(chat || chatId, event);
    if (chat && (event.type === 'settled' || event.type === 'error' || (event.type === 'status' && event.state === 'exited')) && chatWaiters.has(chat)) {
      const w = chatWaiters.get(chat)!; chatWaiters.delete(chat); w();
    }
    // Events of other chats only update their badges; their history is on disk.
    if (event.type === 'error' && chat) { errored.set(chat, event.message); if (flowstate.of(chat)) flowstate.set(chat, flowstate.of(chat)!.stage, i18n.t('Stopped with an error'), true); renderChatPicker(); }
    if (chat && chat !== chatId) {
      // a chat that is not shown asking questions waits for the user too
      if (event.type === 'text') bgText.set(chat, (bgText.get(chat) || '') + event.delta);
      if (event.type === 'message_end') { const tx = event.text || bgText.get(chat) || ''; bgText.delete(chat); if (/^\s*Q\s*\d*[:.)]/im.test(tx)) flowstate.set(chat, 'ask', i18n.t('Waiting for your answers'), true); }
      if (event.type === 'changes') noteEdits(chat, event.changes);
      if (event.type === 'standards') void onStandards(chat, event.result, event.autofix);
      if (event.type === 'wiki') void onWikiSync(chat, event);
      if (event.type === 'proposal') onBackgroundProposal(chat, event.data as Proposal, (sessions.get(chat) || { mode: 'plan' }).mode === 'plan');
      if (event.type === 'settled' || event.type === 'error') {
        busyChats.delete(chat); unseen.add(chat); void refreshChats();
        const pi = pendingImplement.get(chat);
        if (pi && event.type === 'settled' && !event.aborted) { pendingImplement.delete(chat); void implementInBackground(chat, pi); }
        else if (event.type === 'settled') settleStage(chat);
      }
      if (event.type === 'status' && event.state === 'exited') { sessions.delete(chat); busyChats.delete(chat); }
      return;
    }
    if (!session || id === session.id) {
      if (event.type === 'settled' && chatId) { busyChats.delete(chatId); void refreshChats(); }
      onEvent(event);
    }
  });
  void refreshChats();
  findingActions.document = documentFindings;
  findingActions.addDocs = addDocs;
  findingActions.fix = fixFindings;
  falsepos.hooks.improve = improveRule;
  testsView.hooks.document = documentTests;
  testsView.hooks.write = writeTests;
  testsView.hooks.run = runTestsAi;
  applyview.hooks.implementWithAi = (p, ids, applied) => { void applyProposal(p, ids, applied); };
  verifyview.hooks.revise = (p, findings) => { void reviseProposal(p, findings); };
  design.setAi({ explain: explainDesign, refactor: suggestRefactoring, adr: draftAdr });
}

/** Send the text in the composer (the user steering again resets this chat's automatic standards-fix rounds). */
async function submit(): Promise<void> {
  if (busy) { await window.atlas.aiAbort(chatId || undefined); return; }
  const ta = $('#aiInput') as HTMLTextAreaElement;
  const text = ta.value;
  ta.value = '';
  if (chatId) stdRounds.delete(chatId); // the user is steering again: automatic standards fixes start over
  await ask(text, mode);
}

/** Test hook exposing the last proposal. */
export const _test = { /** The last proposal the assistant produced. */ get lastProposal() { return lastProposal; } };
