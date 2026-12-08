/*
 * Index sources and workspaces, natively: the Workspaces view lists the Code
 * Atlas workspaces (several repositories, each with a docs wiki, opened as one
 * merged graph); a workspace opens, rebuilds, becomes the repository's active
 * one, or is removed. Link Repositories is a multi-step quick input (name,
 * repositories with a wiki, more folders). Also: Load Index File (a prebuilt
 * index, read only), Back to the Repository, Suggest Cross-repo Links (the
 * agent proposes, the developer saves the checked ones), and Browse the Wiki
 * as a Site (the OpenWiki program in a VS Code terminal; the AI token only in
 * that process's environment).
 */
import * as vscode from 'vscode';
import type { AtlasStore } from '../store';

/** A workspace in the list (src/shared/ipc.ts WorkspaceSummary). */
interface Workspace { name: string; repos: string[]; indexed?: boolean; missing?: number }
/** A repository that can be linked (wikiCandidates). */
interface Candidate { root: string; name: string; hasWiki: boolean }
/** A suggested cross-repo link (src/shared/ipc.ts AiLink). */
interface AiLink { from: string; to: string; relation: string; evidence: string[]; rationale: string }
/** The engine modules used here. */
interface OpenWikiModule {
  /** The OpenWiki program and its arguments. */
  command(args: string[]): Promise<{ file: string; args: string[] }>;
  /** The AI environment for a child process (the token only there). */
  aiEnv(ai: { provider?: string; model?: string; baseUrl?: string }, token: string | null): Record<string, string>;
  /** Where the OpenWiki program is found, or why not. */
  resolveCommand(refresh?: boolean): Promise<unknown>;
  /** What to do when it is not found (Node ≥ 22.22). */
  MISSING: string;
}

/** A tree node: a workspace, or one of its repositories. */
type Node = { kind: 'ws'; w: Workspace } | { kind: 'repo'; path: string; ws: string };

/** The Workspaces tree. Labels are translated with vscode.l10n. */
class WorkspacesTree implements vscode.TreeDataProvider<Node> {
  private readonly changed = new vscode.EventEmitter<Node | undefined>();
  readonly onDidChangeTreeData = this.changed.event;
  list: Workspace[] = [];

  /** Redraw when the shown index changes (the open workspace is marked). */
  constructor(private readonly store: AtlasStore) { store.onDidChange(() => this.changed.fire(undefined)); }

  /** Reload the workspace list from the engine. */
  async load(): Promise<void> {
    this.list = await this.store.core.call<Workspace[]>('listWorkspaces').catch(() => []);
    void vscode.commands.executeCommand('setContext', 'codeatlas.hasWorkspaces', this.list.length > 0);
    this.changed.fire(undefined);
  }

  /** Workspaces, then their repositories. */
  getChildren(n?: Node): Node[] {
    if (!n) return this.list.map((w) => ({ kind: 'ws', w }));
    return n.kind === 'ws' ? n.w.repos.map((path) => ({ kind: 'repo', path, ws: n.w.name })) : [];
  }

  /** A workspace (repositories, built or not, open now) or a repository folder. */
  getTreeItem(n: Node): vscode.TreeItem {
    if (n.kind === 'repo') {
      const t = new vscode.TreeItem(n.path.split(/[\\/]/).pop() || n.path, vscode.TreeItemCollapsibleState.None);
      t.description = n.path; t.iconPath = new vscode.ThemeIcon('repo'); t.resourceUri = vscode.Uri.file(n.path);
      return t;
    }
    const open = this.store.source.kind === 'workspace' && this.store.source.name === n.w.name;
    const t = new vscode.TreeItem(n.w.name, vscode.TreeItemCollapsibleState.Collapsed);
    t.id = `w:${n.w.name}`;
    t.description = [vscode.l10n.t('{0} repos', n.w.repos.length), n.w.indexed ? '' : vscode.l10n.t('not built'), n.w.missing ? vscode.l10n.t('{0} missing', n.w.missing) : '', open ? vscode.l10n.t('open') : ''].filter(Boolean).join(' · ');
    t.tooltip = `${vscode.l10n.t('Open the merged code graph')}\n${n.w.repos.join('\n')}`;
    t.iconPath = new vscode.ThemeIcon(open ? 'folder-opened' : 'folder-library');
    t.contextValue = 'workspace';
    t.command = { command: 'codeatlas.workspace.open', title: 'Open', arguments: [n.w.name] };
    return t;
  }
}

