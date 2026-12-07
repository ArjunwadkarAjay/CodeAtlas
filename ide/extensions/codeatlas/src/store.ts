/*
 * The open repository's index in the extension: indexes the first workspace
 * folder through the engine (a store sync, instant when nothing changed),
 * loads the stored index with its findings, and reloads when the engine
 * reports a new index (index:updated, after auto sync). Views and the status
 * bar listen to onDidChange; indexing progress is shown natively.
 */
import * as vscode from 'vscode';
import type { Core } from './core-host';
import type { CodeAtlasIndex, Feedback, Finding } from './types';

/** Where the index is: not opened yet, being built, ready, or failed. */
export type IndexStatus = 'none' | 'indexing' | 'ready' | 'error';

/** The index of the workspace's repository and the findings feedback, shared by every view. Labels are translated with vscode.l10n. */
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

  /** Follow the engine's progress and index-updated events for the workspace folder. */
  constructor(readonly core: Core) {
    this.root = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? null;
    this.subs.push(this.changed,
      core.on(core.EV.progress, (p: { repo: string; message: string }) => { if (p.repo === this.root) { this.message = p.message; this.changed.fire(); } }),
      core.on(core.EV.indexUpdated, (p: { repo: string }) => { if (p.repo === this.root) void this.reload(); }));
  }

  /** Index the repository: a sync by default, or a forced incremental rebuild (Re-index). Shows progress in the window. Labels are translated with vscode.l10n. */
  build(opts: { incremental?: boolean; sync?: boolean } = {}): Promise<void> {
    if (!this.root) return Promise.resolve();
    if (this.running) return this.running;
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

  /** Load the stored index (with findings) and the findings feedback. */
  async reload(): Promise<void> {
    if (!this.root) return;
    const [index, feedback] = await Promise.all([
      this.core.call<CodeAtlasIndex | null>('loadCachedIndex', this.root),
      this.core.call<Feedback>('findingFeedback', this.root).catch(() => this.feedback),
    ]);
    this.index = index;
    this.feedback = feedback || this.feedback;
    this.status = index ? 'ready' : 'none';
    this.message = '';
    void vscode.commands.executeCommand('setContext', 'codeatlas.hasIndex', !!index);
    this.changed.fire();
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

  /** A repository-relative path as a file URI. */
  uri(rel: string): vscode.Uri { return vscode.Uri.joinPath(vscode.Uri.file(this.root || '/'), rel); }

  /** Stop listening to the engine. */
  dispose(): void { for (const d of this.subs) d.dispose(); }
}
