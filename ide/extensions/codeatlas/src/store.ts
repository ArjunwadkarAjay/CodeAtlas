/*
 * The open repository's index in the extension: indexes the first workspace
 * folder through the engine (a store sync, instant when nothing changed),
 * loads the stored index with its findings, and reloads when the engine
 * reports a new index (index:updated, after auto sync). Views and the status
 * bar listen to onDidChange; indexing progress is shown natively. While a
 * first index is built, the folders-and-files skeleton (index:partial) is
 * shown. The store can also show an index from elsewhere: a loaded index file
 * (read only) or a workspace (several repositories merged); "Back to the
 * Repository" returns to the folder's own index.
 */
import * as vscode from 'vscode';
import type { Core } from './core-host';
import type { CodeAtlasIndex, Feedback, Finding } from './types';

/** Where the index is: not opened yet, being built, ready, or failed. */
export type IndexStatus = 'none' | 'indexing' | 'ready' | 'error';

/** The agent's scope for chats: the open workspace's key ("workspace:<name>"), or null for the folder's repository. Set by the store, read by the chat participant. */
export const agentScope: { key: string | null } = { key: null };

/** Where the shown index comes from: the folder's repository, an index file, or a Code Atlas workspace (several repositories). */
export type IndexSource = { kind: 'repo' } | { kind: 'file'; path: string } | { kind: 'workspace'; name: string };

/** The index shown in the IDE (the workspace's repository, a linked workspace or an index file) and the findings feedback, shared by every view. Labels are translated with vscode.l10n. */
export class AtlasStore implements vscode.Disposable {
  /** The repository root (the first workspace folder), or null without a folder. */
  readonly root: string | null;
  index: CodeAtlasIndex | null = null;
  feedback: Feedback = { rules: {}, dismissed: [], falsePositives: [] };
  status: IndexStatus = 'none';
  /** The last progress message or error. */
  message = '';
  /** Show baselined, dismissed and false-positive findings too. */
  showHidden = false;
  private readonly changed = new vscode.EventEmitter<void>();
  /** Fires after the index, the feedback or a display option changed. */
  readonly onDidChange = this.changed.event;
  private readonly subs: vscode.Disposable[] = [];
  private running: Promise<void> | null = null;

  /** Where the shown index comes from. */
  source: IndexSource = { kind: 'repo' };

  /** Follow the engine's progress, index-updated (the folder, or the shown workspace) and partial-index events (the skeleton shown while a first index is built). */
  constructor(readonly core: Core) {
    this.root = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? null;
    this.subs.push(this.changed,
      core.on(core.EV.progress, (p: { repo: string; message: string }) => { if (p.repo === this.root) { this.message = p.message; this.changed.fire(); } }),
      core.on(core.EV.indexUpdated, (p: { repo: string }) => {
        if (p.repo === this.root && this.source.kind === 'repo') void this.reload();
        else if (this.source.kind === 'workspace' && p.repo === `workspace:${this.source.name}`) void this.openWorkspace(this.source.name);
      }),
      // the skeleton (folders and files, then the graph without findings) while a first index is built
      core.on(core.EV.indexPartial, (p: { repo: string; index: CodeAtlasIndex }) => {
        if (p.repo !== this.root || this.source.kind !== 'repo' || this.status !== 'indexing' || (this.index && !this.index.meta.partial)) return;
        this.index = { ...p.index, meta: { ...p.index.meta, partial: true } };
        this.changed.fire();
      }));
  }

  /** Index the repository (and show it again, leaving a workspace or index file): a sync by default, or a forced incremental rebuild (Re-index). Shows progress in the window. Labels are translated with vscode.l10n. */
  build(opts: { incremental?: boolean; sync?: boolean } = {}): Promise<void> {
    if (!this.root) return Promise.resolve();
    if (this.running) return this.running;
    this.source = { kind: 'repo' };
    const root = this.root;
    this.status = 'indexing'; this.message = vscode.l10n.t('Indexing…'); this.changed.fire();
    this.running = Promise.resolve(vscode.window.withProgress({ location: vscode.ProgressLocation.Window, title: 'Code Atlas' }, async (progress) => {
      const sub = this.core.on(this.core.EV.progress, (p: { repo: string; message: string }) => { if (p.repo === root) progress.report({ message: p.message }); });
      try {
        await this.core.call('indexRepo', root, opts);
        await this.reload();
      } catch (e) {
        this.status = 'error'; this.message = e instanceof Error ? e.message : String(e); this.changed.fire();
        void vscode.window.showErrorMessage(`Code Atlas: indexing failed — ${this.message}`);
      } finally { sub.dispose(); }
    })).finally(() => { this.running = null; });
    return this.running;
  }

