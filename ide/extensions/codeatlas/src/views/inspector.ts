/*
 * The Inspector, natively: the symbol (or file) under the editor's cursor as
 * a tree — what it is and where, its documentation, metrics, relations both
 * ways, its findings, its layer and coupling, and on request its impact (the
 * code and tests that depend on it) with "Run affected tests". The graph
 * model and the impact analysis are the engine's shared modules.
 */
import * as vscode from 'vscode';
import type { AtlasStore } from '../store';
import type { ImpactResult, IndexEdge, IndexNode, Model } from '../types';
import type { GraphApi } from './graph';
import type { TestsApi } from './tests';

/** The engine's model and impact modules (src/shared/model.ts, impact.ts). */
interface ModelModule {
  /** Build the graph model of an index. */
  createModel(index: unknown): Model;
}
/** The engine's impact analysis (src/shared/impact.ts). */
interface ImpactModule {
  /** What depends on the seeds, to a depth, with files, tests and risk. */
  compute(model: Model, seeds: string[], opts?: { depth?: number }): ImpactResult;
}

/** Kinds that hold other symbols (the cursor's innermost symbol is searched inside them). */
const CONTAINERS = new Set(['file', 'class', 'struct', 'interface', 'trait', 'enum', 'object', 'impl', 'module', 'namespace', 'record', 'protocol', 'component']);

/** A tree node: a section, or one line in it (optionally pointing at a node or a place). */
type Node = { kind: 'section'; id: string; label: string; icon: string; lines: Line[]; open?: boolean } | { kind: 'line'; line: Line };
/** One line of a section. */
interface Line { label: string; description?: string; tooltip?: string | vscode.MarkdownString; icon?: string; node?: string; file?: string; at?: number }

/** The Inspector tree for one node. Labels are translated with vscode.l10n. */
class Inspector implements vscode.TreeDataProvider<Node> {
  private readonly changed = new vscode.EventEmitter<Node | undefined>();
  readonly onDidChangeTreeData = this.changed.event;
  /** The node shown (null: nothing under the cursor). */
  current: string | null = null;
  /** The impact of the current node, once asked for. */
  impact: ImpactResult | null = null;
  private model: Model | null = null;
  private modelOf: unknown = null;

  /** Rebuild the model when the index changes. */
  constructor(private readonly store: AtlasStore) { store.onDidChange(() => { this.model = null; this.changed.fire(undefined); }); }

  /** The graph model of the current index (built once per index). */
  get(): Model | null {
    if (!this.store.index) return null;
    if (!this.model || this.modelOf !== this.store.index) { this.model = this.store.core.lib<ModelModule>('shared/model.js').createModel(this.store.index); this.modelOf = this.store.index; this.impact = null; }
    return this.model;
  }

  /** Show a node (and forget the impact of the previous one). */
  show(id: string | null): void {
    if (id === this.current) return;
    this.current = id; this.impact = null;
    void vscode.commands.executeCommand('setContext', 'codeatlas.inspecting', !!id);
    this.changed.fire(undefined);
  }

  /** Redraw. */
  refresh(): void { this.changed.fire(undefined); }

  /** The node at a place: the innermost symbol of the file whose lines hold it, else the file. */
  nodeAt(rel: string, line: number): string | null {
    const m = this.get(); if (!m) return null;
    let file: IndexNode | undefined;
    for (const n of m.nodes.values()) if (n.kind === 'file' && n.path === rel) { file = n; break; }
    if (!file) return null;
    let best: IndexNode = file;
    /** Descend into the children that hold the line. */
    const walk = (id: string) => {
      for (const c of m.childrenOf(id)) {
        const n = m.get(c);
        if (!n || !n.line) continue;
        if (n.line <= line && line <= (n.endLine || n.line)) { best = n; if (CONTAINERS.has(n.kind) || m.childrenOf(c).length) walk(c); }
      }
    };
    walk(file.id);
    return best.id;
  }

  /** A node's place: its own path, or its file's, and its line. */
  place(id: string): { file?: string; line?: number } {
    const m = this.get(); let n = m?.get(id); const line = n?.line;
    while (n && !n.path && n.parent) n = m!.get(n.parent);
    return { file: n?.path, line };
  }

