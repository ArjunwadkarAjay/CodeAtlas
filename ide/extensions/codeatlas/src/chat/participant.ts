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
import { sendToChat, takePending } from './send';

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

/** A finding of the standards check of a chat's edits (the fields the fix prompt uses). */
interface StdFinding { rule: string; severity: string; message: string; note?: string; file: string; line: number }
/** A proposal file as the chat reads it to implement it. */
interface ProposalFile { id: string; title: string; plan?: unknown; changes: { id: string; review?: string }[] }
/** The shared prompts and helpers the after-turn steps use (src/shared/prompts.ts, fromchanges.ts, model.ts). */
interface AfterLib {
  /** Implement accepted changes of a proposal. */
  implementPrompt(p: ProposalFile, accepted: unknown[], applied?: string[]): string;
  /** Fix what a chat's edits added against the standards. */
  standardsFixPrompt(items: StdFinding[], total: number): string;
  /** Write tests for files (set tests up first when the repository has none). */
  writeTestsPrompt(files: string[], o: { setup?: boolean; changed?: boolean }): string;
}

/** Automatic standards fixes in a row before the decision is left to the developer. */
const MAX_STD_ROUNDS = 2;
/** Code files a test can cover. */
const CODE_FILE = /\.(m|c)?[jt]sx?$|\.(py|go|java|kt|cs|rb|rs|php|swift|scala)$/;
/** Automatic standards rounds per chat (reset when the developer writes). */
const stdRounds = new Map<string, number>();
/** Move a chat's session state (the Flow view's stages, as the app's flowstate.set): the stage, a note, and whether it waits for the developer. */
async function setStage(c: Core, chat: string, stage: string, note: string, waiting = false): Promise<void> {
  await c.call('aiSessionSet', chat, stage, note, waiting).catch(() => null);
}

/** The standards findings each chat's last edits added, waiting for Fix or Ignore. */
const stdPending = new Map<string, StdFinding[]>();
/** Chats already offered tests (offered once per chat). */
const testsOffered = new Set<string>();

/** Read a proposal file the agent wrote (null when it is gone or not JSON). */
async function readProposal(file: string): Promise<ProposalFile | null> {
  try { return JSON.parse(Buffer.from(await vscode.workspace.fs.readFile(vscode.Uri.file(file))).toString('utf8')) as ProposalFile; } catch { return null; }
}
/** The prompt that implements a proposal's changes that are not rejected. */
function implementPromptOf(c: Core, p: ProposalFile): string {
  return c.lib<AfterLib>('shared/prompts.js').implementPrompt(p, p.changes.filter((x) => x.review !== 'rejected'));
}
/** The prompt that fixes the standards findings of a chat's edits. */
function standardsPromptOf(c: Core, items: StdFinding[]): string {
  return c.lib<AfterLib>('shared/prompts.js').standardsFixPrompt(items.slice(0, 40), items.length);
}

/**
 * After an Agent turn: the standards card when findings are left (Fix as per standards / Ignore, or a note that the
 * automatic rounds are used up), Show as proposal (at once where changes are made change first), and once per chat
 * the offer to add tests for the code files just changed (or to set tests up in a repository without tests).
 */
async function afterEdits(c: Core, stream: vscode.ChatResponseStream, chat: string, r: { changes: { file: string; status: string }[]; standards?: { findings: StdFinding[]; autofix: boolean } }, flow: string): Promise<void> {
  const left = r.standards?.findings || [];
  if (left.length) {
    stdPending.set(chat, left);
    if (r.standards!.autofix) stream.markdown(`\n\n${vscode.l10n.t('{0} finding(s) are left after {1} automatic rounds: the decision is yours.', left.length, MAX_STD_ROUNDS)}\n\n`);
    stream.button({ command: 'codeatlas.chat.fixStandards', arguments: [chat], title: vscode.l10n.t('Fix as per standards') });
    stream.button({ command: 'codeatlas.chat.ignoreStandards', arguments: [chat], title: vscode.l10n.t('Ignore') });
  }
  if (!r.changes.length) return;
  if (flow === 'change-first') await vscode.commands.executeCommand('codeatlas.chat.showAsProposal', chat, true);
  else stream.button({ command: 'codeatlas.chat.showAsProposal', arguments: [chat], title: vscode.l10n.t('Show as proposal') });
  /** Is a path a test file (src/shared/model.ts isTestPath)? */
  const isTest = c.lib<{ isTestPath(p: string): boolean }>('shared/model.js').isTestPath;
  const code = r.changes.filter((f) => f.status !== 'deleted' && !isTest(f.file) && CODE_FILE.test(f.file)).map((f) => f.file);
  if (!code.length || testsOffered.has(chat)) return;
  testsOffered.add(chat);
  const root = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
  const idx = root ? await c.call<CodeAtlasIndex | null>('loadCachedIndex', root).catch(() => null) : null;
  const hasTests = !!idx && idx.nodes.some((n) => (n as { test?: boolean }).test && n.kind === 'file');
  stream.markdown(`\n\n${hasTests ? vscode.l10n.t('Add tests for the {0} file(s) just changed?', code.length) : vscode.l10n.t('This repository has no tests yet. Set them up and test the code just changed?')}\n\n`);
  stream.button({ command: 'codeatlas.chat.addTests', arguments: [code, !hasTests], title: hasTests ? vscode.l10n.t('Add tests') : vscode.l10n.t('Set up tests') });
}

