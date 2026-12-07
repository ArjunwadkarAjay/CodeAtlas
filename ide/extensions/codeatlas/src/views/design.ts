/*
 * Design, natively: the design analysis and code health of the index as a
 * tree — score and grade, health parts, cycles, layer violations, forbidden
 * dependencies, layer skips, hotspots, patterns and the configured layers —
 * each opening the code it names. design.yml opens in the editor; without
 * one, a suggestion from the folder structure (the engine's suggestConfig)
 * opens as an unsaved file at codeatlas/design.yml, written only on Save.
 */
import * as path from 'path';
import * as vscode from 'vscode';
import type { AtlasStore } from '../store';
import type { DesignConfig, DesignReport, IndexNode } from '../types';

/** The engine's design.yml suggestion (src/shared/design.ts suggestConfig). */
interface DesignModule { suggestConfig(r: DesignReport): string }

/** A node of the Design tree. */
type Node = { kind: 'section'; id: string; label: string; count?: number; icon: string; items: Item[] } | { kind: 'item'; it: Item };
/** One row: what it says, where it points, and its icon. */
interface Item { label: string; description?: string; tooltip?: string; target?: string; line?: number; icon?: string }

/** The Design tree. Labels are translated with vscode.l10n. */
class DesignTree implements vscode.TreeDataProvider<Node> {
  private readonly changed = new vscode.EventEmitter<Node | undefined>();
  readonly onDidChangeTreeData = this.changed.event;

  /** Redraw when the index changes. */
  constructor(private readonly store: AtlasStore) { store.onDidChange(() => this.changed.fire(undefined)); }

  /** A node's short name: its name, or its path. */
  private name(id: string): string {
    const n = this.node(id);
    return n ? (n.kind === 'file' || n.kind === 'dir' ? n.path || n.name : n.name) : id;
  }

  /** The index node with an id. */
  private node(id: string): IndexNode | undefined { return (this.store.index?.nodes || []).find((n) => n.id === id); }

  /** The sections, from the index's design and health reports. Labels are translated with vscode.l10n. */
  private sections(): Node[] {
    const d = this.store.index?.design; const h = this.store.index?.health;
    if (!d) return [];
    /** A section with its rows. Labels are translated with vscode.l10n. */
    const sec = (id: string, label: string, icon: string, items: Item[], count = items.length): Node => ({ kind: 'section', id, label: vscode.l10n.t(label), icon, items, count });
    const out: Node[] = [
      sec('score', `Design ${d.grade} · ${d.score}`, 'symbol-structure', [
        ...(['cycles', 'layers', 'hotspots', 'smells'] as const).map((k) => ({ label: k.charAt(0).toUpperCase() + k.slice(1), description: d.breakdown[k] ? `−${d.breakdown[k]} points` : 'no deduction', icon: d.breakdown[k] ? 'warning' : 'pass' })),
      ], -1),
    ];
    if (h) out.push(sec('health', `Code health ${h.grade} · ${h.score}`, 'pulse', h.parts.map((p) => ({ label: p.label, description: `${p.value}${p.lost ? ` · −${Math.round(p.lost)}/${p.max}` : ''}`, tooltip: p.note, icon: p.lost ? 'warning' : 'pass' })), -1));
    out.push(
      sec('cycles', 'Cycles', 'sync', d.cycles.map((c) => ({ label: c.nodes.map((n) => this.name(n)).join(' → '), description: c.level, target: c.nodes[0] }))),
      sec('violations', 'Layer violations', 'arrow-up', d.violations.map((v) => ({ label: `${this.name(v.from)} → ${this.name(v.to)}`, description: `${v.fromLayer} → ${v.toLayer}${v.count > 1 ? ` · ${v.count}` : ''}`, target: v.from, line: v.line }))),
      sec('forbidden', 'Forbidden dependencies', 'circle-slash', d.forbidden.map((v) => ({ label: `${this.name(v.from)} → ${this.name(v.to)}`, description: v.reason, target: v.from, line: v.line }))),
      sec('skips', 'Layer skips', 'debug-step-over', d.layerSkips.map((v) => ({ label: `${this.name(v.from)} → ${this.name(v.to)}`, description: `${v.fromLayer} → ${v.toLayer}`, target: v.from, line: v.line }))),
      sec('hotspots', 'Hotspots', 'flame', d.hotspots.map((x) => ({ label: this.name(x.id), description: `${x.metric} ${x.value} (limit ${x.limit})`, target: x.id }))),
      sec('patterns', 'Patterns', 'symbol-class', d.patterns.map((p) => ({ label: `${p.pattern}: ${this.name(p.id)}`, description: p.confidence, tooltip: `${p.evidence}\n${p.participants.map((x) => `${x.role}: ${this.name(x.id)}`).join('\n')}`, target: p.id }))),
      sec('layers', 'Layers', 'layers', (d.config.layerDefs || d.config.layers.map((name) => ({ name, paths: [] as string[], description: undefined as string | undefined }))).map((l) => ({ label: l.name, description: l.paths.join(', '), tooltip: l.description }))),
    );
    return out;
  }

