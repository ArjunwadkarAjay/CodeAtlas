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
import * as zlib from 'zlib';
import type { Core } from './core-host';
import type { CodeAtlasIndex, Feedback, Finding } from './types';

/** Below this many nodes the whole stored index loads at once (lazy loading would only add steps); CODEATLAS_LAZY_MIN_NODES lowers it for tests. */
function lazyMinNodes(): number { const n = Number(process.env.CODEATLAS_LAZY_MIN_NODES); return Number.isFinite(n) && n >= 0 && process.env.CODEATLAS_LAZY_MIN_NODES ? n : 3000; }

/** Where the index is: not opened yet, being built, ready, or failed. */
export type IndexStatus = 'none' | 'indexing' | 'ready' | 'error';

/** The agent's scope for chats: the open workspace's key ("workspace:<name>"), or null for the folder's repository. Set by the store, read by the chat participant. */
export const agentScope: { key: string | null } = { key: null };

/** Where the shown index comes from: the folder's repository, an index file, or a Code Atlas workspace (several repositories). */
export type IndexSource = { kind: 'repo' } | { kind: 'file'; path: string } | { kind: 'workspace'; name: string };

/** The index shown in the IDE (the workspace's repository, a linked workspace or an index file) and the findings feedback, shared by every view. Labels are translated with vscode.l10n. Loads stored indexes in parts and gives the engine key, repositories and paths of what is shown, so views follow a workspace. */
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

  /** Index the repository (and show it again, leaving a workspace or index file): a sync by default, or a forced incremental rebuild (Re-index). Shows progress in the window; resolves once the whole index, findings included, is loaded. Labels are translated with vscode.l10n. */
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
        await this.whenLoaded(); // the whole index, findings included: callers re-check findings after a build
      } catch (e) {
        this.status = 'error'; this.message = e instanceof Error ? e.message : String(e); this.changed.fire();
        void vscode.window.showErrorMessage(`Code Atlas: indexing failed — ${this.message}`);
      } finally { sub.dispose(); }
    })).finally(() => { this.running = null; });
    return this.running;
  }

  /** Load the stored index and the findings feedback; back to the repository's own index. The index loads in parts, as in the app: the outline (folders, files and their relations) shows at once, then the symbols of each folder, then the findings and the design report (a small index loads in one go). */
  async reload(): Promise<void> {
    if (!this.root) return;
    let shown!: () => void;
    const onScreen = new Promise<void>((r) => { shown = r; });
    const done = this.load(this.root, shown).catch(() => undefined).finally(() => shown());
    this.loading = done;
    await onScreen;
  }

  /** Load the stored index in parts (see reload); calls shown() once something is on screen and resolves when the whole index is loaded or a newer load took over. */
  private async load(root: string, shown: () => void): Promise<void> {
    this.source = { kind: 'repo' };
    const seq = ++this.loadSeq;
    const [top, feedback] = await Promise.all([
      this.part<CodeAtlasIndex>(root, 'outline'),
      this.core.call<Feedback>('findingFeedback', root).catch(() => this.feedback),
    ]);
    if (seq !== this.loadSeq) return;
    this.feedback = feedback || this.feedback;
    this.message = '';
    if (!top) {
      // nothing stored in parts: the whole index (or none)
      this.index = await this.core.call<CodeAtlasIndex | null>('loadCachedIndex', root);
      this.status = this.index ? 'ready' : 'none';
      this.announce();
      return;
    }
    top.meta = { ...top.meta, root: top.meta.root || root };
    /** The shared chunk merge (src/shared/chunks.ts): the outline plus the chunks loaded so far. */
    const chunks = this.core.lib<{ mergeChunks(outline: CodeAtlasIndex, loaded: Map<string, unknown>): CodeAtlasIndex }>('shared/chunks.js');
    const refs = (top.meta as { chunks?: { key: string }[] }).chunks || [];
    const loaded = new Map<string, unknown>();
    /** Load every symbol chunk (a few at a time). */
    const loadAll = async () => {
      for (let i = 0; i < refs.length; i += 8) {
        const got = await Promise.all(refs.slice(i, i + 8).map((_r, j) => this.part<{ key: string }>(root, `chunk:${i + j}`)));
        for (const c of got) if (c) loaded.set(c.key, c);
      }
    };
    /** Attach the findings, design and health report (stored apart) to a full graph. */
    const finish = async (full: CodeAtlasIndex) => {
      const extra = (full.meta as { split?: boolean }).split ? await this.part<Pick<CodeAtlasIndex, 'findings' | 'design' | 'health'>>(root, 'extra') : null;
      if (seq !== this.loadSeq) return;
      this.index = extra ? { ...full, findings: extra.findings || [], design: extra.design, health: extra.health, meta: { ...full.meta, split: undefined } } : full;
      this.status = 'ready';
      this.announce();
    };
    // the core service keeps every repository it served; register this one for path checks as loadCachedIndex would
    if (!(top.meta as { outline?: boolean }).outline) { await this.core.call('loadCachedIndex', root).catch(() => undefined); return finish(top); }
    const small = (((top.meta as { counts?: { nodes?: number } }).counts || {}).nodes || 0) < lazyMinNodes();
    if (small) { await loadAll(); if (seq !== this.loadSeq) return; return finish(chunks.mergeChunks(top, loaded)); }
    // a large index: the outline now (keeping the findings shown until the new ones arrive), the rest in the background
    this.index = this.withPrevious(chunks.mergeChunks(top, loaded));
    this.status = 'ready';
    this.announce();
    shown();
    await loadAll();
    if (seq !== this.loadSeq) return;
    await finish(chunks.mergeChunks(top, loaded));
  }

  /** The latest load, resolved when its whole index (symbols and findings) is loaded. */
  loading: Promise<void> = Promise.resolve();

  /** Wait until the latest load has the whole index (a load started meanwhile is waited for too). */
  async whenLoaded(): Promise<void> {
    for (;;) { const l = this.loading; await l; if (l === this.loading) return; }
  }
  /** Bumped by every reload, so an older load stops. */
  private loadSeq = 0;

  /** A stored index part (outline, chunk:<n> or extra), decompressed; null when it is not stored. */
  private async part<T>(root: string, name: string): Promise<T | null> {
    const b = await this.core.call<Uint8Array | null>('indexPart', root, name).catch(() => null);
    if (!b || !b.length) return null;
    return JSON.parse(zlib.gunzipSync(Buffer.from(b.buffer, b.byteOffset, b.byteLength)).toString('utf8')) as T;
  }

  /** Keep the shown findings and design report on a newer graph of the same repository until its own arrive. */
  private withPrevious(idx: CodeAtlasIndex): CodeAtlasIndex {
    const prev = this.index;
    if (prev && !prev.meta.partial && prev.meta.root === idx.meta.root && !(idx.findings || []).length && !idx.design) return { ...idx, findings: prev.findings, design: prev.design, health: prev.health };
    return idx;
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

  /** Show a workspace's merged graph (built or synced by the engine, with progress). Loads the feedback of its repositories, merged. */
  async openWorkspace(name: string, sync = false): Promise<void> {
    this.status = 'indexing'; this.message = vscode.l10n.t('Opening workspace {0}…', name); this.changed.fire();
    const key = name;
    await vscode.window.withProgress({ location: vscode.ProgressLocation.Window, title: 'Code Atlas' }, async (progress) => {
      const sub = this.core.on(this.core.EV.progress, (p: { repo: string; message: string }) => { if (p.repo === key) progress.report({ message: p.message }); });
      try {
        this.index = await this.core.call<CodeAtlasIndex>('openWorkspace', name, { sync });
        this.source = { kind: 'workspace', name }; this.status = 'ready'; this.message = '';
        this.feedback = await this.core.call<Feedback>('findingFeedback', this.key()).catch(() => this.feedback);
      } catch (e) {
        this.status = 'error'; this.message = e instanceof Error ? e.message : String(e);
        void vscode.window.showErrorMessage(`Code Atlas: ${this.message}`);
      } finally { sub.dispose(); }
    });
    this.announce();
  }

  /** Re-check what is shown after a rule, config or baseline change: a workspace syncs its repositories, the folder's repository re-indexes (an index file stays as it is). */
  refresh(opts: { incremental?: boolean; sync?: boolean } = { incremental: true }): Promise<void> {
    if (this.source.kind === 'workspace') return this.openWorkspace(this.source.name, true);
    if (this.source.kind === 'file') return Promise.resolve();
    return this.build(opts);
  }

  /** A short label for where the shown index comes from (status bar, views). */
  sourceLabel(): string {
    return this.source.kind === 'file' ? vscode.l10n.t('index file {0}', this.source.path.split(/[\\/]/).pop() || '') : this.source.kind === 'workspace' ? vscode.l10n.t('workspace {0}', this.source.name) : '';
  }

  /** Reload only the feedback (after a dismiss or false positive). In a workspace, merged over its repositories. */
  async reloadFeedback(): Promise<void> {
    const key = this.key();
    if (!key) return;
    this.feedback = await this.core.call<Feedback>('findingFeedback', key);
    this.changed.fire();
  }

  /** The engine's key for the shown index: "workspace:<name>" for a workspace, else the folder's repository (null without a folder). Findings, rules, discovery and baseline calls take it, so they follow a workspace. */
  key(): string | null { return this.source.kind === 'workspace' ? `workspace:${this.source.name}` : this.root; }

  /** The repositories behind the shown index, with the path prefix their files have in the graph ('' for the folder's own repository). */
  repos(): { prefix: string; root: string }[] {
    const roots = this.source.kind === 'workspace' ? (this.index?.meta as { roots?: Record<string, string> } | undefined)?.roots : undefined;
    if (roots) return Object.entries(roots).map(([prefix, root]) => ({ prefix, root })).sort((a, b) => a.prefix.localeCompare(b.prefix));
    return this.root ? [{ prefix: '', root: this.root }] : [];
  }

  /** A file's path in the shown index (the inverse of uri()): repository-relative, with the repository prefix in a workspace; null when the file is outside it. */
  relOf(uri: vscode.Uri): string | null {
    if (uri.scheme !== 'file') return null;
    const abs = uri.fsPath;
    for (const r of this.repos().sort((a, b) => b.root.length - a.root.length)) {
      if (abs === r.root || abs.startsWith(r.root + '/') || abs.startsWith(r.root + '\\')) {
        const inner = abs.slice(r.root.length + 1).split('\\').join('/');
        return r.prefix ? `${r.prefix}/${inner}` : inner;
      }
    }
    return null;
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
