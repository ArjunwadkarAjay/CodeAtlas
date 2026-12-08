/*
 * The Code Atlas chat participant: the default agent of VS Code's native chat view, bridged to the engine's AI
 * sessions (pi, or a local CLI over ACP, from codeatlas.aiEngine). Each VS Code chat is one core chat (one agent
 * session per chat, as in the app); its stage, proposal and edits are the core's explicit session state
 * (src/shared/session.ts). The chat's mode picks the session mode: Ask → Plan (read-only, ends with a proposal),
 * Edit / Agent → Agent (edits are snapshotted and revertible); slash commands fix a mode. Events are translated by
 * src/shared/chatbridge.ts: text, thinking, tool calls, the proposal (Review / Intent buttons), the changed files
 * (as links, with Show changes in the native multi-diff and Revert), standards, docs and wiki notes. The model picker's Code Atlas
 * models choose the engine's model. The shell stays refused; Plan stays read-only (both enforced by the engine).
 */
import * as vscode from 'vscode';
import type { Core } from '../core-host';
import type { CodeAtlasIndex } from '../types';
import { DEFAULT_MODEL } from './models';
import { agentScope } from '../store';

/** The shared bridge (compiled engine module shared/chatbridge.js). */
interface Bridge {
  CHAT_COMMANDS: { name: string; mode: 'plan' | 'auto'; description: string }[];
  /** The session mode and agent instruction of a request (slash command or chat mode). */
  chatRequest(command: string | undefined, prompt: string, ctx: { vsMode?: string; files?: string[]; findings?: unknown[] }): { mode: 'plan' | 'auto'; text: string; command?: string };
  /** The chat parts of one core AI event. */
  translate(e: unknown, started: Map<string, unknown>): Part[];
  /** The suggested next requests from a session state. */
  followups(s: unknown): { label: string; prompt: string; command?: string }[];
  /** A changed file's text before the session, from its diff. */
  originalText(current: string | null, change: { diff: string; created: boolean }): string;
  /** A new watch of a turn. */
  watchTurn(mode: 'plan' | 'auto'): TurnWatch;
  /** Record an event in a turn's watch. */
  seeEvent(w: TurnWatch, e: unknown): TurnWatch;
  /** Whether the response may end. */
  turnOver(w: TurnWatch, standardsOn: boolean): boolean;
}
/** What the participant has seen of a turn (chatbridge TurnWatch). */
interface TurnWatch { settled: boolean }
/** A chat part from the bridge: markdown, thinking, a tool step, a proposal card, the changed files, a note, or the cross-repository links the agent suggests. */
type Part =
  | { kind: 'markdown'; text: string }
  | { kind: 'thinking'; text: string }
  | { kind: 'tool'; id: string; name: string; done: boolean; ok: boolean; label: string }
  | { kind: 'proposal'; title: string; file: string; summary: string; changes: number }
  | { kind: 'changes'; files: { file: string; status: string }[] }
  | { kind: 'note'; text: string; level: 'info' | 'warning' }
  | { kind: 'links'; links: { from: string; to: string; relation: string; evidence: string[]; rationale: string }[] }
  | { kind: 'done'; aborted: boolean };
/** A session record as the core keeps it (the fields used here). */
interface Session { chat: string; root: string; mode: 'plan' | 'auto'; stage: string; busy: boolean; waiting: boolean }
/** A changed file of a chat (ai:changes). */
interface FileChange { file: string; diff: string; created: boolean; deleted: boolean }

/** The scheme of a changed file's text before the session (for the diff views). */
export const ORIGINAL_SCHEME = 'codeatlas-original';

/** A core chat id for a VS Code chat (stable per chat; the engine accepts [a-z0-9-]{6,64}). */
export function chatIdOf(vsSession: string): string {
  let h = 0;
  for (let i = 0; i < vsSession.length; i++) h = (Math.imul(h, 31) + vsSession.charCodeAt(i)) | 0;
  const tail = vsSession.toLowerCase().replace(/[^a-z0-9]/g, '').slice(-24);
  return `vs-${(h >>> 0).toString(36)}-${tail || 'chat'}`.slice(0, 64);
}

