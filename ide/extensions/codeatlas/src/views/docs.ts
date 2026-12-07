/*
 * Docs, natively: docs coverage of the index and the files with the most
 * missing docs; the docs check of uncommitted changes (which changed symbols
 * need their docs updated); the docs wiki's status and stale pages; the
 * behaviour docs checklist; the AI context files (AGENTS.md and the like);
 * and the wiki brief. Writing — the brief, the AI context section — happens
 * only on the developer's command; writing docs with AI comes with the chat.
 */
import * as vscode from 'vscode';
import type { AtlasStore } from '../store';

/** A docs check result (src/shared/ipc.ts DocsCheckIpc). */
interface DocsCheck { items: { file: string; symbol: string; kind: string; line: number; verdict: 'docs-required' | 'docs-updated' | 'no-logic-change'; reason: string }[]; files: number; base: string; skipped: string[] }
/** The wiki status (wikiStatus). */
interface WikiStatus { exists: boolean; pages: number; sources: number; stale: { page: string; title: string; changed: string[] }[] }
/** The behaviour docs checklist (behaviourStatus). */
interface Behaviour { exists: boolean; dir: string; files: number; items: { id: string; label: string; status: 'ok' | 'missing' | 'incomplete'; detail: string; file?: string }[] }
/** The state of each AI context file (aiContextStatus). */
type AiContext = { file: string; state: 'no-file' | 'missing' | 'outdated' | 'current' }[];
/** The wiki brief (wikiBrief). */
interface Brief { exists: boolean; isDefault: boolean }

/** A tree node: a section or a line (that may open a file at a line, or run a command). */
type Node = { kind: 'section'; id: string; label: string; description?: string; icon: string; lines: Line[]; open?: boolean } | { kind: 'line'; line: Line };
/** One line of a section. */
interface Line { label: string; description?: string; tooltip?: string; icon?: string; file?: string; at?: number; command?: string; children?: Line[] }

/** What the Docs view shows, loaded from the engine. */
interface State { check?: DocsCheck; wiki?: WikiStatus; behaviour?: Behaviour; context?: AiContext; brief?: Brief }

/** The Docs tree. Labels are translated with vscode.l10n. */
class DocsTree implements vscode.TreeDataProvider<Node> {
  private readonly changed = new vscode.EventEmitter<Node | undefined>();
  readonly onDidChangeTreeData = this.changed.event;
  s: State = {};

  /** Reload the wiki, behaviour, context and brief state with the index. */
  constructor(private readonly store: AtlasStore) { store.onDidChange(() => { if (store.status === 'ready') void this.load(); }); }

  /** Load the state that needs no AI (the docs check runs on request). */
  async load(): Promise<void> {
    const root = this.store.root; if (!root) return;
    /** A call that yields undefined when the engine cannot answer (e.g. no wiki yet). */
    const soft = <T>(key: string) => this.store.core.call<T>(key, root).catch(() => undefined);
    const [wiki, behaviour, context, brief] = await Promise.all([soft<WikiStatus>('wikiStatus'), soft<Behaviour>('behaviourStatus'), soft<AiContext>('aiContextStatus'), soft<Brief>('wikiBrief')]);
    this.s = { ...this.s, wiki, behaviour, context, brief };
    this.changed.fire(undefined);
  }

  /** Run the docs check of the uncommitted changes against git HEAD. */
  async check(): Promise<DocsCheck | undefined> {
    if (!this.store.root) return undefined;
    this.s.check = await this.store.core.call<DocsCheck>('docsCheck', this.store.root, 'head');
    this.changed.fire(undefined);
    return this.s.check;
  }

