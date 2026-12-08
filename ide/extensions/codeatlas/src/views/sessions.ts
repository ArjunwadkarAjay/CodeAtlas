/*
 * The Sessions view: remote tasks on `codeatlas serve` servers (src/cli/serve.ts), through the shared client
 * (src/cli/remote.ts). Attach a server with its URL and one-time pairing token (the session token is kept in
 * SecretStorage only); each server shows its paired clients and session expiry and lists its tasks with their stage, note and changed files; tasks started by a
 * webhook are flagged "needs review" and counted in the view's badge with the tasks waiting for you. Review opens the
 * task's changes against this checkout in VS Code's multi-diff; Apply (after a confirmation) and Revert run
 * `git apply` three-way through the engine's git module; a Plan task's proposal loads into the Proposals view.
 */
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';
import type { AtlasStore } from '../store';

/** A paired server (src/cli/remote.ts Remote). */
interface Remote { url: string; token: string; expires: number; client: { id: string; name: string } }
/** A remote task with its session state (the fields shown). */
interface Task {
  id: string; prompt: string; mode: 'plan' | 'auto'; status: string; needsReview: boolean; error?: string;
  source: { kind: string; by: string; provider?: string; ref?: string; title?: string; url?: string };
  state: { stage: string; note: string; waiting: boolean; busy: boolean; touched: string[]; proposal: { title: string; settled: boolean } | null } | null;
}
/** The client class of src/cli/remote.ts (tasks, the paired clients, detach). */
interface ClientApi {
  /** The tasks with their session state. */
  tasks(): Promise<Task[]>;
  /** Start a task. */
  start(prompt: string, mode: 'plan' | 'auto'): Promise<Task>;
  /** A task's patch. */
  diff(id: string): Promise<{ patch: string; files: string[] }>;
  /** A Plan task's proposal. */
  proposal(id: string): Promise<unknown>;
  /** Stop a task's agent. */
  stop(id: string): Promise<unknown>;
  /** Mark a webhook task as reviewed. */
  reviewed(id: string): Promise<unknown>;
  /** Remove a task and its worktree. */
  remove(id: string): Promise<unknown>;
  /** The server's repository name. */
  info(): Promise<{ name: string }>;
  /** The clients paired with the server (IDEs and CLIs). */
  clients(): Promise<{ id: string; name: string; kind: string; lastSeen: number; expires: number }[]>;
  /** End this client's session. */
  detach(): Promise<unknown>;
  remote: Remote;
}
/** The module src/cli/remote.ts. */
interface RemoteModule {
  RemoteClient: {
    new(r: Remote, onRefresh?: (r: Remote) => void): ClientApi;
    /** Exchange a pairing token for a session. */
    pair(url: string, token: string, info: { name: string; kind: 'ide' }): Promise<Remote>;
  };
  /** Refuse URLs a token must not be sent to. */
  checkUrl(url: string): string;
  /** Apply a task's patch to the checkout (kept for revert). */
  applyTask(root: string, cacheDir: string, task: string, patch: string): Promise<string[]>;
  /** Take an applied task's patch back out. */
  revertTask(root: string, cacheDir: string, task: string): Promise<string[]>;
}
/** The diff helpers of src/shared/applycode.ts. */
interface ApplyModule { parseDiff(text: string): { path: string | null; hunks: unknown[] }[]; applyHunks(text: string, hunks: unknown[]): string }

/** A tree node: a server (its tasks, paired clients and session expiry) or one of its tasks. */
type Node = { kind: 'remote'; url: string; name: string; error?: string; tasks: Task[]; clients?: { name: string; kind: string; lastSeen: number; expires: number }[]; expires?: number } | { kind: 'task'; url: string; task: Task };

/** The scheme of a task's version of a file (for Review). */
const SCHEME = 'codeatlas-remote';
/** Where the server URLs are kept (tokens are in SecretStorage). */
const URLS = 'codeatlas.remotes';
/** The SecretStorage key of a server's session. */
const secretKey = (url: string) => `codeatlas.remote:${url}`;