/** The scheme of a changed file's text before the session (for the diff views). */
export const ORIGINAL_SCHEME = 'codeatlas-original';

/** A core chat id for a VS Code chat (stable per chat; the engine accepts [a-z0-9-]{6,64}). */
export function chatIdOf(vsSession: string): string {
  let h = 0;
  for (let i = 0; i < vsSession.length; i++) h = (Math.imul(h, 31) + vsSession.charCodeAt(i)) | 0;
  const tail = vsSession.toLowerCase().replace(/[^a-z0-9]/g, '').slice(-24);
  return `vs-${(h >>> 0).toString(36)}-${tail || 'chat'}`.slice(0, 64);
}

/** Register the default participant, its follow-ups, the chat's commands (Show changes, Revert, Review / Apply / Implement the proposal, Fix as per standards, Ignore, Add tests, Show as proposal, Use the built-in engine) and the original-text provider for diffs. A turn follows "How changes are made" (plan first waits for the review; plan, then implement goes on in Agent mode; change first starts in Agent mode and shows the edits as a proposal) and "After AI edits" (ask, or fix up to 2 rounds); a proposal's tree and buttons come after the turn's last step. The agent runs on the shown workspace's scope when one is open (else the folder), and restarts when that scope changes. Apply and Implement from the chat move the chat's Flow stage (ai:sessionSet); Ignore moves a chat in Verify to Commit. */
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
    const cfg = vscode.workspace.getConfiguration('codeatlas');
    const flow = cfg.get<string>('proposalFlow', 'plan-first');
    // A button's request (Implement with AI, Fix as per standards, Add tests…) carries its full instruction; anything the developer types starts the standards rounds again.
    const given = takePending(request.prompt);
    if (!given) stdRounds.delete(chat);
    // Referenced repository files (#file, drag and drop), and the findings to fix.
    const files = request.references.map((r) => (r.value instanceof vscode.Uri ? r.value : r.value instanceof vscode.Location ? r.value.uri : undefined))
      .filter((u): u is vscode.Uri => !!u && u.fsPath.startsWith(root)).map((u) => vscode.workspace.asRelativePath(u, false));
    let findings: unknown[] = [];
    if (request.command === 'fix') { const idx = await c.call<CodeAtlasIndex | null>('loadCachedIndex', root).catch(() => null); findings = (idx && idx.findings) || []; }
    const asked = b.chatRequest(request.command, request.prompt, { vsMode: req.modeInstructions2?.name, files, findings });
    // A new chat starts in Plan mode, or in Agent mode where changes are made change first (a host without chat modes).
    const first = given ? given.mode : !request.command && !req.modeInstructions2 && flow === 'change-first' ? 'auto' : asked.mode;
    const model = request.model && request.model.vendor === 'codeatlas' && request.model.id !== DEFAULT_MODEL ? request.model.id : undefined;
    const standardsOn = cfg.get<string>('standardsAfterAi', 'ask') !== 'off';

    /** What one turn produced: its proposal card, changed files and the standards check of its edits. */
    interface TurnResult { proposal?: Extract<Part, { kind: 'proposal' }>; changes: { file: string; status: string }[]; standards?: { findings: StdFinding[]; autofix: boolean } }
    /** Run one turn of this chat in a mode (starting or restarting its agent only when needed) and stream it. */
    const turnOnce = async (mode: 'plan' | 'auto', text: string, label: string): Promise<TurnResult> => {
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
      const result: TurnResult = { changes: [] };
      // Stream the chat's events until the turn settles (and, after edits, the standards check).
      const turn = new Map<string, unknown>();
      const done = new Promise<void>((resolve) => {
        let watch = b.watchTurn(mode);
        let waitTimer: ReturnType<typeof setTimeout> | undefined;
        /** Stop following the chat's events. */
        const finish = () => { if (waitTimer) clearTimeout(waitTimer); sub.dispose(); resolve(); };
        const sub = c.on(c.EV.aiEvent, (p: { chat: string; event: { type: string; result?: { findings: StdFinding[] }; autofix?: boolean } }) => {
          if (p.chat !== chat) return;
          watch = b.seeEvent(watch, p.event);
          if (p.event.type === 'standards' && p.event.result) result.standards = { findings: p.event.result.findings || [], autofix: !!p.event.autofix };
          for (const part of b.translate(p.event, turn)) {
            if (part.kind === 'done') continue;
            if (part.kind === 'proposal') result.proposal = part;
            if (part.kind === 'changes') result.changes = part.files;
            render(stream, part, chat);
          }
          if (b.turnOver(watch, standardsOn)) return finish();
          // After a settled turn, wait at most 20 s for the changed files and the standards check.
          if (watch.settled && !waitTimer) waitTimer = setTimeout(finish, 20000);
        });
        token.onCancellationRequested(() => { void c.call('aiAbort', chat); });
      });
      try {
        await c.call('aiPrompt', text, chat, label);
      } catch (e) {
        // The agent exited (e.g. the engine stopped it): start it again once.
        if (!/Start the agent/.test(String(e))) throw e;
        await c.call('aiStart', agentScope.key || root, mode, chat, model, 'user');
        await c.call('aiPrompt', text, chat, label);
      }
      await done;
      return result;
    };

    let mode: 'plan' | 'auto' = first;
    let r: TurnResult;
    try { r = await turnOnce(mode, given ? given.text : asked.text, request.prompt); }
    catch (e) {
      // A local CLI that is missing or signed out: say how to fix it, and offer the built-in engine with an API key.
      const msg = e instanceof Error ? e.message : String(e);
      if (!/not installed|sign in/i.test(msg) || cfg.get<string>('aiEngine', 'pi') === 'pi') throw e;
      stream.markdown(`${msg}\n\n`);
      stream.button({ command: 'codeatlas.chat.useBuiltIn', title: vscode.l10n.t('Use the built-in engine (API key)') });
      return { metadata: { chat } };
    }
    // The proposal as a compact file-tree diff (+ new, - removed, ~ changed, → links), then its buttons: all after the turn's last step, so VS Code does not fold them into the steps
    /** Show the proposal's tree and its Review / Intent buttons (and, when the chat waits, Apply and Implement with AI). The buttons carry the chat, so Apply and Implement move its stage. */
    const proposalCard = async (file: string, waiting: boolean) => {
      const p = await readProposal(file);
      const idx = p ? await c.call<CodeAtlasIndex | null>('loadCachedIndex', root).catch(() => null) : null;
      const nodes = new Map((idx?.nodes || []).map((n) => [n.id, n]));
      /** The proposal as a compact file-tree diff (src/shared/changeview.ts proposalTree). */
      const tree = p ? c.lib<{ proposalTree(p: unknown, get: (id: string) => unknown): string[] }>('shared/changeview.js').proposalTree(p, (id) => nodes.get(id)) : [];
      if (waiting) stream.markdown(`\n\n${vscode.l10n.t('Plan — waiting for your review · your turn.')}\n\n`);
      if (tree.length) stream.markdown(`\n\n\`\`\`diff\n${tree.join('\n')}\n\`\`\`\n`);
      stream.button({ command: 'codeatlas.chat.reviewProposal', arguments: [file], title: vscode.l10n.t('Review proposal') });
      stream.button({ command: 'codeatlas.chat.proposalIntent', arguments: [file], title: vscode.l10n.t('Show intent (no code)') });
      if (waiting) {
        stream.button({ command: 'codeatlas.chat.applyProposal', arguments: [file, chat], title: vscode.l10n.t('Apply (no AI)') });
        stream.button({ command: 'codeatlas.chat.implementProposal', arguments: [file, chat], title: vscode.l10n.t('Implement with AI') });
      }
    };
    // Plan, then implement: the plan's accepted changes are implemented in this chat at once (only after a planning turn, so it never loops).
    if (mode === 'plan' && r.proposal && flow === 'plan-continue' && !token.isCancellationRequested) {
      const file = r.proposal.file;
      const p = await readProposal(file);
      if (p) {
        stream.markdown(`\n\n${vscode.l10n.t('Plan ready — implementing it now without waiting (Settings ▸ How changes are made).')}\n\n`);
        await setStage(c, chat, 'implement', vscode.l10n.t('Plan ready — implementing without waiting'));
        mode = 'auto';
        r = await turnOnce(mode, implementPromptOf(c, p), vscode.l10n.t('Implement "{0}"', p.title));
      }
      await proposalCard(file, false);
    } else if (mode === 'plan' && r.proposal) {
      // Plan first: the chat waits for the review; Apply writes the code as written, Implement with AI continues here in Agent mode.
      await setStage(c, chat, 'plan', vscode.l10n.t('Plan ready — waiting for your review'), true);
      await proposalCard(r.proposal.file, true);
    }
    // Check and fix automatically: the same chat fixes what its edits added, up to 2 rounds in a row (reset when the developer writes).
    while (mode === 'auto' && r.standards && r.standards.findings.length && r.standards.autofix && (stdRounds.get(chat) || 0) < MAX_STD_ROUNDS && !token.isCancellationRequested) {
      const round = (stdRounds.get(chat) || 0) + 1;
      stdRounds.set(chat, round);
      stream.markdown(`\n\n${vscode.l10n.t('Fixing {0} finding(s) against your standards (automatic, round {1}).', r.standards.findings.length, round)}\n\n`);
      r = await turnOnce('auto', standardsPromptOf(c, r.standards.findings), vscode.l10n.t('Fix the findings against the standards (round {0})', round));
    }
    if (mode === 'auto') await afterEdits(c, stream, chat, r, flow);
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

  /** Render one bridge part on the response stream (proposed parts when the host has them, else markdown / progress); a proposal's buttons come after the turn, suggested links get a "Review and save links…" button. */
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
        break; // its buttons come after the turn (VS Code folds what is above the last step into the steps)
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
    vscode.commands.registerCommand('codeatlas.chat.useBuiltIn', async () => {
      await vscode.workspace.getConfiguration('codeatlas').update('aiEngine', 'pi', vscode.ConfigurationTarget.Global);
      await vscode.commands.executeCommand('codeatlas.set.ai');
    }),
    vscode.commands.registerCommand('codeatlas.chat.applyProposal', async (file: string, chat?: string) => {
      const id = await loadProposal(file); if (!id) return;
      if (chat) await setStage(await core(), chat, 'implement', vscode.l10n.t('Applying the proposal (no AI)'));
      await vscode.commands.executeCommand('codeatlas.proposal.apply', id);
    }),
    vscode.commands.registerCommand('codeatlas.chat.implementProposal', async (file: string, chat?: string) => {
      const id = await loadProposal(file); if (!id) return;
      if (chat) await setStage(await core(), chat, 'implement', vscode.l10n.t('Implementing the reviewed plan'));
      await vscode.commands.executeCommand('codeatlas.proposal.implement', id);
    }),
    vscode.commands.registerCommand('codeatlas.chat.fixStandards', async (chat: string) => {
      const items = stdPending.get(chat); if (!items) return;
      stdPending.delete(chat);
      await sendToChat(vscode.l10n.t('Fix as per standards'), standardsPromptOf(await core(), items), 'auto');
    }),
    vscode.commands.registerCommand('codeatlas.chat.ignoreStandards', async (chat: string) => {
      stdPending.delete(chat); vscode.window.setStatusBarMessage(vscode.l10n.t('Code Atlas: findings ignored'), 3000);
      const c = await core();
      const st = (await c.call<Session[]>('aiSessions').catch(() => [] as Session[])).find((x) => x.chat === chat);
      if (st && st.stage === 'verify') await setStage(c, chat, 'commit', vscode.l10n.t('Findings ignored — ready to commit'));
    }),
    vscode.commands.registerCommand('codeatlas.chat.addTests', async (files: string[], setup: boolean) => {
      const c = await core();
      await sendToChat(setup ? vscode.l10n.t('Set up tests and test the changed files') : vscode.l10n.t('Add tests for the changed files'), c.lib<AfterLib>('shared/prompts.js').writeTestsPrompt(files, { setup, changed: true }), 'auto');
    }),
    vscode.commands.registerCommand('codeatlas.chat.showAsProposal', async (chat: string, quiet = false) => {
      const c = await core();
      const root = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
      const idx = root ? await c.call<CodeAtlasIndex | null>('loadCachedIndex', root).catch(() => null) : null;
      const changes = await c.call<FileChange[]>('aiChanges', chat).catch(() => [] as FileChange[]);
      if (!idx || !changes.length) { if (!quiet) void vscode.window.showInformationMessage(vscode.l10n.t('No changes to show.')); return; }
      /** The chat's edits as a proposal: add / update / delete per symbol and new links (src/shared/fromchanges.ts). */
      const p = c.lib<{ proposalFromChanges(f: FileChange[], n: unknown[], e: unknown[], o: { title: string; source: string }): { changes: unknown[] } }>('shared/fromchanges.js')
        .proposalFromChanges(changes, idx.nodes, idx.edges, { title: vscode.l10n.t('Changes by the assistant'), source: 'assistant' });
      if (!p.changes.length) { if (!quiet) void vscode.window.showInformationMessage(vscode.l10n.t('The changes touch no symbols the graph knows.')); return; }
      await vscode.commands.executeCommand('codeatlas.proposal.add', p);
    }),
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
