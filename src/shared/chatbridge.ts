/*
 * The chat bridge: how a chat client that is not the Electron app (VS Code's native chat view through the @codeatlas
 * participant, the Flow view, a remote client) talks to a core AI session. Host-neutral and pure, so every client
 * shows the same thing and it is unit-tested once:
 *   - `chatRequest`: a slash command (/propose, /agent, /fix, /docs, /tests, /design, /find, /wiki) or the chat's mode
 *     → the session mode (plan or auto) and the instruction sent to the agent;
 *   - `translate`: one core AI event → the parts a chat response shows (markdown, thinking, tool calls, proposal,
 *     changed files, suggested cross-repo links, standards / docs / wiki notes, warnings);
 *   - `followups`: what to suggest next from the session state;
 *   - `flowModel`: the Flow view of one session (stages, note, files, tools, tests, proposal);
 *   - `originalText`: a changed file's text before the session, rebuilt from its diff (for the native diff views);
 *   - `watchTurn` / `seeEvent` / `turnOver`: when a client may end its response (Agent turns wait for their changes
 *     and the standards check).
 */
import type { AiEventIpc, AiLink } from './ipc.js';
import { STAGE_IDS, flowKind, proposalVisible, type SessionMode, type SessionState, type Stage } from './session.js';
import { fixFindingsPrompt, wikiAskPrompt, writeTestsPrompt, type FixItem } from './prompts.js';
import { applyHunks, parseDiff, reverseHunks } from './applycode.js';

/** A slash command of the chat participant. */
export interface ChatCommand { name: string; mode: SessionMode; description: string }

/** The participant's slash commands, in menu order; each runs in a fixed mode. */
export const CHAT_COMMANDS: ChatCommand[] = [
  { name: 'propose', mode: 'plan', description: 'Plan a change as a proposal to review (no edits)' },
  { name: 'agent', mode: 'auto', description: 'Make the change: edits are snapshotted and revertible' },
  { name: 'fix', mode: 'auto', description: 'Fix the findings of the referenced files (or all shown)' },
  { name: 'docs', mode: 'auto', description: 'Write the missing docs of the referenced files' },
  { name: 'tests', mode: 'auto', description: 'Write tests for what you describe or the referenced files' },
  { name: 'design', mode: 'plan', description: 'Review the design and propose refactorings' },
  { name: 'find', mode: 'plan', description: 'Find code by what it does (no edits)' },
  { name: 'wiki', mode: 'plan', description: 'Answer from the docs wiki, checked against the code' },
];

/** What a request needs besides its text: the chat's mode name (Ask, Edit, Agent), the referenced repository files and the findings to fix. */
export interface RequestContext { vsMode?: string; files?: string[]; findings?: FixItem[] }

/** The session mode of a VS Code chat mode: Ask → Plan (read-only, proposals); Edit and Agent → Agent. */
export const modeOf = (vsMode: string | undefined): SessionMode => (/^(edit|agent)$/i.test(String(vsMode || '').trim()) ? 'auto' : 'plan');

