/*
 * Where each chat (code session) is in the AI SDLC loop, as explicit state kept by the core service, so every shell (the
 * Electron app, the IDE, `codeatlas serve`) shows the same thing instead of guessing it from the UI. One record per chat:
 * its mode, stage, a short note, whether it waits for the user, the stages it passed, the files it touched, its recent
 * tool calls, its last test run and its proposal. The record moves only on the chat's events (`reduce`) and on explicit
 * user actions (`begin`, `setStage`, `switchMode`); a mode never changes by itself.
 *
 * Rules kept here (ROADMAP "Flow and chat sessions"):
 *   - in Plan mode the proposal is shown only once the planning turn settles (`proposalVisible`);
 *   - without a proposal the session is a code session (`flowKind`), never an empty proposal;
 *   - only Agent (auto) sessions edit; their edits become a proposal for review in the client;
 *   - switching Plan → Agent needs the user (or their "plan, then implement" setting).
 */
import type { AiEventIpc } from './ipc.js';

/** The stages of the loop, in order (Commit closes back to Understand for the next change). */
export const STAGE_IDS = ['understand', 'ask', 'plan', 'implement', 'test', 'verify', 'document', 'commit'] as const;
/** A stage of the loop. */
export type Stage = typeof STAGE_IDS[number];
/** Plan (read-only, proposals) or Agent (edits). */
export type SessionMode = 'plan' | 'auto';
/** Who switched a session's mode: the user, or their "plan, then implement" setting. */
export type SwitchReason = 'user' | 'setting';

/** One tool call of the session (most recent last). */
export interface SessionTool { id: string; name: string; status: 'running' | 'ok' | 'error' }

/** A chat's state. `note` is English with `{n}`-style values already filled in; `noteKey` / `params` let a client translate it. */
export interface SessionState {
  chat: string;
  /** repository key (root or workspace:<name>) */
  root: string;
  mode: SessionMode;
  stage: Stage;
  note: string;
  noteKey: string;
  params?: Record<string, string | number>;
  waiting: boolean;
  /** stages passed in this round */
  visited: Stage[];
  /** whether the assistant is working on a turn */
  busy: boolean;
  /** files the session changed (Agent mode) */
  touched: string[];
  /** the last tool calls (at most 20) */
  tools: SessionTool[];
  /** the last test run: running, or its result text */
  tests: { state: 'running' | 'passed' | 'failed'; text?: string } | null;
  /** the proposal of this round: its file and whether the planning turn has settled */
  proposal: { file: string; title: string; settled: boolean } | null;
  /** the worktree a remote task runs in, if any */
  worktree?: string;
  /** set when the session stopped with an error */
  error?: string;
  updated: number;
}

/** Fill `{name}` values into an English note. */
const fill = (key: string, params?: Record<string, string | number>) => key.replace(/\{(\w+)\}/g, (m, k: string) => (params && params[k] !== undefined ? String(params[k]) : m));

/** A new session record. */
export function newSession(chat: string, root: string, mode: SessionMode, now = Date.now()): SessionState {
  return { chat, root, mode, stage: 'ask', note: '', noteKey: '', waiting: false, visited: [], busy: false, touched: [], tools: [], tests: null, proposal: null, updated: now };
}

/** Move to a stage with a note (and values), waiting for the user or not; stages before it in the loop count as passed. */
export function setStage(s: SessionState, stage: Stage, noteKey = '', waiting = false, params?: Record<string, string | number>, now = Date.now()): SessionState {
  const i = STAGE_IDS.indexOf(stage), j = STAGE_IDS.indexOf(s.stage);
  const visited = j >= 0 && j < i && !s.visited.includes(s.stage) ? [...s.visited, s.stage] : s.visited;
  return { ...s, stage, noteKey, params, note: fill(noteKey, params), waiting, visited, updated: now };
}

/** Mark stages as passed without moving. */
export function pass(s: SessionState, ...ids: Stage[]): SessionState {
  const visited = [...s.visited];
  for (const id of ids) if (id !== s.stage && !visited.includes(id)) visited.push(id);
  return { ...s, visited };
}

/** The user sent a request: a new round after an answer or a ready-to-commit round, at Plan (Plan mode) or Implement (Agent mode). Ask (and Understand, when the behaviour docs were read) count as passed. */
export function begin(s: SessionState, opts: { understood?: boolean } = {}, now = Date.now()): SessionState {
  const fresh = !s.waiting && (s.stage === 'commit' || s.stage === 'ask');
  let next: SessionState = fresh ? { ...s, visited: [], touched: [], tests: null, proposal: null, error: undefined } : { ...s, error: undefined };
  next = setStage(next, s.mode === 'plan' ? 'plan' : 'implement', s.mode === 'plan' ? 'The assistant is planning…' : 'The assistant is making the change…', false, undefined, now);
  next = pass(next, 'ask', ...(opts.understood ? ['understand' as Stage] : []));
  return { ...next, busy: true };
}