/** Register the Workspaces view and the index-source commands. */
export function registerWorkspaces(ctx: vscode.ExtensionContext, store: AtlasStore): void {
  const tree = new WorkspacesTree(store);
  ctx.subscriptions.push(vscode.window.createTreeView('codeatlas.workspaces', { treeDataProvider: tree, showCollapseAll: true }));
  void tree.load();
  /** Register one command. */
  const cmd = (id: string, fn: (...a: any[]) => unknown) => ctx.subscriptions.push(vscode.commands.registerCommand(id, fn)); // eslint-disable-line @typescript-eslint/no-explicit-any
  /** Show an error from the engine. */
  const fail = (e: unknown) => void vscode.window.showErrorMessage(`Code Atlas: ${e instanceof Error ? e.message : String(e)}`);
  /** The workspace a command is about: its tree node, its name, or one picked from the list. */
  const which = async (x: unknown, title: string): Promise<string | undefined> => {
    if (typeof x === 'string') return x;
    const n = x as Node | undefined; if (n && n.kind === 'ws') return n.w.name;
    await tree.load();
    if (!tree.list.length) { void vscode.window.showInformationMessage(vscode.l10n.t('No workspaces yet: generate each repository\'s wiki, then Link Repositories.')); return undefined; }
    return (await vscode.window.showQuickPick(tree.list.map((w) => ({ label: w.name, description: vscode.l10n.t('{0} repos', w.repos.length), detail: w.repos.join(' · ') })), { title }))?.label;
  };
  /** Show the graph of what was opened. */
  const showGraph = () => vscode.commands.executeCommand('codeatlas.view.graph');

  cmd('codeatlas.workspaces.refresh', () => tree.load());
  cmd('codeatlas.loadIndex', async () => {
    try { if (await store.loadFile()) { void vscode.window.showInformationMessage(vscode.l10n.t('Showing {0} (read only). "Back to the Repository" returns to this folder\'s index.', store.sourceLabel())); await showGraph(); } } catch (e) { fail(e); }
  });
  cmd('codeatlas.backToRepo', async () => { await store.reload(); if (!store.index) await store.build({ sync: true }); });
  cmd('codeatlas.workspace.open', async (x?: unknown) => { const n = await which(x, vscode.l10n.t('Open workspace')); if (n) { await store.openWorkspace(n); await tree.load(); if (store.source.kind === 'workspace') await showGraph(); } });
  cmd('codeatlas.workspace.rebuild', async (x?: unknown) => { const n = await which(x, vscode.l10n.t('Rebuild workspace')); if (n) { await store.openWorkspace(n, true); await tree.load(); } });
  cmd('codeatlas.workspace.use', async (x?: unknown) => {
    const n = await which(x, vscode.l10n.t('Make the active workspace of this repository')); if (!n || !store.root) return;
    try { const r = await store.core.call<{ code: number; output: string }>('wikiWorkspace', store.root, 'use', n); void vscode.window.showInformationMessage(r.output || vscode.l10n.t('{0} is the active workspace', n)); } catch (e) { fail(e); }
  });
  cmd('codeatlas.workspace.clear', async () => {
    if (!store.root) return;
    try { const r = await store.core.call<{ code: number; output: string }>('wikiWorkspace', store.root, 'clear'); void vscode.window.showInformationMessage(r.output || vscode.l10n.t('No active workspace')); } catch (e) { fail(e); }
  });
  cmd('codeatlas.workspace.current', async () => {
    if (!store.root) return;
    try { const r = await store.core.call<{ code: number; output: string }>('wikiWorkspace', store.root, 'current'); void vscode.window.showInformationMessage(r.output); } catch (e) { fail(e); }
  });
  cmd('codeatlas.workspace.unlink', async (x?: unknown) => {
    const n = await which(x, vscode.l10n.t('Remove workspace')); if (!n) return;
    const ok = await vscode.window.showWarningMessage(vscode.l10n.t('Remove the workspace "{0}"? The repositories and their wikis are not touched.', n), { modal: true }, vscode.l10n.t('Remove'));
    if (!ok) return;
    try { await store.core.call('wikiUnlink', n); await tree.load(); if (store.source.kind === 'workspace' && store.source.name === n) await store.reload(); } catch (e) { fail(e); }
  });

  // Link repositories: a name, then the repositories with a wiki (more folders can be added)
  cmd('codeatlas.linkWorkspace', async () => {
    const name = await vscode.window.showInputBox({ title: vscode.l10n.t('Link repositories (1/2): workspace name'), placeHolder: vscode.l10n.t('Workspace name, e.g. Shop'), validateInput: (v) => (v.trim() ? undefined : vscode.l10n.t('Give the workspace a name')) });
    if (!name) return;
    const cands = new Map<string, Candidate>();
    for (const c of await store.core.call<Candidate[]>('wikiCandidates', store.root || '').catch(() => [] as Candidate[])) cands.set(c.root, c);
    const picked = new Set<string>();
    for (;;) {
      const ADD = '$add';
      /** One repository row (no wiki: shown, not selectable). */
      const item = (c: Candidate) => ({ label: c.name, description: c.hasWiki ? c.root : vscode.l10n.t('no wiki yet — generate it first'), root: c.root, picked: picked.has(c.root), hasWiki: c.hasWiki });
      const items = [...cands.values()].map(item);
      const qp = await vscode.window.showQuickPick([...items, { label: `$(add) ${vscode.l10n.t('Add folders…')}`, description: '', root: ADD, picked: false, hasWiki: true }],
        { title: vscode.l10n.t('Link repositories (2/2): repositories with a docs wiki'), canPickMany: true, placeHolder: vscode.l10n.t('Pick at least two repositories') });
      if (!qp) return;
      picked.clear(); for (const q of qp) if (q.root !== ADD && q.hasWiki) picked.add(q.root);
      if (!qp.some((q) => q.root === ADD)) break;
      const folders = await vscode.window.showOpenDialog({ canSelectFolders: true, canSelectFiles: false, canSelectMany: true, title: vscode.l10n.t('Choose repositories to link') });
      for (const f of folders || []) {
        const more = await store.core.call<Candidate[]>('wikiCandidates', f.fsPath).catch(() => [] as Candidate[]);
        const mine = more.filter((m) => m.root === f.fsPath || f.fsPath.startsWith(m.root));
        for (const m of mine.length ? mine : [{ root: f.fsPath, name: f.fsPath.split(/[\\/]/).pop() || f.fsPath, hasWiki: false }]) { cands.set(m.root, m); if (m.hasWiki) picked.add(m.root); }
      }
    }
    try {
      await store.core.call('wikiLink', name.trim(), [...picked]);
      await tree.load();
      const open = await vscode.window.showInformationMessage(vscode.l10n.t('Linked {0} repositories as {1}', picked.size, name.trim()), vscode.l10n.t('Open'));
      if (open) await vscode.commands.executeCommand('codeatlas.workspace.open', name.trim());
    } catch (e) { fail(e); }
  });

  // Cross-repo links: the agent proposes (Plan mode, atlas_propose_links), the developer saves the checked ones
  cmd('codeatlas.workspace.suggestLinks', async () => {
    if (store.source.kind !== 'workspace' || !store.index) { void vscode.window.showWarningMessage(vscode.l10n.t('Open a workspace first (Workspaces view).')); return; }
    /** The shared prompt asking for cross-repository links (src/shared/prompts.ts suggestLinksPrompt). */
    const p = store.core.lib<{ suggestLinksPrompt(i: unknown): string }>('shared/prompts.js');
    await vscode.commands.executeCommand('workbench.action.chat.open', { query: `@codeatlas /find ${p.suggestLinksPrompt(store.index)}`, mode: 'ask' });
  });
  cmd('codeatlas.workspace.saveLinks', async (links: AiLink[]) => {
    if (store.source.kind !== 'workspace' || !Array.isArray(links) || !links.length) { void vscode.window.showWarningMessage(vscode.l10n.t('Open the workspace the links are for first.')); return; }
    const ws = store.source.name;
    const pick = await vscode.window.showQuickPick(links.map((l) => ({ label: `${l.relation} ${l.from} → ${l.to}`, detail: [l.rationale, l.evidence.join('  ')].filter(Boolean).join(' — '), picked: true, l })), { canPickMany: true, title: vscode.l10n.t('Save cross-repo links for {0}', ws) });
    if (!pick || !pick.length) return;
    try {
      const n = await store.core.call<number>('aiLinksSave', ws, pick.map((x) => x.l));
      void vscode.window.showInformationMessage(vscode.l10n.t('{0} link(s) accepted ({1} AI links in {2})', pick.length, n, ws));
      await store.openWorkspace(ws);
    } catch (e) { fail(e); }
  });
  cmd('codeatlas.workspace.links', async () => {
    if (store.source.kind !== 'workspace') { void vscode.window.showWarningMessage(vscode.l10n.t('Open a workspace first (Workspaces view).')); return; }
    const links = await store.core.call<AiLink[]>('aiLinksGet', store.source.name).catch(() => [] as AiLink[]);
    if (!links.length) { void vscode.window.showInformationMessage(vscode.l10n.t('No AI links saved for {0}. Suggest Cross-repo Links asks the assistant.', store.source.name)); return; }
    const doc = await vscode.workspace.openTextDocument({ language: 'markdown', content: `# AI cross-repo links · ${store.source.name}\n\n${links.map((l) => `- **${l.relation}** \`${l.from}\` → \`${l.to}\`${l.rationale ? ` — ${l.rationale}` : ''}${l.evidence.length ? ` _(${l.evidence.join(', ')})_` : ''}`).join('\n')}\n` });
    await vscode.window.showTextDocument(doc, { preview: true });
  });

  // Browse the wiki as a site: the OpenWiki program in a terminal (needs Node 22.22+); the token only in its environment
  cmd('codeatlas.wikiVisualize', async () => {
    if (!store.root) return;
    const ow = store.core.lib<OpenWikiModule>('main/openwiki.js');
    const st = await store.core.call<{ available: boolean; error?: string }>('openwikiStatus', true).catch((e: unknown) => ({ available: false, error: String(e) }));
    if (!st.available) { void vscode.window.showErrorMessage(`Code Atlas: ${st.error || ow.MISSING}`); return; }
    try {
      const c = await ow.command(['visualize']);
      const s = vscode.workspace.getConfiguration('codeatlas');
      const env = ow.aiEnv({ provider: s.get<string>('aiProvider'), model: s.get<string>('aiModel'), baseUrl: s.get<string>('aiBaseUrl') }, (await ctx.secrets.get('codeatlas.aiToken')) || null);
      const t = vscode.window.createTerminal({ name: vscode.l10n.t('Wiki site'), shellPath: c.file, shellArgs: c.args, cwd: store.root, env: { ...env, ELECTRON_RUN_AS_NODE: null as unknown as string }, iconPath: new vscode.ThemeIcon('library') });
      t.show();
    } catch (e) { fail(e); }
  });
}