/** The mode and the agent instruction of a chat request: a slash command fixes the mode; otherwise the chat's mode decides. Referenced files are named for the agent to read. */
export function chatRequest(command: string | undefined, prompt: string, ctx: RequestContext = {}): { mode: SessionMode; text: string; command?: string } {
  const files = (ctx.files || []).slice(0, 40);
  const filesLine = files.length ? `\n\n(Referenced files: ${files.join(', ')})` : '';
  const ask = prompt.trim();
  const cmd = CHAT_COMMANDS.find((c) => c.name === command);
  if (!cmd) return { mode: modeOf(ctx.vsMode), text: ask + filesLine };
  let text: string;
  switch (cmd.name) {
    case 'fix': {
      const items = (ctx.findings || []).filter((f) => !files.length || files.includes(f.file));
      text = items.length ? fixFindingsPrompt(items.slice(0, 60), items.length) + (ask ? `\n\nThe developer adds: ${ask}` : '') : `${ask || 'Fix the findings'}: call atlas_findings${files.length ? ` for ${files.join(', ')}` : ''} and fix them as atlas_guide describes; run the affected tests.`;
      break;
    }
    case 'docs':
      text = `Write the missing docs ${files.length ? `of ${files.join(', ')}` : 'of the code this request is about'}${ask ? ` (${ask})` : ''}: read atlas_guide "docs" first and follow it; atlas_findings category=docs lists what is missing. Document what the code does, never change code.`;
      break;
    case 'tests':
      text = writeTestsPrompt(files, ask ? { focus: ask } : {});
      break;
    case 'design':
      text = `Review the design${files.length ? ` of ${files.join(', ')}` : ''}${ask ? ` with this in mind: ${ask}` : ''}: read codeatlas/design.yml if it exists and call atlas_design for the health, cycles, layer violations and hotspots; then propose the refactorings that help most with atlas_propose, each naming the principle it follows.`;
      break;
    case 'find':
      text = `Find this in the code: "${ask}". Use atlas_search, atlas_query (ast-grep patterns) and atlas_read; list each place as file:line with one line on why it matches. Do not change files and do not write a proposal.`;
      break;
    case 'wiki':
      text = wikiAskPrompt(ask);
      break;
    default:
      text = ask;
  }
  return { mode: cmd.mode, text: text + (cmd.name === 'tests' || cmd.name === 'fix' ? '' : filesLine), command: cmd.name };
}

/** One piece of a chat response, as a client renders it: markdown, thinking, a tool step, a proposal, the changed files, a note or suggested cross-repository links. */
export type BridgePart =
  | { kind: 'markdown'; text: string }
  | { kind: 'thinking'; text: string }
  | { kind: 'tool'; id: string; name: string; done: boolean; ok: boolean; label: string }
  | { kind: 'proposal'; title: string; file: string; summary: string; changes: number }
  | { kind: 'changes'; files: { file: string; status: 'added' | 'modified' | 'deleted' }[] }
  | { kind: 'note'; text: string; level: 'info' | 'warning' }
  | { kind: 'links'; links: AiLink[] }
  | { kind: 'done'; aborted: boolean };

/** What each Code Atlas tool does, in words (present tense; the past tense is made from it). */
const TOOL_WORDS: Record<string, string> = {
  atlas_search: 'Searching the code', atlas_read: 'Reading', atlas_impact: 'Following the impact', atlas_query: 'Searching with ast-grep',
  atlas_findings: 'Checking the findings', atlas_rules: 'Reading the rules', atlas_design: 'Checking the design', atlas_propose: 'Writing the proposal',
  atlas_run_tests: 'Running the tests', atlas_tests: 'Looking at the tests', atlas_guide: 'Reading the guide', atlas_rewrite: 'Rewriting with ast-grep',
  atlas_doc_check: 'Checking the docs', atlas_wiki: 'Reading the docs wiki', atlas_history: 'Reading the history', read: 'Reading', edit: 'Editing', write: 'Writing',
};

/** A short target for a tool call from its arguments (a path, query or pattern). */
function toolTarget(args: unknown): string {
  if (!args || typeof args !== 'object') return '';
  const a = args as Record<string, unknown>;
  const v = a.path || a.file || a.query || a.pattern || a.id || a.node || a.name;
  return typeof v === 'string' ? v.slice(0, 80) : '';
}

/** A tool call in words: "Searching the code: quote" while running, "Searched the code: quote" once done. */
export function toolLabel(name: string, args: unknown, done = false): string {
  const words = TOOL_WORDS[name] || `Running ${name}`;
  const t = toolTarget(args);
  const verb = done ? words.replace(/^(\w+?)(?:ing)\b/, (_m, stem: string) => pastOf(stem)) : words;
  return t ? `${verb}: ${t}` : verb;
}