  /** A line that names a node and opens it. */
  private ref(id: string, description?: string, icon?: string): Line {
    const n = this.get()?.get(id);
    return { label: n ? n.name : id, description: description ?? (n ? `${n.kind}${this.place(id).file ? ` · ${this.place(id).file}` : ''}` : undefined), node: id, icon };
  }

  /** The sections for the current node. Labels are translated with vscode.l10n. */
  private sections(): Node[] {
    const m = this.get(); const id = this.current;
    const n = id && m ? m.get(id) : undefined;
    if (!m || !id || !n) return [];
    const where = this.place(id);
    const out: Node[] = [];
    /** Add a section (left out when it has no lines, unless it must show). Labels are translated with vscode.l10n. */
    const sec = (sid: string, label: string, icon: string, lines: Line[], open = false) => { if (lines.length) out.push({ kind: 'section', id: sid, label: vscode.l10n.t(label), icon, lines, open }); };
    const head: Line[] = [{ label: n.qualifiedName || n.name, description: n.kind, icon: 'symbol-' + (n.kind === 'function' || n.kind === 'method' ? 'method' : n.kind === 'class' ? 'class' : n.kind === 'file' ? 'file' : 'misc'), file: where.file, at: where.line }];
    if (n.signature) head.push({ label: String(n.signature), icon: 'symbol-parameter' });
    if (where.file) head.push({ label: `${where.file}${n.line ? `:${n.line}${n.endLine && n.endLine !== n.line ? `–${n.endLine}` : ''}` : ''}`, icon: 'location', file: where.file, at: where.line });
    if (n.language) head.push({ label: String(n.language), icon: 'code' });
    sec('what', 'Symbol', 'symbol-namespace', head, true);

    const doc = n.doc as { summary?: string; description?: string; params?: { name?: string; text?: string }[]; returns?: { text?: string }[] } | undefined;
    sec('docs', 'Documentation', 'book', doc && (doc.summary || doc.description)
      ? [{ label: doc.summary || doc.description!.split('\n')[0], tooltip: new vscode.MarkdownString().appendText(`${doc.summary || ''}\n\n${doc.description || ''}`), icon: 'note' },
        ...(doc.params || []).map((p) => ({ label: `${p.name || 'param'}: ${p.text || ''}`, icon: 'symbol-parameter' })),
        ...(doc.returns || []).map((r) => ({ label: `returns ${r.text || ''}`, icon: 'arrow-right' }))]
      : [{ label: 'No documentation', icon: 'warning' }], true);

    const mt = n.metrics as Record<string, number | string | undefined> | undefined;
    if (mt) {
      const lines: Line[] = [];
      /** A metric line, when the metric is there. */
      const add = (k: string, label: string, tip: string) => { if (mt[k] != null) lines.push({ label: `${label}: ${mt[k]}`, tooltip: tip, icon: 'dashboard' }); };
      add('loc', 'Lines of code', 'Lines of code without blanks and comments');
      add('cc', 'Cyclomatic complexity', 'Independent paths through the code (McCabe): 1 + decisions');
      add('cog', 'Cognitive complexity', 'How hard it is to follow (SonarSource): nesting counts more');
      add('mi', 'Maintainability index', '0–100 (Visual Studio scale): < 10 low, < 20 moderate');
      add('bigO', 'Estimated growth', String(mt.bigOWhy || 'Heuristic from loops, sorting in loops and recursion'));
      add('cov', 'Line coverage %', 'From the coverage report');
      add('crap', 'CRAP', 'cc² · (1 − coverage)³ + cc; over 30 is risky');
      sec('metrics', 'Metrics', 'pulse', lines);
    }

    /** Relations of the node grouped by relation: outgoing ("uses") or incoming ("used by"). */
    const rel = (edges: IndexEdge[] | undefined, other: (e: IndexEdge) => string) => {
      const by = new Map<string, IndexEdge[]>();
      for (const e of edges || []) { const l = by.get(e.relation); if (l) l.push(e); else by.set(e.relation, [e]); }
      return [...by].flatMap(([r, list]) => list.slice(0, 50).map((e) => this.ref(other(e), `${r}${e.confidence && e.confidence !== 'local' ? ` · ${e.confidence}` : ''}${e.count > 1 ? ` ×${e.count}` : ''}`, 'arrow-small-right')));
    };
    sec('out', `Uses (${(m.out.get(id) || []).length})`, 'arrow-right', rel(m.out.get(id), (e) => e.to));
    sec('in', `Used by (${(m.in.get(id) || []).length})`, 'arrow-left', rel(m.in.get(id), (e) => e.from));
    if (n.kind === 'file' || CONTAINERS.has(n.kind)) sec('members', `Contains (${m.childrenOf(id).length})`, 'list-tree', m.childrenOf(id).slice(0, 100).map((c) => this.ref(c)));

    const fs = this.store.findings().filter((f) => f.node === id || (n.kind === 'file' && f.file === n.path));
    sec('findings', `Findings (${fs.length})`, 'warning', fs.map((f) => ({ label: f.message, description: `${f.rule} · line ${f.line}`, icon: f.severity === 'error' ? 'error' : f.severity === 'warning' ? 'warning' : 'info', file: f.file, at: f.line })));

    const d = this.store.index?.design as { layerOf?: Record<string, string>; fileCoupling?: Record<string, { ca: number; ce: number }> } | undefined;
    const fileId = where.file ? [...m.nodes.values()].find((x) => x.kind === 'file' && x.path === where.file)?.id : undefined;
    const design: Line[] = [];
    const layer = d?.layerOf?.[id] || (fileId ? d?.layerOf?.[fileId] : undefined);
    if (layer) design.push({ label: `Layer: ${layer}`, icon: 'layers' });
    const cpl = fileId ? d?.fileCoupling?.[fileId] : undefined;
    if (cpl) design.push({ label: `Coupling: ${cpl.ca} depend on its file, it depends on ${cpl.ce}`, tooltip: 'Afferent (Ca) and efferent (Ce) coupling of the file', icon: 'type-hierarchy' });
    sec('design', 'Design', 'symbol-structure', design);

    if (this.impact) {
      const im = this.impact;
      sec('impact', `Impact: ${im.risk.level} risk · ${im.files.length} files`, 'flame', [
        ...im.tests.map((t) => ({ label: t.path, description: `test · depth ${t.depth}${t.tests.length ? ` · ${t.tests.length} cases` : ''}`, icon: 'beaker', file: t.path })),
        ...im.files.filter((f) => !f.test).map((f) => ({ label: f.path, description: `depth ${f.depth} · ${f.symbols} symbols`, icon: 'file', file: f.path })),
      ], true);
    } else sec('impact', 'Impact', 'flame', [{ label: 'Analyze impact…', description: 'what depends on it, and its tests', icon: 'search' }]);
    return out;
  }