/** Register the default participant, its follow-ups, the chat's commands (Show changes, Revert, Review proposal) and the original-text provider for diffs. The agent runs on the shown workspace's scope when one is open (else the folder), and restarts when that scope changes. */
export function registerChat(ctx: vscode.ExtensionContext, core: () => Promise<Core>): void {
  /** The mode and scope (repository or workspace) each core chat's agent was started in, so a change of either restarts it. */
  const started = new Map<string, { mode: string; model?: string; scope?: string | null }>();
  /** The last session state per chat (follow-ups read it). */
  const states = new Map<string, Session>();
  /** Original texts of changed files, by chat and file. */
  const originals = new Map<string, string>();
  let bridge: Bridge | undefined;
  /** The bridge module, once the engine runs. */
  const lib = async (c: Core) => (bridge ||= c.lib<Bridge>('shared/chatbridge.js'));
  void core().then((c) => {
    ctx.subscriptions.push(c.on(c.EV.aiSession, (s: Session) => { states.set(s.chat, s); }));
  }, () => undefined);

  const participant = vscode.chat.createChatParticipant('codeatlas.chat', async (request, context, stream, token) => {
    const c = await core();
    const b = await lib(c);
    const root = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
    if (!root) { stream.markdown(vscode.l10n.t('Open a folder first: Code Atlas works on a repository.')); return {}; }
    const req = request as vscode.ChatRequest & { sessionId?: string; sessionResource?: vscode.Uri; modeInstructions2?: { name: string } };
    const chat = chatIdOf(req.sessionResource?.toString() || req.sessionId || String(context.history.length ? context.history[0] : 'chat'));
    // Referenced repository files (#file, drag and drop), and the findings to fix.
    const files = request.references.map((r) => (r.value instanceof vscode.Uri ? r.value : r.value instanceof vscode.Location ? r.value.uri : undefined))
      .filter((u): u is vscode.Uri => !!u && u.fsPath.startsWith(root)).map((u) => vscode.workspace.asRelativePath(u, false));
    let findings: unknown[] = [];
    if (request.command === 'fix') { const idx = await c.call<CodeAtlasIndex | null>('loadCachedIndex', root).catch(() => null); findings = (idx && idx.findings) || []; }
    const { mode, text } = b.chatRequest(request.command, request.prompt, { vsMode: req.modeInstructions2?.name, files, findings });
    const model = request.model && request.model.vendor === 'codeatlas' && request.model.id !== DEFAULT_MODEL ? request.model.id : undefined;

    // The agent of this chat: start it (or restart it in the other mode) only when needed.
    const prev = started.get(chat);
    const scope = agentScope.key;
    if (!prev || prev.mode !== mode || (prev.scope ?? null) !== scope) {
      stream.progress(vscode.l10n.t(mode === 'plan' ? 'Starting the agent in Plan mode…' : 'Starting the agent in Agent mode…'));
      await c.call('aiStart', scope || root, mode, chat, model, 'user');
      started.set(chat, { mode, model, scope });
    } else if (model && prev.model !== model) {
      await c.call('aiSetModel', model, chat).catch(() => undefined);
      started.set(chat, { mode, model, scope });
    }

    // Stream the chat's events until the turn settles (and, after edits, the standards check).
    const turn = new Map<string, unknown>();
    const standardsOn = vscode.workspace.getConfiguration('codeatlas').get<string>('standardsAfterAi', 'ask') !== 'off';
    const done = new Promise<void>((resolve) => {
      let watch = b.watchTurn(mode);
      let waitTimer: ReturnType<typeof setTimeout> | undefined;
      /** Stop following the chat's events. */
      const finish = () => { if (waitTimer) clearTimeout(waitTimer); sub.dispose(); resolve(); };
      const sub = c.on(c.EV.aiEvent, (p: { chat: string; event: { type: string } }) => {
        if (p.chat !== chat) return;
        watch = b.seeEvent(watch, p.event);
        for (const part of b.translate(p.event, turn)) if (part.kind !== 'done') render(stream, part, chat);
        if (b.turnOver(watch, standardsOn)) return finish();
        // After a settled turn, wait at most 20 s for the changed files and the standards check.
        if (watch.settled && !waitTimer) waitTimer = setTimeout(finish, 20000);
      });
      token.onCancellationRequested(() => { void c.call('aiAbort', chat); });
    });
    try {
      await c.call('aiPrompt', text, chat, request.prompt);
    } catch (e) {
      // The agent exited (e.g. the engine stopped it): start it again once.
      if (!/Start the agent/.test(String(e))) throw e;
      await c.call('aiStart', agentScope.key || root, mode, chat, model, 'user');
      await c.call('aiPrompt', text, chat, request.prompt);
    }
    await done;
    return { metadata: { chat } };
  });
  participant.iconPath = new vscode.ThemeIcon('type-hierarchy');
  participant.followupProvider = {
    provideFollowups: async (result) => {
      const chat = (result.metadata as { chat?: string } | undefined)?.chat;
      const s = chat ? states.get(chat) : undefined;
      const b = bridge;
      return b ? b.followups(s).map((f) => ({ prompt: f.prompt, label: f.label, command: f.command })) : [];
    },
  };
  ctx.subscriptions.push(participant);

  /** Render one bridge part on the response stream (proposed parts when the host has them, else markdown / progress); suggested links get a "Review and save links…" button. */
  function render(stream: vscode.ChatResponseStream, part: Part, chat: string): void {
    /** The stream with the proposed parts this participant uses (thinking, warnings, tool invocations). */
    interface Extended {
      /** Show a thinking delta. */
      thinkingProgress?(d: { text: string; id: string }): void;
      /** Show a warning. */
      warning?(m: string): void;
      /** Push a part (a tool invocation). */
      push(p: unknown): void;
    }
    const s = stream as vscode.ChatResponseStream & Extended;
    const api = vscode as unknown as { ChatToolInvocationPart?: new (name: string, id: string, err?: string) => Record<string, unknown> };
    switch (part.kind) {
      case 'markdown': stream.markdown(part.text); break;
      case 'thinking': if (s.thinkingProgress) s.thinkingProgress({ text: part.text, id: `think-${chat}` }); break;
      case 'tool':
        if (api.ChatToolInvocationPart) {
          const t = new api.ChatToolInvocationPart(part.name, part.id);
          Object.assign(t, part.done ? { isComplete: true, isError: !part.ok, pastTenseMessage: part.label, enablePartialUpdate: true } : { invocationMessage: part.label, isComplete: false, isConfirmed: true, enablePartialUpdate: true });
          s.push(t);
        } else if (!part.done) stream.progress(part.label);
        break;
      case 'proposal':
        stream.markdown(`\n\n**${vscode.l10n.t('Proposal')}: ${part.title}** — ${vscode.l10n.t('{0} change(s)', part.changes)}${part.summary ? `\n\n${part.summary}` : ''}\n\n`);
        stream.button({ command: 'codeatlas.chat.reviewProposal', arguments: [part.file], title: vscode.l10n.t('Review proposal') });
        stream.button({ command: 'codeatlas.chat.proposalIntent', arguments: [part.file], title: vscode.l10n.t('Show intent (no code)') });
        break;
      case 'changes':
        // Links, not references: VS Code folds a response that ends with references into its steps.
        stream.markdown(`\n\n${vscode.l10n.t('{0} file(s) changed:', part.files.length)}\n${part.files.map((f) => `- [${f.file}](${vscode.Uri.joinPath(vscode.workspace.workspaceFolders![0].uri, f.file).toString()}) — ${vscode.l10n.t(f.status)}`).join('\n')}\n\n`);
        stream.button({ command: 'codeatlas.chat.showChanges', arguments: [chat], title: vscode.l10n.t('Show changes') });
        stream.button({ command: 'codeatlas.chat.revert', arguments: [chat], title: vscode.l10n.t('Revert all') });
        break;
      case 'links':
        // suggested cross-repo links of a workspace: listed, saved only on the developer's click
        stream.markdown(`\n\n**${vscode.l10n.t('Suggested cross-repo links')}** (${part.links.length})\n${part.links.map((l) => `- **${l.relation}** \`${l.from}\` → \`${l.to}\`${l.rationale ? ` — ${l.rationale}` : ''}${l.evidence.length ? ` _(${l.evidence.join(', ')})_` : ''}`).join('\n')}\n\n`);
        stream.button({ command: 'codeatlas.workspace.saveLinks', arguments: [part.links], title: vscode.l10n.t('Review and save links…') });
        break;
      case 'note':
        if (part.level === 'warning' && s.warning) s.warning(part.text); else stream.markdown(`\n\n> ${part.text}\n`);
        break;
    }
  }

  // The text of a changed file before the session, for the native diff views.
  ctx.subscriptions.push(vscode.workspace.registerTextDocumentContentProvider(ORIGINAL_SCHEME, { provideTextDocumentContent: (u) => originals.get(u.toString()) ?? '' }));

  /** Load a proposal file into the Proposals view and return its id. */
  const loadProposal = async (file: string) => (await vscode.commands.executeCommand<string[]>('codeatlas.proposal.load', vscode.Uri.file(file)))?.[0];
  ctx.subscriptions.push(
    vscode.commands.registerCommand('codeatlas.chat.reviewProposal', async (file: string) => { const id = await loadProposal(file); if (id) await vscode.commands.executeCommand('codeatlas.proposal.show', id); }),
    vscode.commands.registerCommand('codeatlas.chat.proposalIntent', async (file: string) => { const id = await loadProposal(file); if (id) await vscode.commands.executeCommand('codeatlas.proposal.intent', id); }),
    vscode.commands.registerCommand('codeatlas.chat.showChanges', async (chat?: string) => {
      const c = await core(); const b = await lib(c);
      const root = vscode.workspace.workspaceFolders?.[0]?.uri;
      if (!root) return;
      const changes = await c.call<FileChange[]>('aiChanges', chat);
      if (!changes.length) { void vscode.window.showInformationMessage(vscode.l10n.t('The chat changed no files.')); return; }
      const entries: [vscode.Uri, vscode.Uri | undefined, vscode.Uri | undefined][] = [];
      for (const ch of changes) {
        const uri = vscode.Uri.joinPath(root, ch.file);
        const cur = ch.deleted ? null : Buffer.from(await vscode.workspace.fs.readFile(uri).then((x) => x, () => new Uint8Array())).toString('utf8');
        // The original has the file's own path (so the diff is not shown as a rename); the chat goes in the query.
        const orig = vscode.Uri.from({ scheme: ORIGINAL_SCHEME, path: uri.path, query: chat || 'last' });
        try { originals.set(orig.toString(), b.originalText(cur, ch)); } catch { originals.set(orig.toString(), ''); }
        entries.push([uri, ch.created ? undefined : orig, ch.deleted ? undefined : uri]);
      }
      await vscode.commands.executeCommand('vscode.changes', vscode.l10n.t('Code Atlas: changes of this chat'), entries);
    }),
    vscode.commands.registerCommand('codeatlas.chat.revert', async (chat?: string) => {
      const ok = vscode.l10n.t('Revert');
      if (await vscode.window.showWarningMessage(vscode.l10n.t('Revert every file this chat changed to how it was before?'), { modal: true }, ok) !== ok) return;
      const c = await core();
      const reverted = await c.call<string[]>('aiRevert', undefined, chat);
      void vscode.window.showInformationMessage(vscode.l10n.t('Reverted {0} file(s).', (reverted || []).length));
    }),
  );
}