/** The past tense of a verb stem from TOOL_WORDS ("Search" → "Searched", "Writ" → "Wrote", "Runn" → "Ran"). */
function pastOf(stem: string): string {
  const irregular: Record<string, string> = { Writ: 'Wrote', Rewrit: 'Rewrote', Runn: 'Ran', Read: 'Read', Follow: 'Followed', Look: 'Looked' };
  if (irregular[stem]) return irregular[stem];
  return /e$/.test(stem) ? `${stem}d` : `${stem}ed`;
}

/** The chat parts of one core AI event (suggested links become a links part). Tool starts keep their arguments so the end can say the same target. */
export function translate(e: AiEventIpc, started: Map<string, unknown> = new Map()): BridgePart[] {
  switch (e.type) {
    case 'text': return e.delta ? [{ kind: 'markdown', text: e.delta }] : [];
    case 'thinking': return e.delta ? [{ kind: 'thinking', text: e.delta }] : [];
    case 'tool_start': started.set(e.id, e.args); return [{ kind: 'tool', id: e.id, name: e.name, done: false, ok: true, label: toolLabel(e.name, e.args) }];
    case 'tool_end': return [{ kind: 'tool', id: e.id, name: e.name, done: true, ok: !e.isError, label: toolLabel(e.name, started.get(e.id), true) + (e.isError ? ` — ${e.text.split('\n')[0].slice(0, 160)}` : '') }];
    case 'proposal': {
      const d = (e.data || {}) as { title?: string; plan?: { summary?: string }; changes?: unknown[] };
      return [{ kind: 'proposal', title: String(d.title || 'Proposal'), file: e.file, summary: String((d.plan && d.plan.summary) || ''), changes: Array.isArray(d.changes) ? d.changes.length : 0 }];
    }
    case 'changes':
      return e.changes.length ? [{ kind: 'changes', files: e.changes.map((c) => ({ file: c.file, status: c.created ? 'added' as const : c.deleted ? 'deleted' as const : 'modified' as const })) }] : [];
    case 'standards': {
      const n = e.result.findings.length;
      return [{ kind: 'note', level: n ? 'warning' : 'info', text: n ? `${n} new finding(s) against your standards: ${[...new Set(e.result.findings.map((f) => f.rule))].slice(0, 6).join(', ')}` : `Meets your standards (${e.result.files} file(s) checked)` }];
    }
    case 'docs': {
      const n = e.result.counts['docs-required'] || 0;
      return n ? [{ kind: 'note', level: 'warning', text: `${n} symbol(s) need their docs updated: ${e.result.items.filter((i) => i.verdict === 'docs-required').slice(0, 6).map((i) => i.symbol).join(', ')}` }] : [];
    }
    case 'wiki': {
      const docs = [...e.behaviour.map((b) => b.doc), ...e.pages.map((p) => p.page)];
      return docs.length ? [{ kind: 'note', level: 'info', text: `Docs that describe the changed code: ${docs.slice(0, 6).join(', ')}` }] : [];
    }
    case 'links': return e.links.length ? [{ kind: 'links', links: e.links }] : [];
    case 'error': return [{ kind: 'note', level: 'warning', text: e.message }];
    case 'settled': return [{ kind: 'done', aborted: e.aborted }];
    default: return [];
  }
}

/** A suggested next request. */
export interface Followup { label: string; prompt: string; command?: string }

/** What to suggest after a turn, from where the session is: implement a reviewed plan, fix findings, update docs. */
export function followups(s: SessionState | undefined): Followup[] {
  if (!s || s.busy) return [];
  if (s.stage === 'plan' && proposalVisible(s)) return [{ label: 'Implement this plan', prompt: `Implement the proposal "${s.proposal!.title}" as reviewed.`, command: 'agent' }];
  if (s.stage === 'verify') return [{ label: 'Fix the new findings', prompt: 'Fix the findings your changes added.', command: 'fix' }];
  if (s.stage === 'document') return [{ label: 'Update the docs', prompt: 'Update the docs of the symbols you changed.', command: 'docs' }];
  if (s.stage === 'commit' && s.touched.length && !(s.tests && s.tests.state === 'passed')) return [{ label: 'Write tests for the changes', prompt: 'Write tests for the code you changed.', command: 'tests' }];
  return [];
}