/** Switch Plan ↔ Agent. Only the user (or their "plan, then implement" setting) may switch; anything else keeps the mode. */
export function switchMode(s: SessionState, to: SessionMode, reason: SwitchReason | undefined): SessionState {
  if (reason !== 'user' && reason !== 'setting') return s;
  return s.mode === to ? s : { ...s, mode: to };
}

/** Does the reply ask the user questions first ("Q1: …")? */
export const asksQuestions = (text: string): boolean => /^\s*Q\s*\d*[:.)]/im.test(text);

/** Move a session on one of its chat's events. Proposals wait for the planning turn to settle in Plan mode; a settled turn with edits is ready to commit, without edits or a proposal it answered. */
export function reduce(s: SessionState, e: AiEventIpc, now = Date.now()): SessionState {
  switch (e.type) {
    case 'status':
      if (e.state === 'running') return { ...s, busy: true, updated: now };
      if (e.state === 'exited') return { ...s, busy: false, updated: now };
      return s;
    case 'tool_start': {
      const tools = [...s.tools, { id: e.id, name: e.name, status: 'running' as const }].slice(-20);
      const next = { ...s, tools, updated: now };
      return /run_tests/.test(e.name) ? { ...setStage(next, 'test', 'Running the affected tests', false, undefined, now), tests: { state: 'running' } } : next;
    }
    case 'tool_end': {
      const tools = s.tools.map((t) => (t.id === e.id ? { ...t, status: e.isError ? 'error' as const : 'ok' as const } : t));
      const tests = /run_tests/.test(e.name) ? { state: e.isError || /\bfail(ed|ing|ures?)?\b/i.test(e.text) && !/\b0 fail/i.test(e.text) ? 'failed' as const : 'passed' as const, text: e.text.slice(0, 400) } : s.tests;
      return { ...s, tools, tests, updated: now };
    }
    case 'message_end':
      return asksQuestions(e.text || '') ? setStage(s, 'ask', 'Waiting for your answers', true, undefined, now) : s;
    case 'proposal': {
      const title = String((e.data as { title?: string } | null)?.title || 'Proposal');
      const proposal = { file: e.file, title, settled: !s.busy || s.mode !== 'plan' };
      return { ...s, proposal, updated: now };
    }
    case 'changes': {
      if (!e.changes.length) return s;
      const touched = [...new Set([...s.touched, ...e.changes.map((c) => c.file)])];
      return setStage({ ...s, touched }, 'implement', '{n} file(s) changed', false, { n: touched.length }, now);
    }
    case 'standards': {
      const n = e.result.findings.length;
      if (n) return setStage(s, 'verify', e.autofix ? '{n} finding(s) against your standards — fixing' : '{n} finding(s) — fix or ignore', !e.autofix, { n }, now);
      return s.busy ? s : setStage(s, 'commit', 'Meets your standards — ready to commit', false, undefined, now);
    }
    case 'docs': {
      const n = e.result.counts['docs-required'] || 0;
      return n ? setStage(s, 'document', '{n} symbol(s) need their docs updated', false, { n }, now) : s;
    }
    case 'wiki': {
      const n = e.pages.length + e.behaviour.length;
      return n ? setStage(s, 'document', '{n} doc(s) describe the changed code', false, { n }, now) : s;
    }
    case 'error':
      return { ...setStage(s, s.stage, 'Stopped with an error', true, undefined, now), busy: false, error: e.message };
    case 'settled': {
      let next: SessionState = { ...s, busy: false, updated: now };
      if (next.proposal && !next.proposal.settled) next = { ...next, proposal: { ...next.proposal, settled: true } };
      if (next.waiting) return next;
      if (next.proposal && next.mode === 'plan') return setStage(next, 'plan', 'Plan ready — waiting for your review', true, undefined, now);
      if (next.touched.length) return setStage(next, 'commit', 'Ready to commit — review the changes in Source control', false, undefined, now);
      if (next.stage === 'plan' || next.stage === 'implement') return setStage(next, 'ask', 'Answered — nothing changed', false, undefined, now);
      return next;
    }
    default:
      return s;
  }
}

/** Should a client show the session's proposal now? In Plan mode only once the planning turn settled. */
export const proposalVisible = (s: SessionState): boolean => !!s.proposal && (s.mode !== 'plan' || s.proposal.settled);

/** What the Flow shows for a session: its proposal (once visible), else the code session (edits, checks, tests). */
export const flowKind = (s: SessionState): 'proposal' | 'code' => (proposalVisible(s) ? 'proposal' : 'code');
