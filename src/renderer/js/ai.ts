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
import { $, h, plural, toast, diffHtml, md, askText } from './util.js';
import { state, actions, aiReady, type LoadedProposal } from './context.js';
import { select as selectTab } from './dock.js';
import { findingActions } from './sidebar.js';
import * as design from './design.js';
import { orderedChanges } from '../../shared/proposal.js';
import { wikiGeneratePrompt, wikiAskPrompt } from '../../shared/prompts.js';
import type { AiEventIpc, AiFileChange, AiLink, AiMode, DocsCheckIpc, DocsCheckItemIpc } from '../../shared/ipc.js';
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
let settleWaiter: (() => void) | null = null;
let everythingRunning = false;
let stopEverything = false;

/** The AI log element. */
const log = () => $('#aiLog');

/** Show or clear the busy state of the AI tab. */
function setBusy(b: boolean, label?: string): void {
  busy = b;
  $('#aiStatus').textContent = label || (b ? 'working…' : session ? `ready · ${session.mode}` : 'not started');
  ($('#aiSend') as HTMLButtonElement).textContent = b ? 'Stop' : 'Send';
}

/** Scroll the AI log to the end. */
function scroll(): void { const l = log(); l.scrollTop = l.scrollHeight; }

/** Append a message to the AI log. */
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

/** Handle one event streamed from the agent. */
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
      if (settleWaiter) { const w = settleWaiter; settleWaiter = null; w(); }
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
    case 'docs':
      showDocsCheck(e.result, e.autofix);
      break;
    case 'changes':
      renderChanges(e.changes);
      if (e.changes.length) void actions.reindex();
      break;
    default:
      break;
  }
}