/** The words of each stage, for clients. */
export const STAGE_LABELS: Record<Stage, string> = { understand: 'Understand', ask: 'Ask', plan: 'Plan', implement: 'Implement', test: 'Test', verify: 'Verify', document: 'Document', commit: 'Commit' };

/** One session as the Flow view shows it. */
export interface FlowModel {
  chat: string;
  mode: SessionMode;
  kind: 'proposal' | 'code';
  stages: { id: Stage; label: string; state: 'done' | 'current' | 'todo' }[];
  note: string;
  waiting: boolean;
  busy: boolean;
  files: string[];
  tools: { name: string; status: string }[];
  tests: string;
  proposal: { title: string; file: string } | null;
  error: string;
}

/** The Flow view of a session: every stage passed, current or still to do, and what the session did. */
export function flowModel(s: SessionState): FlowModel {
  return {
    chat: s.chat, mode: s.mode, kind: flowKind(s),
    stages: STAGE_IDS.map((id) => ({ id, label: STAGE_LABELS[id], state: id === s.stage ? 'current' as const : s.visited.includes(id) ? 'done' as const : 'todo' as const })),
    note: s.note, waiting: s.waiting, busy: s.busy, files: s.touched,
    tools: s.tools.slice(-8).map((t) => ({ name: t.name, status: t.status })),
    tests: s.tests ? (s.tests.state === 'running' ? 'Running…' : `${s.tests.state === 'passed' ? 'Passed' : 'Failed'}${s.tests.text ? ` — ${s.tests.text.split('\n')[0].slice(0, 120)}` : ''}`) : '',
    proposal: proposalVisible(s) ? { title: s.proposal!.title, file: s.proposal!.file } : null,
    error: s.error || '',
  };
}

/** The sessions waiting for the user (the "needs you" count). */
export const waitingCount = (all: SessionState[]): number => all.filter((s) => s.waiting && !s.busy).length;

/** A changed file's text before the session, from its current text and the session's diff (empty for a file the session created). */
export function originalText(current: string | null, change: { diff: string; created: boolean }): string {
  if (change.created) return '';
  const file = parseDiff(change.diff)[0];
  if (!file) return current || '';
  return applyHunks(current || '', reverseHunks(file.hunks));
}

/** What a client has seen of a turn: whether it settled, the Agent turn's changed files (sent right after it settles), and the standards check of those changes. */
export interface TurnWatch { mode: SessionMode; settled: boolean; changesSeen: boolean; changed: number; standards: boolean; error: boolean }

/** A new watch for a turn in a mode. */
export const watchTurn = (mode: SessionMode): TurnWatch => ({ mode, settled: false, changesSeen: false, changed: 0, standards: false, error: false });

/** Record one of the chat's events in a turn's watch. */
export function seeEvent(w: TurnWatch, e: AiEventIpc): TurnWatch {
  switch (e.type) {
    case 'settled': return { ...w, settled: true };
    case 'changes': return { ...w, changesSeen: true, changed: e.changes.length };
    case 'standards': return { ...w, standards: true };
    case 'error': return { ...w, error: true };
    default: return w;
  }
}

/** Is the turn over for the client? Plan: once it settles. Agent: once its changed files arrive, and after edits once the standards check reports (unless it is off). An error ends it once settled. */
export function turnOver(w: TurnWatch, standardsOn: boolean): boolean {
  if (!w.settled) return false;
  if (w.mode === 'plan' || w.error) return true;
  if (!w.changesSeen) return false;
  return !w.changed || !standardsOn || w.standards;
}