  /** The sections, then their lines. */
  getChildren(n?: Node): Node[] { return !n ? this.sections() : n.kind === 'section' ? n.lines.map((line) => ({ kind: 'line', line })) : []; }

  /** A section (open or folded) or a line (opens its node or place). */
  getTreeItem(n: Node): vscode.TreeItem {
    if (n.kind === 'section') {
      const t = new vscode.TreeItem(n.label, n.open ? vscode.TreeItemCollapsibleState.Expanded : vscode.TreeItemCollapsibleState.Collapsed);
      t.id = `${this.current}#${n.id}${n.id === 'impact' && this.impact ? '+' : ''}`; t.iconPath = new vscode.ThemeIcon(n.icon); t.contextValue = `inspector.${n.id}${n.id === 'impact' && this.impact ? '.done' : ''}`;
      return t;
    }
    const l = n.line;
    const t = new vscode.TreeItem(l.label, vscode.TreeItemCollapsibleState.None);
    t.description = l.description; t.tooltip = l.tooltip || l.label;
    if (l.icon) t.iconPath = new vscode.ThemeIcon(l.icon);
    if (l.node) t.command = { command: 'codeatlas.inspector.reveal', title: 'Open', arguments: [l.node] };
    else if (l.file) t.command = { command: 'codeatlas.inspector.open', title: 'Open', arguments: [l.file, l.at] };
    else if (l.icon === 'search') t.command = { command: 'codeatlas.impact', title: 'Analyze Impact' };
    return t;
  }
}