  /** Sections at the top, their rows below. */
  getChildren(n?: Node): Node[] {
    if (!n) return this.sections();
    return n.kind === 'section' ? n.items.map((it) => ({ kind: 'item', it })) : [];
  }

  /** A section (with its count) or a row (opens the code it names). */
  getTreeItem(n: Node): vscode.TreeItem {
    if (n.kind === 'section') {
      const t = new vscode.TreeItem(n.label, n.id === 'score' ? vscode.TreeItemCollapsibleState.Expanded : n.items.length ? vscode.TreeItemCollapsibleState.Collapsed : vscode.TreeItemCollapsibleState.None);
      t.id = `d:${n.id}`; t.iconPath = new vscode.ThemeIcon(n.icon);
      if (n.count != null && n.count >= 0) t.description = `${n.count}`;
      return t;
    }
    const it = n.it;
    const t = new vscode.TreeItem(it.label, vscode.TreeItemCollapsibleState.None);
    t.description = it.description; t.tooltip = it.tooltip || it.label;
    if (it.icon) t.iconPath = new vscode.ThemeIcon(it.icon);
    if (it.target) t.command = { command: 'codeatlas.design.reveal', title: 'Open', arguments: [it.target, it.line] };
    return t;
  }

  /** Where a node is: its file and line (symbols take the file of their nearest ancestor with a path). */
  locate(id: string): { file: string; line?: number } | null {
    let n = this.node(id); const line = n?.line;
    while (n && !n.path) n = n.parent ? this.node(n.parent) : undefined;
    return n && n.path ? { file: n.path, line } : null;
  }
}

/** Register the Design view and the design.yml commands. */
export function registerDesign(ctx: vscode.ExtensionContext, store: AtlasStore): void {
  const tree = new DesignTree(store);
  const view = vscode.window.createTreeView('codeatlas.design', { treeDataProvider: tree, showCollapseAll: true });
  ctx.subscriptions.push(view);
  /** Register one command. */
  const cmd = (id: string, fn: (...a: any[]) => unknown) => ctx.subscriptions.push(vscode.commands.registerCommand(id, fn)); // eslint-disable-line @typescript-eslint/no-explicit-any
  /** Open text as an unsaved file at a path of the repository (written only when the developer saves it). */
  const openUnsaved = async (rel: string, text: string) => {
    const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(path.join(store.root!, rel)).with({ scheme: 'untitled' }));
    const ed = await vscode.window.showTextDocument(doc);
    await ed.edit((e) => e.replace(new vscode.Range(0, 0, doc.lineCount, 0), text));
  };
  cmd('codeatlas.design.show', () => vscode.commands.executeCommand('codeatlas.design.focus'));
  cmd('codeatlas.design.reveal', async (id: string, line?: number) => {
    const at = tree.locate(id); if (!at) return;
    const l = Math.max(0, (line || at.line || 1) - 1);
    await vscode.window.showTextDocument(store.uri(at.file), { selection: new vscode.Range(l, 0, l, 0) });
  });
  cmd('codeatlas.design.showConfig', async () => {
    if (!store.root) return;
    const c = await store.core.call<DesignConfig>('designConfigGet', store.root, '');
    if (c.text != null) await vscode.window.showTextDocument(store.uri(c.file));
    else await openUnsaved(c.file, `# No ${c.file} yet: these are the defaults. Save to adopt them (then edit).\n${c.defaults}`);
  });
  cmd('codeatlas.design.config', async () => {
    if (!store.root || !store.index?.design) { void vscode.window.showWarningMessage('Code Atlas: index the repository first.'); return; }
    const c = await store.core.call<DesignConfig>('designConfigGet', store.root, '');
    if (c.text != null) { void vscode.window.showInformationMessage(`${c.file} already exists; opening it.`); await vscode.window.showTextDocument(store.uri(c.file)); return; }
    await openUnsaved(c.file, `# Suggested from the folder structure: order the layers top (depends on others) to bottom, then save.\n${store.core.lib<DesignModule>('shared/design.js').suggestConfig(store.index.design)}`);
  });
  ctx.subscriptions.push(vscode.workspace.onDidSaveTextDocument((d) => {
    // a saved design.yml changes the design analysis: re-check
    if (store.root && /(^|[\\/])codeatlas[\\/]design\.ya?ml$/.test(d.uri.fsPath) && d.uri.fsPath.startsWith(store.root)) void store.build({ incremental: true });
  }));
}
