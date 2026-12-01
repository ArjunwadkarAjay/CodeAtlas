/*
 * Saved AI chats, one append-only JSON-lines file per chat (like Claude Code keeps
 * its sessions): <userData>/chats/<hash of the repository>/<chat id>.jsonl.
 * Each line is one entry — the chat's meta, a user or assistant message, a tool
 * call, a note — so a chat can be listed, reopened, continued and deleted.
 * Nothing is written into the repository.
 */
import * as fs from 'fs';
import * as path from 'path';
import * as crypto from 'crypto';

/** One saved line of a chat (including the result of a standards check after an Agent run). */
export interface ChatEntry {
  t: 'meta' | 'user' | 'assistant' | 'tool' | 'note' | 'error' | 'proposal' | 'changes' | 'standards';
  at: string;
  text?: string;
  /** meta: */ mode?: string; engine?: string; model?: string; root?: string; title?: string;
  /** tool: */ name?: string; args?: string; ok?: boolean;
}
/** A chat as the history list shows it. */
export interface ChatSummary { id: string; title: string; updated: string; created: string; messages: number; engine?: string; mode?: string; model?: string }

/** Folder of a repository's chats. */
export function chatDir(base: string, root: string): string {
  return path.join(base, 'chats', crypto.createHash('sha1').update(path.resolve(root)).digest('hex').slice(0, 16));
}
/** Return the id when it is a safe chat id; throw otherwise. */
const safeId = (id: string) => { if (!/^[a-z0-9-]{6,64}$/i.test(id)) throw new Error('Bad chat id'); return id; };
/** The JSON-lines file of one chat. */
const fileOf = (base: string, root: string, id: string) => path.join(chatDir(base, root), `${safeId(id)}.jsonl`);

/** A new chat id: time-ordered and unique. */
export function newChatId(): string { return `${Date.now().toString(36)}-${crypto.randomBytes(4).toString('hex')}`; }

/** Append entries to a chat (creating it). */
export function appendChat(base: string, root: string, id: string, entries: Omit<ChatEntry, 'at'>[]): void {
  if (!entries.length) return;
  const f = fileOf(base, root, id);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  const at = new Date().toISOString();
  fs.appendFileSync(f, entries.map((e) => JSON.stringify({ at, ...e })).join('\n') + '\n');
}

/** Every entry of a chat (bad lines skipped). */
export function loadChat(base: string, root: string, id: string): ChatEntry[] {
  const file = fileOf(base, root, id); // rejects a bad id
  let text = '';
  try { text = fs.readFileSync(file, 'utf8'); } catch { return []; }
  const out: ChatEntry[] = [];
  for (const line of text.split('\n')) { if (!line.trim()) continue; try { out.push(JSON.parse(line) as ChatEntry); } catch { /* skip */ } }
  return out;
}

/** The repository's chats, newest first. */
export function listChats(base: string, root: string): ChatSummary[] {
  const dir = chatDir(base, root);
  let files: string[] = [];
  try { files = fs.readdirSync(dir).filter((f) => f.endsWith('.jsonl')); } catch { return []; }
  const out: ChatSummary[] = [];
  for (const f of files) {
    const id = f.slice(0, -6);
    let entries: ChatEntry[];
    try { entries = loadChat(base, root, id); } catch { continue; }
    if (!entries.length) continue;
    const meta = [...entries].reverse().find((e) => e.t === 'meta') || entries[0];
    const named = [...entries].reverse().find((e) => e.t === 'meta' && e.title);
    const first = entries.find((e) => e.t === 'user');
    out.push({
      id, title: (named && named.title) || (first && first.text ? first.text.replace(/\s+/g, ' ').slice(0, 80) : 'New chat'),
      created: entries[0].at, updated: entries[entries.length - 1].at,
      messages: entries.filter((e) => e.t === 'user' || e.t === 'assistant').length,
      engine: meta.engine, mode: meta.mode, model: meta.model,
    });
  }
  return out.sort((a, b) => b.updated.localeCompare(a.updated));
}

/** Delete a chat. */
export function deleteChat(base: string, root: string, id: string): void { fs.rmSync(fileOf(base, root, id), { force: true }); }

/**
 * The earlier conversation as context for an agent that starts fresh on an old
 * chat: the last user / assistant messages, newest kept, capped in size.
 */
export function chatContext(entries: ChatEntry[], maxChars = 12000): string {
  const msgs = entries.filter((e) => (e.t === 'user' || e.t === 'assistant') && e.text);
  const lines: string[] = [];
  let size = 0;
  for (let i = msgs.length - 1; i >= 0 && size < maxChars; i--) {
    const m = msgs[i];
    const text = String(m.text).slice(0, 3000);
    lines.unshift(`${m.t === 'user' ? 'User' : 'Assistant'}: ${text}`);
    size += text.length;
  }
  return lines.length ? `[Earlier in this conversation]\n${lines.join('\n\n')}\n[End of earlier conversation]\n\n` : '';
}