/** Register the Sessions view (servers with their clients in the tooltip, tasks) and its commands. */
export function registerSessions(ctx: vscode.ExtensionContext, store: AtlasStore): void {
  /** The shared client module. */
  const lib = () => store.core.lib<RemoteModule>('cli/remote.js');
  const changed = new vscode.EventEmitter<Node | undefined>();
  let nodes: Node[] = [];
  const patched = new Map<string, string>();

  /** A client for a stored server (renewed tokens are stored again). */
  const clientOf = async (url: string): Promise<ClientApi | null> => {
    const raw = await ctx.secrets.get(secretKey(url));
    if (!raw) return null;
    return new (lib().RemoteClient)(JSON.parse(raw) as Remote, (r) => { void ctx.secrets.store(secretKey(url), JSON.stringify(r)); });
  };
  /** The stored server URLs. */
  const urls = () => ctx.globalState.get<string[]>(URLS, []);

  /** Load every server's tasks and paired clients, then redraw and set the badge (tasks that need review or wait for you). */
  const refresh = async () => {
    nodes = await Promise.all(urls().map(async (url): Promise<Node> => {
      try {
        const c = await clientOf(url);
        if (!c) return { kind: 'remote', url, name: url, error: vscode.l10n.t('not attached'), tasks: [] };
        const [info, tasks, clients] = await Promise.all([c.info(), c.tasks(), c.clients().catch(() => [])]);
        return { kind: 'remote', url, name: info.name, tasks, clients, expires: c.remote.expires };
      } catch (e) { return { kind: 'remote', url, name: url, error: (e as Error).message, tasks: [] }; }
    }));
    const n = nodes.reduce((k, r) => k + (r.kind === 'remote' ? r.tasks.filter((t) => t.needsReview || (t.state && t.state.waiting && !t.state.busy)).length : 0), 0);
    view.badge = n ? { value: n, tooltip: vscode.l10n.t('{0} remote task(s) need you', n) } : undefined;
    void vscode.commands.executeCommand('setContext', 'codeatlas.hasRemotes', urls().length > 0);
    changed.fire(undefined);
  };

  const provider: vscode.TreeDataProvider<Node> = {
    onDidChangeTreeData: changed.event,
    getChildren: (n?: Node) => (!n ? nodes : n.kind === 'remote' ? n.tasks.map((task) => ({ kind: 'task' as const, url: n.url, task })) : []),
    getTreeItem: (n: Node) => {
      if (n.kind === 'remote') {
        const it = new vscode.TreeItem(n.name, vscode.TreeItemCollapsibleState.Expanded);
        it.description = n.error || `${new URL(n.url).host} · ${vscode.l10n.t('{0} task(s)', n.tasks.length)} · ${vscode.l10n.t('{0} client(s)', (n.clients || []).length)}`;
        it.iconPath = new vscode.ThemeIcon(n.error ? 'debug-disconnect' : 'remote');
        it.contextValue = 'remote';
        // The server, this session's expiry and the paired IDEs and CLIs (ROADMAP: authentication status, connected clients).
        const md = new vscode.MarkdownString(`**${n.name}** — ${n.url}\n\n`);
        if (n.error) md.appendMarkdown(`${n.error}\n\n`);
        else if (n.expires) md.appendMarkdown(`${vscode.l10n.t('Attached; this session renews itself before {0}', new Date(n.expires).toLocaleString())}\n\n`);
        for (const cl of n.clients || []) md.appendMarkdown(`- ${cl.kind.toUpperCase()} ${cl.name} — ${vscode.l10n.t('last seen {0}', new Date(cl.lastSeen).toLocaleTimeString())}\n`);
        it.tooltip = md;
        return it;
      }
      const t = n.task;
      const title = t.source.kind === 'webhook' ? `${t.source.ref ? t.source.ref + ' ' : ''}${t.source.title || t.prompt}` : t.prompt;
      const it = new vscode.TreeItem(title.split('\n')[0].slice(0, 80), vscode.TreeItemCollapsibleState.None);
      const st = t.state;
      it.description = `${t.mode === 'plan' ? 'Plan' : 'Agent'} · ${st ? `${st.stage}${st.note ? ` — ${st.note}` : ''}` : t.status}`;
      it.iconPath = t.needsReview ? new vscode.ThemeIcon('bell-dot', new vscode.ThemeColor('editorWarning.foreground'))
        : st && st.busy ? new vscode.ThemeIcon('sync~spin') : st && st.waiting ? new vscode.ThemeIcon('bell') : t.status === 'error' ? new vscode.ThemeIcon('error') : new vscode.ThemeIcon('pass');
      const md = new vscode.MarkdownString(`**${t.id}** · ${t.mode === 'plan' ? 'Plan' : 'Agent'}${t.needsReview ? ` · ${vscode.l10n.t('needs review')}` : ''}\n\n${t.source.kind === 'webhook' ? `${t.source.provider} ${t.source.ref || ''} — ${vscode.l10n.t('from a webhook (untrusted ticket text)')}\n\n` : `${vscode.l10n.t('started by')} ${t.source.by}\n\n`}${st && st.touched.length ? `${vscode.l10n.t('Changed')}: ${st.touched.join(', ')}\n\n` : ''}${t.error || ''}`);
      md.isTrusted = false;
      it.tooltip = md;
      it.contextValue = `task${t.needsReview ? '-review' : ''}${st && st.proposal && st.proposal.settled ? '-proposal' : ''}`;
      it.command = { command: 'codeatlas.sessions.review', title: vscode.l10n.t('Review'), arguments: [n] };
      return it;
    },
  };
  const view = vscode.window.createTreeView('codeatlas.sessions', { treeDataProvider: provider, showCollapseAll: true });
  ctx.subscriptions.push(view, changed, vscode.workspace.registerTextDocumentContentProvider(SCHEME, { provideTextDocumentContent: (u) => patched.get(u.toString()) ?? '' }));
  // Poll while the view is visible.
  const timer = setInterval(() => { if (view.visible && urls().length) void refresh(); }, 10000);
  ctx.subscriptions.push({ dispose: () => clearInterval(timer) }, view.onDidChangeVisibility((e) => { if (e.visible) void refresh(); }));
  void refresh();

  /** The task behind a command argument (a tree node), else one picked. */
  const taskOf = async (x?: unknown): Promise<{ url: string; task: Task } | undefined> => {
    const n = x as Node | undefined;
    if (n && n.kind === 'task') return n;
    const all = nodes.flatMap((r) => (r.kind === 'remote' ? r.tasks.map((task) => ({ url: r.url, task })) : []));
    const pick = await vscode.window.showQuickPick(all.map((a) => ({ label: a.task.prompt.split('\n')[0].slice(0, 80), description: a.task.id, a })), { title: vscode.l10n.t('Remote task') });
    return pick?.a;
  };
  /** Run an action, showing failures. */
  const guard = (fn: (...a: unknown[]) => Promise<unknown>) => async (...a: unknown[]) => { try { await fn(...a); } catch (e) { void vscode.window.showErrorMessage(`Code Atlas: ${(e as Error).message}`); } };
  /** The engine's per-repository cache folder (where applied patches are kept for revert). */
  const cacheDir = () => store.core.lib<{ repoCacheDir(root: string): string }>('main/store.js').repoCacheDir(store.root!);
  /** Run a command. */
  const cmd = (id: string, fn: (...a: unknown[]) => Promise<unknown>) => ctx.subscriptions.push(vscode.commands.registerCommand(id, guard(fn)));

  cmd('codeatlas.sessions.attach', async () => {
    const url = await vscode.window.showInputBox({ title: vscode.l10n.t('Attach a remote Code Atlas'), prompt: vscode.l10n.t('The URL codeatlas serve printed (https, or http on this machine)'), placeHolder: 'https://atlas.example.com', validateInput: (v) => { try { lib().checkUrl(v); return null; } catch (e) { return (e as Error).message; } } });
    if (!url) return;
    const token = await vscode.window.showInputBox({ title: vscode.l10n.t('Pairing token'), prompt: vscode.l10n.t('The one-time pairing token codeatlas serve printed'), password: true, ignoreFocusOut: true });
    if (!token) return;
    const r = await lib().RemoteClient.pair(url, token, { name: `Code Atlas IDE (${os.hostname()})`, kind: 'ide' });
    await ctx.secrets.store(secretKey(r.url), JSON.stringify(r));
    await ctx.globalState.update(URLS, [...urls().filter((u) => u !== r.url), r.url]);
    void vscode.window.showInformationMessage(vscode.l10n.t('Attached to {0}.', r.url));
    await refresh();
  });
  cmd('codeatlas.sessions.detach', async (x?: unknown) => {
    const n = x as Node | undefined;
    const url = n && n.kind === 'remote' ? n.url : await vscode.window.showQuickPick(urls(), { title: vscode.l10n.t('Detach') });
    if (!url) return;
    const c = await clientOf(url);
    await c?.detach().catch(() => undefined);
    await ctx.secrets.delete(secretKey(url));
    await ctx.globalState.update(URLS, urls().filter((u) => u !== url));
    await refresh();
  });
  cmd('codeatlas.sessions.refresh', refresh);
  cmd('codeatlas.sessions.start', async (x?: unknown) => {
    const n = x as Node | undefined;
    const url = n ? n.url : urls().length === 1 ? urls()[0] : await vscode.window.showQuickPick(urls(), { title: vscode.l10n.t('Start a remote task on') });
    if (!url) return;
    const prompt = await vscode.window.showInputBox({ title: vscode.l10n.t('Remote task'), prompt: vscode.l10n.t('What should the agent do? It runs in its own worktree on the server.') });
    if (!prompt) return;
    const mode = await vscode.window.showQuickPick([{ label: 'Plan', description: vscode.l10n.t('read-only; ends with a proposal'), m: 'plan' as const }, { label: 'Agent', description: vscode.l10n.t('edits the worktree; you review and apply'), m: 'auto' as const }], { title: vscode.l10n.t('Mode') });
    if (!mode) return;
    await (await clientOf(url))!.start(prompt, mode.m);
    await refresh();
  });
  cmd('codeatlas.sessions.review', async (x?: unknown) => {
    const t = await taskOf(x); if (!t || !store.root) return;
    const c = (await clientOf(t.url))!;
    const st = t.task.state;
    if (t.task.mode === 'plan' && st && st.proposal && st.proposal.settled) return vscode.commands.executeCommand('codeatlas.sessions.proposal', x);
    const d = await c.diff(t.task.id);
    if (!d.patch) { void vscode.window.showInformationMessage(vscode.l10n.t('The task changed nothing (yet).')); return; }
    const ac = store.core.lib<ApplyModule>('shared/applycode.js');
    const entries: [vscode.Uri, vscode.Uri | undefined, vscode.Uri | undefined][] = [];
    for (const f of ac.parseDiff(d.patch)) {
      if (!f.path) continue;
      const local = store.uri(f.path);
      const cur = await vscode.workspace.fs.readFile(local).then((b) => Buffer.from(b).toString('utf8'), () => null);
      const after = vscode.Uri.from({ scheme: SCHEME, path: local.path, query: t.task.id });
      try { patched.set(after.toString(), ac.applyHunks(cur ?? '', f.hunks)); } catch { patched.set(after.toString(), vscode.l10n.t('(this change does not apply to your checkout as it is)')); }
      entries.push([local, cur === null ? undefined : local, after]);
    }
    await vscode.commands.executeCommand('vscode.changes', vscode.l10n.t('Remote task {0}', t.task.id), entries);
  });
  cmd('codeatlas.sessions.apply', async (x?: unknown) => {
    const t = await taskOf(x); if (!t || !store.root) return;
    const d = await (await clientOf(t.url))!.diff(t.task.id);
    if (!d.patch) { void vscode.window.showInformationMessage(vscode.l10n.t('The task changed nothing.')); return; }
    const ok = vscode.l10n.t('Apply');
    if (await vscode.window.showWarningMessage(vscode.l10n.t('Apply the task\'s changes to {0} file(s) of this checkout?', d.files.length), { modal: true, detail: d.files.join('\n') }, ok) !== ok) return;
    const files = await lib().applyTask(store.root, cacheDir(), t.task.id, d.patch);
    void vscode.window.showInformationMessage(vscode.l10n.t('Applied {0} file(s). Revert with "Revert Remote Task".', files.length));
  });
  cmd('codeatlas.sessions.revert', async (x?: unknown) => {
    const t = await taskOf(x); if (!t || !store.root) return;
    const files = await lib().revertTask(store.root, cacheDir(), t.task.id);
    void vscode.window.showInformationMessage(vscode.l10n.t('Reverted {0} file(s).', files.length));
  });
  cmd('codeatlas.sessions.proposal', async (x?: unknown) => {
    const t = await taskOf(x); if (!t) return;
    const data = await (await clientOf(t.url))!.proposal(t.task.id);
    const file = vscode.Uri.joinPath(ctx.globalStorageUri, 'remote-proposals', `${t.task.id}.json`);
    await vscode.workspace.fs.createDirectory(vscode.Uri.file(path.dirname(file.fsPath)));
    await vscode.workspace.fs.writeFile(file, Buffer.from(JSON.stringify(data, null, 1)));
    const ids = await vscode.commands.executeCommand<string[]>('codeatlas.proposal.load', file);
    if (ids && ids[0]) await vscode.commands.executeCommand('codeatlas.proposal.show', ids[0]);
  });
  cmd('codeatlas.sessions.reviewed', async (x?: unknown) => { const t = await taskOf(x); if (t) { await (await clientOf(t.url))!.reviewed(t.task.id); await refresh(); } });
  cmd('codeatlas.sessions.stop', async (x?: unknown) => { const t = await taskOf(x); if (t) { await (await clientOf(t.url))!.stop(t.task.id); await refresh(); } });
  cmd('codeatlas.sessions.remove', async (x?: unknown) => {
    const t = await taskOf(x); if (!t) return;
    const ok = vscode.l10n.t('Remove');
    if (await vscode.window.showWarningMessage(vscode.l10n.t('Remove task {0} and its worktree on the server?', t.task.id), { modal: true }, ok) !== ok) return;
    await (await clientOf(t.url))!.remove(t.task.id);
    await refresh();
  });
}
