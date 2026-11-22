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
import { $, h, plural, toast, diffHtml, md } from './util.js';
import { state, actions, type LoadedProposal } from './context.js';
import { select as selectTab } from './dock.js';
import { findingActions } from './sidebar.js';
import { orderedChanges } from '../../shared/proposal.js';
import type { AiEventIpc, AiFileChange, AiLink, AiMode } from '../../shared/ipc.js';
import type { Finding } from '../../shared/types.js';

let mode: AiMode = 'plan';
let session: { id: number; mode: AiMode; root: string } | null = null;
let busy = false;
let current: HTMLElement | null = null; // assistant message being streamed
let currentText = '';
const tools = new Map<string, HTMLElement>();
const touched = new Set<string>();
let lastProposal: LoadedProposal | null = null;
let pendingLinks: AiLink[] = [];

const log = () => $('#aiLog');

function setBusy(b: boolean, label?: string): void {
  busy = b;
  $('#aiStatus').textContent = label || (b ? 'working…' : session ? `ready · ${session.mode}` : 'not started');
  ($('#aiSend') as HTMLButtonElement).textContent = b ? 'Stop' : 'Send';
}

function scroll(): void { const l = log(); l.scrollTop = l.scrollHeight; }

function addMsg(role: 'user' | 'assistant' | 'note' | 'error', text: string): HTMLElement {
  const el = h(`div.ai-msg.${role}`);
  if (role === 'assistant') el.innerHTML = md(text); else el.textContent = text;
  log().appendChild(el);
  scroll();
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

function fileIds(files: unknown): string[] {
  const model = state.model;
  if (!model || !Array.isArray(files)) return [];
  return (files as string[]).map((f) => String(f)).filter((f) => model.get(f));
}

function light(ids: string[]): void {
  if (!ids.length) return;
  for (const id of ids) touched.add(id);
  for (const id of [...touched]) if (!state.model || !state.model.get(id)) touched.delete(id);
  actions.highlight(new Set(touched));
}

function onEvent(e: AiEventIpc): void {
  switch (e.type) {
    case 'status':
      if (e.state === 'running') setBusy(true);
      if (e.state === 'idle') setBusy(false);
      if (e.state === 'starting') setBusy(true, `starting the assistant${e.detail ? ' (' + e.detail + ')' : ''}…`);
      if (e.state === 'exited') { session = null; setBusy(false, `stopped${e.detail ? ' · ' + e.detail : ''}`); }
      break;
    case 'text':
      if (!current) { current = addMsg('assistant', ''); currentText = ''; }
      currentText += e.delta;
      current.innerHTML = md(currentText);
      scroll();
      break;
    case 'message_end':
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
      if (e.aborted) addMsg('note', 'Stopped.');
      break;
    case 'error':
      addMsg('error', e.message);
      break;
    case 'stderr':
      if (/error|fail|denied|unauthori[sz]ed|not found/i.test(e.text)) addMsg('error', e.text.trim().split('\n').slice(-3).join('\n'));
      break;
    case 'proposal': {
      const p = actions.addProposal(e.data, 'assistant');
      if (p) {
        lastProposal = p;
        addMsg('note', `Proposal "${p.title}" (${plural(p.changes.length, 'change')}) is on the graph. Review it, then apply the accepted changes.`);
        log().appendChild(h('div.ai-actions',
          h('button.tiny', { onclick: () => actions.reviewTo(p, orderedChanges(p)[0]) }, 'Start review at change 1'),
          h('button.tiny.primary', { title: 'Run the agent in Auto mode to implement the accepted (or all un-rejected) changes', onclick: () => { void applyProposal(p); } }, 'Apply accepted with AI')));
      }
      break;
    }
    case 'links':
      pendingLinks = e.links;
      renderLinks();
      break;
    case 'changes':
      renderChanges(e.changes);
      if (e.changes.length) void actions.reindex();
      break;
    default:
      break;
  }
}

async function ensureSession(m: AiMode): Promise<boolean> {
  if (!state.root) { toast('Open a repository first', 'error'); return false; }
  if (session && session.mode === m && session.root === state.root) return true;
  try {
    setBusy(true, 'starting the assistant…');
    const info = await window.atlas.aiStart(state.root, m);
    session = { id: info.id, mode: m, root: state.root };
    addMsg('note', `Agent started in ${m === 'plan' ? 'Plan (read-only → proposal)' : 'Auto (edits files, revertible)'} mode in ${info.workspace ? 'workspace ' + info.workspace : info.cwd}.`);
    setBusy(false);
    return true;
  } catch (e) {
    setBusy(false, 'not started');
    addMsg('error', (e as Error).message);
    return false;
  }
}

/** Context the agent gets with every prompt: what the user is looking at. */
function context(): string {
  const model = state.model;
  const bits: string[] = [];
  if (model && state.selected && model.get(state.selected)) {
    const n = model.get(state.selected)!;
    bits.push(`Selected node: ${n.id} (${n.kind}${n.path ? `, ${n.path}${n.line ? ':' + n.line : ''}` : ''})`);
  }
  if (model && state.container && model.get(state.container)) bits.push(`Graph view is inside: ${state.container}`);
  if (state.workspace) bits.push(`Workspace graph: ${state.workspace}`);
  return bits.length ? `\n\n[Code Atlas context]\n${bits.join('\n')}` : '';
}

export async function ask(text: string, m: AiMode = mode, opts?: { quiet?: boolean }): Promise<void> {
  if (!text.trim()) return;
  if (!(await ensureSession(m))) return;
  if (!opts || !opts.quiet) addMsg('user', text);
  const instructions = m === 'plan'
    ? '\n\n(Plan mode: investigate with the atlas_* tools and read; do not modify files. Finish by calling atlas_propose with a codeatlas.proposal/v1 proposal.)'
    : '\n\n(Auto mode: make the change with edit / write / atlas_rewrite, run the affected tests with atlas_run_tests, then summarize.)';
  try { await window.atlas.aiPrompt(text + context() + instructions); setBusy(true); } catch (e) { addMsg('error', (e as Error).message); }
}

async function applyProposal(p: LoadedProposal): Promise<void> {
  const accepted = p.changes.filter((c) => (state.review[`${p.id}/${c.id}`] || c.review) !== 'rejected');
  if (!accepted.length) { toast('Every change is rejected', 'error'); return; }
  const payload = { id: p.id, title: p.title, plan: p.plan, changes: accepted };
  setMode('auto');
  addMsg('user', `Apply ${plural(accepted.length, 'accepted change')} of "${p.title}"`);
  await ask(`Implement these accepted changes of the reviewed proposal exactly (code.after snippets are guidance; keep the codebase compiling and tests passing):\n\n${JSON.stringify(payload, null, 2)}`, 'auto', { quiet: true });
}

/** "Document this" / "Document missing (N)" from the inspector. */
function documentFindings(nodeId: string, findings: Finding[]): void {
  open();
  const list = findings.slice(0, 80).map((f) => `- ${f.file}:${f.line} ${f.message}${f.node ? ` [${f.node}]` : ''}`).join('\n');
  addMsg('user', `Document ${plural(findings.length, 'symbol')} under ${nodeId}`);
  void ask(`Write the missing documentation for these symbols (docstrings / doc comments in the language's convention; explain purpose, parameters, return value and errors; do not change behaviour). Use atlas_read for each symbol's relations to describe it accurately.${findings.length > 80 ? ` (first 80 of ${findings.length}; then call atlas_findings with category "docs" for the rest)` : ''}\n\n${list}`, mode, { quiet: true });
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

let reopenWorkspace: (name: string) => Promise<void> = async () => undefined;

function renderChanges(changes: AiFileChange[]): void {
  const box = $('#aiReview');
  box.textContent = '';
  if (!changes.length) return;
  const sec = h('div.sec', h('h4', `Changed by the agent · ${plural(changes.length, 'file')}`,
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

async function revert(file?: string): Promise<void> {
  if (!window.confirm(file ? `Revert ${file} to its state before the agent changed it?` : 'Revert every file the agent changed?')) return;
  const done = await window.atlas.aiRevert(file);
  toast(`Reverted ${plural(done.length, 'file')}`);
  renderChanges(await window.atlas.aiChanges());
  await actions.reindex();
}

function setMode(m: AiMode): void {
  mode = m;
  $('#aiModePlan').classList.toggle('on', m === 'plan');
  $('#aiModeAuto').classList.toggle('on', m === 'auto');
}

function open(): void { selectTab('ai'); }

export function onIndexChanged(): void {
  ($('#aiLinks') as HTMLButtonElement).hidden = !state.workspace;
}

export function init(hooks: { reopenWorkspace: (name: string) => Promise<void> }): void {
  reopenWorkspace = hooks.reopenWorkspace;
  const pane = $('#aiPane');
  pane.append(
    h('div.ai-head',
      h('div.seg',
        h('button#aiModePlan.on', { title: 'Read-only: the assistant investigates and returns a proposal drawn on the graph', onclick: () => setMode('plan') }, 'Plan'),
        h('button#aiModeAuto', { title: 'The assistant edits files (snapshotted; revert per file or all)', onclick: () => setMode('auto') }, 'Auto')),
      h('span#aiStatus.muted.small', 'not started'),
      h('span.grow'),
      h('button#aiLinks.tiny', { hidden: true, title: 'Ask the agent for cross-repo links the rule linker could not make', onclick: () => { void suggestLinks(); } }, 'Suggest cross-repo links'),
      h('button#aiClear.tiny', { title: 'Clear the conversation and graph highlights', onclick: () => { log().textContent = ''; $('#aiReview').textContent = ''; touched.clear(); actions.highlight(null); } }, 'Clear'),
      h('button#aiStop.tiny', { title: 'Stop the assistant', onclick: () => { void window.atlas.aiStop(); session = null; setBusy(false, 'stopped'); } }, 'Stop')),
    h('div#aiLog.ai-log', h('div.muted.small', 'Ask about the code or request a change. Plan mode returns a reviewable proposal; Auto mode edits files (revertible). The assistant uses the code graph, structural search and the docs wiki. Provider and token: Settings ▸ AI assistant.')),
    h('div#aiReview.ai-review'),
    h('div.ai-input',
      h('textarea#aiInput', { rows: 2, placeholder: 'e.g. "Add free shipping over $50" or "Why does checkout call inventory?"  (Ctrl+Enter to send)', spellcheck: 'false' }),
      h('button#aiSend.primary', { onclick: () => { void submit(); } }, 'Send')));
  const grow = () => { const t = $('#aiInput') as HTMLTextAreaElement; t.style.height = 'auto'; t.style.height = `${Math.min(160, t.scrollHeight)}px`; };
  ($('#aiInput') as HTMLTextAreaElement).addEventListener('input', grow);
  ($('#aiInput') as HTMLTextAreaElement).addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); void submit(); } });
  window.atlas.onAiEvent(({ session: id, event }) => { if (!session || id === session.id) onEvent(event); });
  findingActions.document = documentFindings;
}

async function submit(): Promise<void> {
  if (busy) { await window.atlas.aiAbort(); return; }
  const ta = $('#aiInput') as HTMLTextAreaElement;
  const text = ta.value;
  ta.value = '';
  await ask(text, mode);
}

export const _test = { get lastProposal() { return lastProposal; } };