  /** The sections. */
  private sections(): Node[] {
    const idx = this.store.index; if (!idx) return [];
    const c = (idx.meta as { counts?: { documented?: number; documentable?: number; foldersDocumented?: number; folders?: number } }).counts || {};
    const pct = (a?: number, b?: number) => (b ? `${Math.round((100 * (a || 0)) / b)} %` : '—');
    const missing = new Map<string, number>();
    for (const f of this.store.findings()) if (f.category === 'docs') missing.set(f.file, (missing.get(f.file) || 0) + 1);
    const out: Node[] = [{
      kind: 'section', id: 'coverage', label: 'Coverage', icon: 'book', open: true, description: pct(c.documented, c.documentable), lines: [
        { label: `${c.documented || 0} of ${c.documentable || 0} symbols documented`, description: pct(c.documented, c.documentable), icon: 'symbol-method' },
        ...(c.folders ? [{ label: `${c.foldersDocumented || 0} of ${c.folders} folders documented`, description: pct(c.foldersDocumented, c.folders), icon: 'folder' }] : []),
        ...(missing.size ? [{ label: 'Most undocumented files', icon: 'list-ordered', children: [...missing].sort((a, b) => b[1] - a[1]).slice(0, 15).map(([file, n]) => ({ label: file, description: `${n} missing`, file })) }] : []),
      ],
    }];
    const ck = this.s.check;
    /** The docs check lines of one verdict. */
    const verdict = (v: string, label: string, icon: string) => {
      const items = (ck?.items || []).filter((i) => i.verdict === v);
      return items.length ? [{ label: `${label} (${items.length})`, icon, children: items.map((i) => ({ label: `${i.symbol}`, description: `${i.file}:${i.line} — ${i.reason}`, file: i.file, at: i.line, icon: 'symbol-method' })) }] : [];
    };
    out.push({ kind: 'section', id: 'check', label: 'Docs check (uncommitted changes)', icon: 'checklist', open: !!ck,
      description: ck ? `${ck.files} file(s) vs ${ck.base}` : undefined,
      lines: ck ? [...verdict('docs-required', 'Docs to update', 'warning'), ...verdict('docs-updated', 'Docs updated with the code', 'pass'), ...verdict('no-logic-change', 'No docs change needed', 'circle-outline'),
        ...(ck.items.length ? [] : [{ label: 'Nothing needs documentation changes', icon: 'pass' }])]
        : [{ label: 'Check docs for uncommitted changes', icon: 'play', command: 'codeatlas.docs.check' }] });
    const w = this.s.wiki;
    if (w) out.push({ kind: 'section', id: 'wiki', label: 'Docs wiki', icon: 'library', description: w.exists ? `${w.pages} pages` : 'none',
      lines: w.exists ? [{ label: `${w.pages} pages from ${w.sources} source files`, icon: 'files' }, ...(w.stale.length ? [{ label: `Stale pages (${w.stale.length})`, icon: 'history', children: w.stale.map((x) => ({ label: x.title || x.page, description: `changed: ${x.changed.slice(0, 3).join(', ')}${x.changed.length > 3 ? '…' : ''}`, file: x.page.replace(/^\//, '') })) }] : [{ label: 'Up to date with the code', icon: 'pass' }])]
        : [{ label: 'No wiki yet (Generate Wiki comes with the Code Atlas chat)', icon: 'info' }] });
    const br = this.s.brief;
    if (br) out.push({ kind: 'section', id: 'brief', label: 'Wiki brief', icon: 'note', description: br.exists ? (br.isDefault ? 'default' : 'customized') : 'none',
      lines: [br.exists ? { label: 'openwiki/INSTRUCTIONS.md', icon: 'file', file: 'openwiki/INSTRUCTIONS.md' } : { label: 'Create the wiki brief…', icon: 'add', command: 'codeatlas.docs.brief' }] });
    const b = this.s.behaviour;
    if (b) out.push({ kind: 'section', id: 'behaviour', label: 'Behaviour docs', icon: 'law', description: b.exists ? `${b.items.filter((i) => i.status === 'ok').length}/${b.items.length} ok` : 'none',
      lines: b.exists ? b.items.map((i) => ({ label: i.label, description: i.detail, icon: i.status === 'ok' ? 'pass' : i.status === 'incomplete' ? 'warning' : 'circle-slash', file: i.file })) : [{ label: 'No behaviour docs yet (written with the Code Atlas chat)', icon: 'info' }] });
    const ctx = this.s.context;
    if (ctx) out.push({ kind: 'section', id: 'context', label: 'AI context files', icon: 'hubot', description: ctx.some((x) => x.state === 'outdated' || x.state === 'missing') ? 'needs update' : 'current',
      lines: ctx.map((x) => ({ label: x.file, description: { 'no-file': 'no file', missing: 'no Code Atlas section', outdated: 'outdated', current: 'current' }[x.state], icon: x.state === 'current' ? 'pass' : x.state === 'no-file' ? 'circle-outline' : 'warning', file: x.state === 'no-file' ? undefined : x.file })) });
    return out;
  }

  /** Sections, their lines, and a line's own children. */
  getChildren(n?: Node): Node[] {
    if (!n) return this.sections();
    if (n.kind === 'section') return n.lines.map((line) => ({ kind: 'line', line }));
    return (n.line.children || []).map((line) => ({ kind: 'line', line }));
  }

  /** A section (with its summary) or a line (opens its file, or runs its command). Labels are translated with vscode.l10n. */
  getTreeItem(n: Node): vscode.TreeItem {
    if (n.kind === 'section') {
      const t = new vscode.TreeItem(vscode.l10n.t(n.label), n.open ? vscode.TreeItemCollapsibleState.Expanded : vscode.TreeItemCollapsibleState.Collapsed);
      t.id = `d:${n.id}`; t.description = n.description; t.iconPath = new vscode.ThemeIcon(n.icon); t.contextValue = `docs.${n.id}`;
      return t;
    }
    const l = n.line;
    const t = new vscode.TreeItem(l.label, l.children?.length ? vscode.TreeItemCollapsibleState.Collapsed : vscode.TreeItemCollapsibleState.None);
    t.description = l.description; t.tooltip = l.tooltip || (l.description ? `${l.label}\n${l.description}` : l.label);
    if (l.icon) t.iconPath = new vscode.ThemeIcon(l.icon);
    if (l.file && !l.children) { t.resourceUri = this.store.uri(l.file); if (l.icon) t.iconPath = new vscode.ThemeIcon(l.icon); t.command = { command: 'codeatlas.docs.open', title: 'Open', arguments: [l.file, l.at] }; }
    else if (l.command) t.command = { command: l.command, title: l.label };
    return t;
  }
}

/** Register the Docs view and its commands. */
export function registerDocs(ctx: vscode.ExtensionContext, store: AtlasStore): void {
  const tree = new DocsTree(store);
  const view = vscode.window.createTreeView('codeatlas.docs', { treeDataProvider: tree, showCollapseAll: true });
  ctx.subscriptions.push(view);
  /** Register one command. */
  const cmd = (id: string, fn: (...a: any[]) => unknown) => ctx.subscriptions.push(vscode.commands.registerCommand(id, fn)); // eslint-disable-line @typescript-eslint/no-explicit-any
  /** Show an engine error. */
  const fail = (e: unknown) => void vscode.window.showErrorMessage(`Code Atlas: ${e instanceof Error ? e.message : String(e)}`);
  cmd('codeatlas.view.wiki', () => vscode.commands.executeCommand('codeatlas.docs.focus'));
  cmd('codeatlas.docs.refresh', () => tree.load());
  cmd('codeatlas.docs.open', (file: string, line?: number) => vscode.window.showTextDocument(store.uri(file), line ? { selection: new vscode.Range(line - 1, 0, line - 1, 0), preview: true } : { preview: true }));
  cmd('codeatlas.docs.check', async () => {
    try {
      const r = await vscode.window.withProgress({ location: { viewId: 'codeatlas.docs' } }, () => tree.check());
      await vscode.commands.executeCommand('codeatlas.docs.focus');
      if (r) {
        const need = r.items.filter((i) => i.verdict === 'docs-required').length;
        vscode.window.setStatusBarMessage(need ? `Code Atlas: ${need} changed symbol(s) need their docs updated` : 'Code Atlas: no docs changes needed', 5000);
      }
    } catch (e) { fail(e); }
  });
  cmd('codeatlas.docs.brief', async () => {
    if (!store.root) return;
    try { await store.core.call('wikiBriefWrite', store.root, 'create'); await tree.load(); await vscode.window.showTextDocument(store.uri('openwiki/INSTRUCTIONS.md')); } catch (e) { fail(e); }
  });
  cmd('codeatlas.docs.aiContext', async () => {
    if (!store.root) return;
    const ok = await vscode.window.showInformationMessage('Write the Code Atlas section into the repository\'s AI context files (AGENTS.md and the ones that exist)?', { modal: true }, 'Update');
    if (ok !== 'Update') return;
    try {
      const r = await store.core.call<{ file: string; action: string }[]>('aiContextWrite', store.root);
      void vscode.window.showInformationMessage(r.map((x) => `${x.file}: ${x.action}`).join(' · ') || 'Nothing to update.');
      await tree.load();
    } catch (e) { fail(e); }
  });
  cmd('codeatlas.docs.behaviourShow', async () => {
    await vscode.commands.executeCommand('codeatlas.docs.focus');
    const b = tree.s.behaviour;
    if (b?.exists) await vscode.window.showTextDocument(store.uri(`${b.dir}/README.md`)).then(undefined, () => undefined);
  });
}