  /** Load the stored index (with findings) and the findings feedback; back to the repository's own index. */
  async reload(): Promise<void> {
    if (!this.root) return;
    this.source = { kind: 'repo' };
    const [index, feedback] = await Promise.all([
      this.core.call<CodeAtlasIndex | null>('loadCachedIndex', this.root),
      this.core.call<Feedback>('findingFeedback', this.root).catch(() => this.feedback),
    ]);
    this.index = index;
    this.feedback = feedback || this.feedback;
    this.status = index ? 'ready' : 'none';
    this.message = '';
    this.announce();
  }

  /** Set the context keys for the shown index and tell the views. */
  private announce(): void {
    agentScope.key = this.source.kind === 'workspace' ? `workspace:${this.source.name}` : null;
    void vscode.commands.executeCommand('setContext', 'codeatlas.hasIndex', !!this.index);
    void vscode.commands.executeCommand('setContext', 'codeatlas.external', this.source.kind !== 'repo');
    this.changed.fire();
  }

  /** Show an index file (picked in a dialog; plain or gzipped JSON, e.g. built in CI): read only, until Back to the Repository. Returns false when nothing was picked. */
  async loadFile(): Promise<boolean> {
    const r = await this.core.call<{ path: string; index: CodeAtlasIndex } | null>('openIndexFile');
    if (!r) return false;
    this.index = r.index; this.source = { kind: 'file', path: r.path }; this.status = 'ready'; this.message = '';
    this.announce();
    return true;
  }

  /** Show a workspace's merged graph (built or synced by the engine, with progress). */
  async openWorkspace(name: string, sync = false): Promise<void> {
    this.status = 'indexing'; this.message = vscode.l10n.t('Opening workspace {0}…', name); this.changed.fire();
    const key = name;
    await vscode.window.withProgress({ location: vscode.ProgressLocation.Window, title: 'Code Atlas' }, async (progress) => {
      const sub = this.core.on(this.core.EV.progress, (p: { repo: string; message: string }) => { if (p.repo === key) progress.report({ message: p.message }); });
      try {
        this.index = await this.core.call<CodeAtlasIndex>('openWorkspace', name, { sync });
        this.source = { kind: 'workspace', name }; this.status = 'ready'; this.message = '';
      } catch (e) {
        this.status = 'error'; this.message = e instanceof Error ? e.message : String(e);
        void vscode.window.showErrorMessage(`Code Atlas: ${this.message}`);
      } finally { sub.dispose(); }
    });
    this.announce();
  }

  /** A short label for where the shown index comes from (status bar, views). */
  sourceLabel(): string {
    return this.source.kind === 'file' ? vscode.l10n.t('index file {0}', this.source.path.split(/[\\/]/).pop() || '') : this.source.kind === 'workspace' ? vscode.l10n.t('workspace {0}', this.source.name) : '';
  }

  /** Reload only the feedback (after a dismiss or false positive). */
  async reloadFeedback(): Promise<void> {
    if (!this.root) return;
    this.feedback = await this.core.call<Feedback>('findingFeedback', this.root);
    this.changed.fire();
  }

  /** Is a finding hidden by default (baselined, not useful or a false positive)? */
  isHidden(f: Finding): boolean {
    return !!f.baselined || (!!f.fp && this.feedback.dismissed.includes(f.fp)); // false positives are dismissed too
  }

  /** Every finding of the index. */
  allFindings(): Finding[] { return (this.index && this.index.findings) || []; }

  /** The findings shown: all, or without the hidden ones. */
  findings(): Finding[] { return this.showHidden ? this.allFindings() : this.allFindings().filter((f) => !this.isHidden(f)); }

  /** Toggle showing hidden findings. */
  setShowHidden(on: boolean): void {
    this.showHidden = on;
    void vscode.commands.executeCommand('setContext', 'codeatlas.showHiddenFindings', on);
    this.changed.fire();
  }

  /** A path of the shown index as a file URI: repository-relative (or relative to the loaded index's root; in a workspace the first segment is the repository). */
  uri(rel: string): vscode.Uri {
    const meta = (this.index && this.index.meta) || {};
    // a workspace: the longest repository prefix of meta.roots
    const roots = (meta as { roots?: Record<string, string> }).roots;
    if (this.source.kind === 'workspace' && roots) {
      const pre = Object.keys(roots).sort((a, b) => b.length - a.length).find((x) => rel === x || rel.startsWith(x + '/'));
      if (pre) return vscode.Uri.joinPath(vscode.Uri.file(roots[pre]), rel.slice(pre.length + 1));
    }
    const base = this.source.kind === 'file' && typeof meta.root === 'string' ? meta.root : this.root || '/';
    return vscode.Uri.joinPath(vscode.Uri.file(base), rel);
  }

  /** Stop listening to the engine. */
  dispose(): void { for (const d of this.subs) d.dispose(); }
}
