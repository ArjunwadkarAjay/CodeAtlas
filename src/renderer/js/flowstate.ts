/*
 * Code Atlas renderer — where each chat is in the AI SDLC loop (understand → ask → plan → implement → test → verify →
 * document → commit → next change). One record per chat: the current stage, a short note ("waiting for your review"),
 * whether it waits for the user, and the stages it went through. The chat's loop strip and the Flow view read it;
 * ai.ts moves it on the chat's events. Every change dispatches `atlas:flow` ({ chat, stage, note, waiting }).
 */
import type { IconName } from './icons.js';

/** A stage of the loop. */
export interface StageInfo { id: StageId; ic: IconName; title: string }
/** The ids of the stages, in loop order. */
export type StageId = 'understand' | 'ask' | 'plan' | 'implement' | 'test' | 'verify' | 'document' | 'commit';
/** The loop, in order (Commit closes back to Understand for the next change). */
export const STAGES: StageInfo[] = [
  { id: 'understand', ic: 'book', title: 'Understand' },
  { id: 'ask', ic: 'chat', title: 'Ask' },
  { id: 'plan', ic: 'list', title: 'Plan' },
  { id: 'implement', ic: 'edit', title: 'Implement' },
  { id: 'test', ic: 'check2', title: 'Test' },
  { id: 'verify', ic: 'shield', title: 'Verify' },
  { id: 'document', ic: 'book', title: 'Document' },
  { id: 'commit', ic: 'commit', title: 'Commit' },
];

/** Where one chat is in the loop. */
export interface ChatStage { stage: StageId; note: string; waiting: boolean; visited: Set<StageId> }

const byChat = new Map<string, ChatStage>();
/** The key of a chat (a chat not started yet is ''). */
const key = (chat: string | null | undefined) => chat || '';

/** Move a chat to a stage (with a short note; `waiting` when it waits for the user) and tell the views. */
export function set(chat: string | null | undefined, stage: StageId, note = '', waiting = false): void {
  const k = key(chat);
  const cur = byChat.get(k) || { stage, note, waiting, visited: new Set<StageId>() };
  // stages before the new one in this round count as passed
  const i = STAGES.findIndex((s) => s.id === stage), j = STAGES.findIndex((s) => s.id === cur.stage);
  if (byChat.has(k) && j >= 0 && j < i) cur.visited.add(cur.stage);
  Object.assign(cur, { stage, note, waiting });
  byChat.set(k, cur);
  window.dispatchEvent(new CustomEvent('atlas:flow', { detail: { chat: k, stage, note, waiting } }));
}

/** Where a chat is (null when it has not asked for anything yet). */
export const of = (chat: string | null | undefined): ChatStage | null => byChat.get(key(chat)) || null;

/** Mark stages as passed in a chat's current round (without moving it). */
export function pass(chat: string | null | undefined, ...ids: StageId[]): void {
  const c = byChat.get(key(chat));
  if (!c) return;
  for (const id of ids) if (id !== c.stage) c.visited.add(id);
  window.dispatchEvent(new CustomEvent('atlas:flow', { detail: { chat: key(chat), stage: c.stage, note: c.note, waiting: c.waiting } }));
}

/** Every chat with a stage (key '' is a chat not started yet). */
export const all = (): [string, ChatStage][] => [...byChat.entries()];

/** Start a new round for a chat (a new request): forget the stages it passed. */
export function restart(chat: string | null | undefined): void { const c = byChat.get(key(chat)); if (c) c.visited.clear(); }

/** A chat that was not started yet got its id: keep its stage under the id. */
export function rename(from: string | null | undefined, to: string): void {
  const c = byChat.get(key(from));
  if (c && key(from) !== to) { byChat.delete(key(from)); byChat.set(to, c); }
}