/** Start an agent session in a mode if none is running. */
async function ensureSession(m: AiMode): Promise<boolean> {
  if (!state.root) { toast('Open a repository first', 'error'); return false; }
  if (session && session.mode === m && session.root === state.root) return true;
  try {
    setBusy(true, 'starting the assistant…');
    const info = await window.atlas.aiStart(state.root, m);
    session = { id: info.id, mode: m, root: state.root };
    addMsg('note', `${info.engine ? info.engine : 'Agent'} started in ${m === 'plan' ? 'Plan (read-only → proposal)' : 'Auto (edits files, revertible)'} mode in ${info.workspace ? 'workspace ' + info.workspace : info.cwd}.`);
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

/** Send a prompt with the current context to the agent. */
export async function ask(text: string, m: AiMode = mode, opts?: { quiet?: boolean }): Promise<void> {
  if (!text.trim()) return;
  if (!(await ensureSession(m))) return;
  if (!opts || !opts.quiet) addMsg('user', text);
  const instructions = m === 'plan'
    ? '\n\n(Plan mode: investigate with the atlas_* tools and read; do not modify files. Finish by calling atlas_propose with a codeatlas.proposal/v1 proposal.)'
    : '\n\n(Auto mode: make the change with edit / write / atlas_rewrite, run the affected tests with atlas_run_tests, then summarize.)';
  try { await window.atlas.aiPrompt(text + context() + instructions); setBusy(true); } catch (e) { addMsg('error', (e as Error).message); }
}

/** Ask the agent in Auto mode to implement the accepted changes of a proposal. */
async function applyProposal(p: LoadedProposal): Promise<void> {
  const accepted = p.changes.filter((c) => (state.review[`${p.id}/${c.id}`] || c.review) !== 'rejected');
  if (!accepted.length) { toast('Every change is rejected', 'error'); return; }
  const payload = { id: p.id, title: p.title, plan: p.plan, changes: accepted };
  setMode('auto');
  addMsg('user', `Apply ${plural(accepted.length, 'accepted change')} of "${p.title}"`);
  await ask(`Implement these accepted changes of the reviewed proposal exactly (code.after snippets are guidance; keep the codebase compiling and tests passing):\n\n${JSON.stringify(payload, null, 2)}`, 'auto', { quiet: true });
}

/** "Document this" / "Document missing (N)" from the inspector. */
export const documentMissing = (nodeId: string, findings: Finding[]): void => documentFindings(nodeId, findings);
/** Ask the agent to document the symbols of docs findings. */
function documentFindings(nodeId: string, findings: Finding[]): void {
  open();
  const list = findings.slice(0, 80).map((f) => `- ${f.file}:${f.line} ${f.message}${f.node ? ` [${f.node}]` : ''}`).join('\n');
  addMsg('user', `Document ${plural(findings.length, 'symbol')} under ${nodeId}`);
  void ask(`Write the missing documentation for these symbols (docstrings / doc comments in the language's convention; explain purpose, parameters, return value and errors; do not change behaviour). Use atlas_read for each symbol's relations to describe it accurately.${findings.length > 80 ? ` (first 80 of ${findings.length}; then call atlas_findings with category "docs" for the rest)` : ''}\n\n${list}`, mode, { quiet: true });
}

const DOC_RULES = 'Follow the codeatlas-docs skill: house standard (summary, purpose, how in 1-3 lines, inputs, output, errors, side effects, example) in the language\'s native doc format, from references/languages. Never change behaviour; docs-only edits.';

/** "Add documentation" / "Update documentation" for one node (symbol, file or folder). */
export function addDocs(nodeId: string, update = false): void {
  const model = state.model;
  const n = model && model.get(nodeId);
  if (!n) return;
  if (!aiReady()) { toast('Set up an AI provider in Settings ▸ AI assistant to write docs'); actions.openSettings('ai'); return; }
  const folder = n.kind === 'dir' || n.kind === 'package' || n.kind === 'repository';
  open();
  const m: AiMode = state.settings.docsAddMode === 'plan' ? 'plan' : 'auto';
  setMode(m);
  const target = folder ? `the folder ${n.id}: write or update its README.md (or the language's package doc) from its real contents using atlas_read` : `${n.kind} ${n.name} (${n.path || ''}${n.line ? ':' + n.line : ''})`;
  addMsg('user', `${update ? 'Update' : 'Add'} documentation for ${n.name || n.id}`);
  void ask(`${update ? 'The documentation is out of date for' : 'Write the missing documentation for'} ${target}. Read it with atlas_read first. ${DOC_RULES} Finish by running atlas_doc_check.`, m, { quiet: true });
}

/** Docs check card: what needs docs, what was updated, what needs none. */
export function showDocsCheck(r: DocsCheckIpc, autofix = false): void {
  state.docsStale = r.items.filter((i) => i.verdict === 'docs-required').map((i) => ({ file: i.file, symbol: i.symbol, line: i.line, reason: i.reason }));
  if (state.selected) actions.reveal(state.selected);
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

/** Command: write every missing doc — folders first, then files, then symbols — in Auto mode, batch by batch. */
export async function documentEverything(): Promise<void> {
  if (everythingRunning) { toast('Already running — use Stop in the AI tab'); return; }
  if (!state.root) { toast('Open a repository first', 'error'); return; }
  if (!aiReady()) { toast('Set up an AI provider in Settings ▸ AI assistant to write docs'); void actions.openSettings('ai'); return; }
  let gaps = docGaps();
  const total = gaps.reduce((n, g) => n + g.findings.length, 0);
  if (!total) { toast('Everything is documented'); return; }
  if (!window.confirm(`Ask the assistant to write ${total} missing docs (folders, then files, then symbols)? Files are edited; every change can be reviewed and reverted.`)) return;
  open();
  setMode('auto');
  everythingRunning = true; stopEverything = false;
  const status = h('div.sec.docs-all', h('h4', 'Documenting everything'));
  const lines = new Map<string, HTMLElement>();
  for (const p of ['folders', 'files', 'symbols']) { const li = h('div.small', `${p}: waiting`); lines.set(p, li); status.appendChild(li); }
  status.appendChild(h('div.ai-actions', h('button.tiny', { onclick: () => { stopEverything = true; void window.atlas.aiAbort(); } }, 'Stop')));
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
        const done = waitSettled();
        await ask(`Write the missing documentation for these ${phase} (${phase === 'folders' ? "a README.md per folder, from the folder's real contents" : phase === 'files' ? 'a file header comment: purpose, main exports, dependencies' : 'docstrings in the language convention'}). Read each with atlas_read first. ${DOC_RULES} Then run atlas_findings category=docs and atlas_doc_check.\n\n${list}`, 'auto', { quiet: true });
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
    addMsg('note', stopEverything ? 'Stopped.' : gaps.length ? `Finished with ${gaps.reduce((n, g) => n + g.findings.length, 0)} docs findings left.` : 'Everything is documented.');
  } finally { everythingRunning = false; }
}

// ------------------------------------------------------------ docs wiki (OpenWiki tools; no OpenWiki model)

/** Generate or update the repository wiki with the selected engine through OpenWiki's page-job lifecycle. */
export function generateWiki(kind: 'init' | 'update'): void {
  if (!needAi()) return;
  open(); setMode('auto');
  addMsg('user', kind === 'init' ? 'Generate the docs wiki' : 'Update the docs wiki');
  void ask(wikiGeneratePrompt(kind), 'auto', { quiet: true });
}

/** Answer a question from the wiki (search, read sections, verify against source). */
export async function askWiki(question?: string): Promise<void> {
  if (!needAi()) return;
  const q = question || await askText('Ask the wiki', { label: 'Answered from this repository\'s wiki, checked against the code.', placeholder: 'e.g. How does checkout compute tax?', ok: 'Ask' });
  if (!q) return;
  open(); setMode('plan');
  addMsg('user', `Ask the wiki: ${q}`);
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

/** Explain the architecture of a node (or the repository) in plain English, from the design analysis. */
export function explainDesign(id: string | null): void {
  if (!needAi()) return;
  open(); setMode('plan');
  addMsg('user', `Explain the design of ${scopeText(id)}`);
  void ask(`Explain the design of ${scopeText(id)} for a senior engineer joining the team. Start with atlas_design${id ? ` (scope "${id}")` : ''}, then atlas_read the key types and entry points. Cover: responsibilities of each part and how they collaborate, dependency direction and layering, the design patterns in use (with their participants), coupling numbers that matter, and the top 3 risks (cycles, hotspots, smells) with file references. Answer in prose with short sections; do not call atlas_propose and do not change files.`, 'plan', { quiet: true });
}

/** Ask for refactorings that fix the worst design problems, as a reviewable proposal. */
export function suggestRefactoring(id: string | null): void {
  if (!needAi()) return;
  open(); setMode('plan');
  addMsg('user', `Suggest refactorings for ${scopeText(id)}`);
  void ask(`Propose refactorings for ${scopeText(id)} that improve its design. Use atlas_design${id ? ` (scope "${id}")` : ''} and atlas_findings category=design to find the worst problems (dependency cycles first, then layer violations, then large classes/files, long functions and high coupling). For each change name the principle or pattern it applies (e.g. Dependency Inversion to break a cycle, Extract Class for a large class, Strategy to replace a type switch) and keep behaviour unchanged. Verify with atlas_read and atlas_impact, then submit ONE proposal with atlas_propose, numbering changes with seq in review order (foundations first, then callers, then tests).`, 'plan', { quiet: true });
}

/** Draft an architecture decision record for a node (or the repository). */
export function draftAdr(id: string | null): void {
  if (!needAi()) return;
  open(); setMode('plan');
  addMsg('user', `Draft an ADR for ${scopeText(id)}`);
  void ask(`Draft an Architecture Decision Record (Markdown: Title, Status: proposed, Context, Decision, Consequences, Alternatives considered) documenting the current design of ${scopeText(id)}, based on atlas_design${id ? ` (scope "${id}")` : ''}, atlas_read of its main types and the existing docs. Make the decision the one the code actually embodies, list measured consequences (coupling, cycles, hotspots) and one recommended follow-up. Reply with the ADR text only; do not change files.`, 'plan', { quiet: true });
}

/** Command: check uncommitted changes against git HEAD. */
export async function checkUncommitted(): Promise<void> {
  if (!state.root) { toast('Open a repository first', 'error'); return; }
  try {
    const r = await window.atlas.docsCheck(state.root, 'head');
    open();
    if (!r.items.length) { toast('No code changes to check'); return; }
    showDocsCheck(r, false);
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

/** Render the files the agent changed with diffs. */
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

/** Revert one file or all agent edits. */
async function revert(file?: string): Promise<void> {
  if (!window.confirm(file ? `Revert ${file} to its state before the agent changed it?` : 'Revert every file the agent changed?')) return;
  const done = await window.atlas.aiRevert(file);
  toast(`Reverted ${plural(done.length, 'file')}`);
  renderChanges(await window.atlas.aiChanges());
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
}

/** Wire up the AI tab. */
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
  findingActions.addDocs = addDocs;
  design.setAi({ explain: explainDesign, refactor: suggestRefactoring, adr: draftAdr });
}

/** Send the text in the composer. */
async function submit(): Promise<void> {
  if (busy) { await window.atlas.aiAbort(); return; }
  const ta = $('#aiInput') as HTMLTextAreaElement;
  const text = ta.value;
  ta.value = '';
  await ask(text, mode);
}

/** Test hook exposing the last proposal. */
export const _test = { /** The last proposal the assistant produced. */ get lastProposal() { return lastProposal; } };