/** Register the Inspector view, following the editor's cursor, and the impact commands; impact heat is also painted on the graph, and "Show in Graph" reveals the symbol there. */
export function registerInspector(ctx: vscode.ExtensionContext, store: AtlasStore, tests: TestsApi, graph: GraphApi): void {
  const ins = new Inspector(store);
  const view = vscode.window.createTreeView('codeatlas.inspector', { treeDataProvider: ins });
  ctx.subscriptions.push(view);
  /** Show the node under the active editor's cursor (when it is a file of the repository). */
  const follow = () => {
    const ed = vscode.window.activeTextEditor;
    if (!ed || ed.document.uri.scheme !== 'file' || !store.root || !ed.document.uri.fsPath.startsWith(store.root)) return;
    const id = ins.nodeAt(vscode.workspace.asRelativePath(ed.document.uri, false), ed.selection.active.line + 1);
    if (id) { ins.show(id); view.description = ins.get()?.get(id)?.name; }
  };
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** Follow the cursor, debounced (the tree is rebuilt only when the node changes). */
  const later = () => { if (timer) clearTimeout(timer); timer = setTimeout(follow, 250); };
  ctx.subscriptions.push(vscode.window.onDidChangeTextEditorSelection(later), vscode.window.onDidChangeActiveTextEditor(later), store.onDidChange(later),
    { dispose: () => { if (timer) clearTimeout(timer); } });
  /** Register one command. */
  const cmd = (id: string, fn: (...a: any[]) => unknown) => ctx.subscriptions.push(vscode.commands.registerCommand(id, fn)); // eslint-disable-line @typescript-eslint/no-explicit-any
  /** Open a repository file at a line. */
  const open = (file: string, line?: number) => vscode.window.showTextDocument(store.uri(file), line ? { selection: new vscode.Range(line - 1, 0, line - 1, 0), preview: true } : { preview: true });
  cmd('codeatlas.view.inspector', () => vscode.commands.executeCommand('codeatlas.inspector.focus'));
  cmd('codeatlas.inspector.open', (file: string, line?: number) => open(file, line));
  cmd('codeatlas.inspector.reveal', async (id: string) => { const p = ins.place(id); ins.show(id); if (p.file) await open(p.file, p.line); });
  cmd('codeatlas.impact', async () => {
    follow();
    const m = ins.get();
    if (!m || !ins.current) { void vscode.window.showInformationMessage('Code Atlas: put the cursor in a symbol of an indexed file first.'); return; }
    const depth = vscode.workspace.getConfiguration('codeatlas').get<number>('impactDepth') || 3;
    ins.impact = store.core.lib<ImpactModule>('shared/impact.js').compute(m, [ins.current], { depth });
    ins.refresh();
    graph.post({ type: 'impact', heat: [...ins.impact.heat] });
    await vscode.commands.executeCommand('codeatlas.inspector.focus');
  });
  cmd('codeatlas.impact.runTests', async () => {
    if (!ins.impact) await vscode.commands.executeCommand('codeatlas.impact');
    const files = ins.impact ? ins.impact.tests.map((t) => t.path) : [];
    if (!files.length) { void vscode.window.showInformationMessage('Code Atlas: no tests reach this code.'); return; }
    await tests.runFiles(files);
  });
  cmd('codeatlas.graph.clearHeat', () => { ins.impact = null; ins.refresh(); graph.post({ type: 'command', name: 'clearHeat' }); });
  cmd('codeatlas.inspector.showInGraph', async (id?: string) => { follow(); const target = typeof id === 'string' ? id : ins.current; if (target) await graph.reveal(target); else await vscode.commands.executeCommand('codeatlas.view.graph'); });
}
