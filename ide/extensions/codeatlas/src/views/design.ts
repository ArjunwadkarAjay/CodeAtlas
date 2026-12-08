/*
 * Design, natively: the design analysis and code health of the index as a
 * tree in four parts, as the app's sub-tabs — Overview (design score and
 * grade, code health and its parts, the same scores by ISO/IEC 25010:2023
 * maintainability sub-characteristics), Layers & cycles (cycles, layer
 * violations, forbidden dependencies, layer skips), Hotspots & patterns, and
 * Config (the configuration in effect: description, layers with their
 * descriptions, allowed dependencies, every limit marked default or project
 * with its reason and target, ignored paths, errors). Rows open the code they
 * name; measures have glossary tooltips. design.yml opens in the editor;
 * without one, a suggestion from the folder structure (suggestConfig) opens as
 * an unsaved file. Saving design.yml (Ctrl+S, or Save design.yml) validates it
 * first (YAML, known keys, unique and known layers, positive limits) and
 * refuses an invalid one with the reasons in Problems; a valid one is written
 * and the design is re-analysed.
 */
import * as path from 'path';
import * as vscode from 'vscode';
import type { AtlasStore } from '../store';
import type { DesignConfig, DesignReport, HealthReport, IndexNode } from '../types';

/** The engine's design.yml suggestion (src/shared/design.ts suggestConfig). */
interface DesignModule { suggestConfig(r: DesignReport): string }
/** The engine's design.yml parser (src/main/design.ts parseDesignConfig): the config and every problem in errors. */
interface DesignParse { parseDesignConfig(text: string): { errors?: string[] } }
/** The shared ISO/IEC 25010 grouping (src/shared/health.ts). */
interface HealthModule { iso25010(hr: HealthReport, design: DesignReport): { name: string; description: string; kept: number | null; parts: { label: string; lost: number; max: number }[] }[] }
/** The shared glossary (src/shared/glossary.ts). */
interface GlossaryModule { tipText(key: string | undefined, own: string): string }

/** The four parts of the view (the app's sub-tabs) and what each shows. */
const TABS: [string, string, string, string][] = [
  ['overview', 'Overview', 'dashboard', 'Scores: design and code health, and the same measures by ISO/IEC 25010 maintainability.'],
  ['layers', 'Layers & cycles', 'layers', 'Dependencies that loop or go the wrong way between your layers (design.yml).'],
  ['hotspots', 'Hotspots & patterns', 'flame', 'Code over the size limits, and the design patterns recognised from the structure.'],
  ['config', 'Config', 'settings-gear', 'The design.yml in effect: layers, allowed dependencies, limits and ignored paths.'],
];

/** A node of the Design tree: a part (sub-tab), a section, or a row. */
type Node = { kind: 'tab'; id: string; label: string; icon: string; tooltip: string } | { kind: 'section'; id: string; label: string; count?: number; icon: string; items: Item[]; tooltip?: string } | { kind: 'item'; it: Item };
/** One row: what it says, where it points (or the command it runs), its icon and folded rows. */
interface Item { label: string; description?: string; tooltip?: string; target?: string; line?: number; icon?: string; command?: vscode.Command; children?: Item[] }
/** Health and design limits, with what they measure. */
const LIMITS: Record<string, string> = { functionLines: 'Lines of one function', params: 'Parameters of a function', classMembers: 'Members of a class', fileSymbols: 'Functions and types in a file', fanOut: 'Files one file depends on', cyclomatic: 'Cyclomatic complexity', cognitive: 'Cognitive complexity', crap: 'CRAP score', maintainability: 'Maintainability Index (minimum)' };

/** The Design tree in four tabs (Overview, Layers & cycles, Hotspots & patterns, Config), each explained in its tooltip. Labels are translated with vscode.l10n. */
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

  /** The glossary tooltip of a measure. */
  private tip(key: string, own = ''): string { return this.store.core.lib<GlossaryModule>('shared/glossary.js').tipText(key, own).trim(); }

  /** The sections of one part, from the index's design and health reports. Labels are translated with vscode.l10n. */
  private sections(tab: string): Node[] {
    const d = this.store.index?.design; const h = this.store.index?.health;
    if (!d) return [];
    /** A section with its rows, its count and an optional explanation tooltip. Labels are translated with vscode.l10n. */
    const sec = (id: string, label: string, icon: string, items: Item[], count = items.length, tooltip?: string): Node => ({ kind: 'section', id, label: vscode.l10n.t(label), icon, items, count, tooltip });
    if (tab === 'overview') {
      const out: Node[] = [sec('score', `Design ${d.grade} · ${d.score}`, 'symbol-structure', [
        ...(['cycles', 'layers', 'hotspots', 'smells'] as const).map((k) => ({ label: k.charAt(0).toUpperCase() + k.slice(1), description: d.breakdown[k] ? `−${d.breakdown[k]} points` : 'no deduction', icon: d.breakdown[k] ? 'warning' : 'pass', tooltip: this.tip(k === 'layers' ? 'layer-violations' : k === 'smells' ? 'part-smells' : k) })),
      ], -1, this.tip('arch-health'))];
      if (h) {
        out.push(sec('health', `Code health ${h.grade} · ${h.score}`, 'pulse', h.parts.map((p) => ({ label: p.label, description: `${p.value}${p.lost ? ` · −${Math.round(p.lost * 10) / 10}/${p.max}` : ''}`, tooltip: this.tip(`part-${p.id}`, p.note), icon: p.lost ? 'warning' : 'pass' })), -1, this.tip('code-health')));
        const iso = this.store.core.lib<HealthModule>('shared/health.js').iso25010(h, d);
        out.push(sec('iso', 'ISO/IEC 25010 maintainability', 'law', iso.map((r) => ({
          label: r.name, description: r.kept == null ? vscode.l10n.t('not measured (no coverage report)') : `${Math.round(r.kept * 100)}% kept · ${r.parts.map((x) => `${x.label} −${Math.round(x.lost * 10) / 10}`).join(' · ')}`,
          tooltip: this.tip(r.name.toLowerCase(), r.description), icon: r.kept == null ? 'circle-outline' : r.kept >= 0.8 ? 'pass' : 'warning' })), -1, this.tip('iso25010')));
      }
      return out;
    }
    if (tab === 'layers') return [
      sec('cycles', 'Cycles', 'sync', d.cycles.map((c) => ({ label: c.nodes.map((n) => this.name(n)).join(' → '), description: c.level, target: c.nodes[0], tooltip: this.tip('cycles') }))),
      sec('violations', 'Layer violations', 'arrow-up', d.violations.map((v) => ({ label: `${this.name(v.from)} → ${this.name(v.to)}`, description: `${v.fromLayer} → ${v.toLayer}${v.count > 1 ? ` · ${v.count}` : ''}`, target: v.from, line: v.line, tooltip: this.tip('layer-violations') }))),
      sec('forbidden', 'Forbidden dependencies', 'circle-slash', d.forbidden.map((v) => ({ label: `${this.name(v.from)} → ${this.name(v.to)}`, description: v.reason, target: v.from, line: v.line }))),
      sec('skips', 'Layer skips', 'debug-step-over', d.layerSkips.map((v) => ({ label: `${this.name(v.from)} → ${this.name(v.to)}`, description: `${v.fromLayer} → ${v.toLayer}`, target: v.from, line: v.line }))),
    ];
    if (tab === 'hotspots') return [
      sec('hotspots', 'Hotspots', 'flame', d.hotspots.map((x) => ({ label: this.name(x.id), description: `${x.metric} ${x.value} (limit ${x.limit})`, target: x.id, tooltip: this.tip('hotspots') }))),
      sec('patterns', 'Patterns', 'symbol-class', d.patterns.map((p) => ({ label: `${p.pattern}: ${this.name(p.id)}`, description: p.confidence, tooltip: `${p.evidence}\n${p.participants.map((x) => `${x.role}: ${this.name(x.id)}`).join('\n')}`, target: p.id }))),
    ];
    // Config: what is in effect, each limit marked default or project
    const c = d.config;
    const project = new Set(c.projectThresholds || []);
    const out: Node[] = [
      sec('source', c.source ? `From ${c.source}` : 'Defaults (no design.yml)', 'file-code', [
        ...(c.description ? [{ label: c.description.split('\n')[0], tooltip: c.description, icon: 'note' }] : []),
        ...(c.errors || []).map((e) => ({ label: e, icon: 'error' })),
        { label: vscode.l10n.t('Open design.yml'), icon: 'go-to-file', command: { command: 'codeatlas.design.showConfig', title: 'Open' } },
        { label: vscode.l10n.t('Show the default design.yml'), icon: 'file', command: { command: 'codeatlas.design.defaults', title: 'Defaults' } },
        { label: vscode.l10n.t('Suggest from the folder structure'), icon: 'lightbulb', command: { command: 'codeatlas.design.config', title: 'Suggest' } },
        { label: vscode.l10n.t('Draft with AI'), icon: 'sparkle', command: { command: 'codeatlas.design.generate', title: 'Draft' } },
        { label: vscode.l10n.t('Discover limits from your code'), icon: 'search', command: { command: 'codeatlas.rules.discover', title: 'Discover' } },
      ], -1),
      sec('layers', 'Layers', 'layers', (c.layerDefs || c.layers.map((name) => ({ name, paths: [] as string[], description: undefined as string | undefined }))).map((l, i) => ({ label: `${i + 1}. ${l.name}`, description: [l.description, l.paths.join(', ')].filter(Boolean).join(' — '), tooltip: `${l.description || ''}\n${l.paths.join('\n')}`.trim(), icon: 'layers' }))),
      sec('allow', 'Allowed dependencies', 'arrow-swap', (c.allow || []).map((a) => ({ label: `${a.from} → ${a.to.join(', ')}`, icon: 'arrow-right' })).concat((c.forbid || []).map((f) => ({ label: `${f.from} ↛ ${f.to}`, description: f.reason, icon: 'circle-slash' })))),
      sec('limits', 'Limits', 'symbol-ruler', Object.entries(c.thresholds || {}).map(([k, v]) => ({ label: `${LIMITS[k] || k}: ${v}`, description: `${project.has(k) ? 'project' : 'default'}${c.targets && c.targets[k] != null ? ` · target ${c.targets[k]}` : ''}${c.reasons && c.reasons[k] ? ` — ${c.reasons[k]}` : ''}`, tooltip: this.tip(k, c.reasons?.[k] || ''), icon: project.has(k) ? 'edit' : 'circle-outline' }))),
      sec('ignore', 'Ignored paths', 'eye-closed', (c.ignore || []).map((g) => ({ label: g, icon: 'eye-closed' }))),
    ];
    return out;
  }

  /** The parts at the top, their sections, then rows. */
  getChildren(n?: Node): Node[] {
    if (!n) return this.store.index?.design ? TABS.map(([id, label, icon, tooltip]) => ({ kind: 'tab' as const, id, label: vscode.l10n.t(label), icon, tooltip: vscode.l10n.t(tooltip) })) : [];
    if (n.kind === 'tab') return this.sections(n.id);
    if (n.kind === 'section') return n.items.map((it) => ({ kind: 'item', it }));
    return (n.it.children || []).map((it) => ({ kind: 'item', it }));
  }

  /** A part, a section (with its count) or a row (opens the code it names, or runs its command). */
  getTreeItem(n: Node): vscode.TreeItem {
    if (n.kind === 'tab') {
      const t = new vscode.TreeItem(n.label, n.id === 'overview' ? vscode.TreeItemCollapsibleState.Expanded : vscode.TreeItemCollapsibleState.Collapsed);
      t.id = `tab:${n.id}`; t.iconPath = new vscode.ThemeIcon(n.icon); t.tooltip = n.tooltip; t.description = n.tooltip;
      return t;
    }
    if (n.kind === 'section') {
      const t = new vscode.TreeItem(n.label, n.id === 'score' ? vscode.TreeItemCollapsibleState.Expanded : n.items.length ? vscode.TreeItemCollapsibleState.Collapsed : vscode.TreeItemCollapsibleState.None);
      t.id = `d:${n.id}`; t.iconPath = new vscode.ThemeIcon(n.icon); if (n.tooltip) t.tooltip = n.tooltip;
      if (n.count != null && n.count >= 0) t.description = `${n.count}`;
      return t;
    }
    const it = n.it;
    const t = new vscode.TreeItem(it.label, it.children?.length ? vscode.TreeItemCollapsibleState.Collapsed : vscode.TreeItemCollapsibleState.None);
    t.description = it.description; t.tooltip = it.tooltip || it.label;
    if (it.icon) t.iconPath = new vscode.ThemeIcon(it.icon);
    if (it.command) t.command = it.command;
    else if (it.target) t.command = { command: 'codeatlas.design.reveal', title: 'Open', arguments: [it.target, it.line] };
    return t;
  }

  /** Where a node is: its file and line (symbols take the file of their nearest ancestor with a path). */
  locate(id: string): { file: string; line?: number } | null {
    let n = this.node(id); const line = n?.line;
    while (n && !n.path) n = n.parent ? this.node(n.parent) : undefined;
    return n && n.path ? { file: n.path, line } : null;
  }
}

/** Register the Design view, its tab switch and the design.yml commands: open, defaults, and Save Design Config (validated first; errors go to Problems and an invalid file is not saved). A saved valid design.yml re-indexes. */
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
  cmd('codeatlas.design.defaults', async () => {
    if (!store.root) return;
    const c = await store.core.call<DesignConfig>('designConfigGet', store.root, '');
    const doc = await vscode.workspace.openTextDocument({ language: 'yaml', content: `# The default design.yml (what applies when the project sets nothing). Read only: copy what you need into ${c.file}.\n${c.defaults}` });
    await vscode.window.showTextDocument(doc, { preview: true });
  });
  // Save design.yml: validate first (YAML, known keys, unique and known layers, positive limits); refuse an invalid one with the reasons
  const problems = vscode.languages.createDiagnosticCollection('codeatlas-design');
  ctx.subscriptions.push(problems);
  /** Is a document the repository's design.yml (saved or not yet)? */
  const isDesign = (d: vscode.TextDocument) => /(^|[\\/])codeatlas[\\/]design\.ya?ml$/.test(d.uri.fsPath) && !!store.root && d.uri.fsPath.startsWith(store.root);
  cmd('codeatlas.design.save', async () => {
    const ed = vscode.window.activeTextEditor;
    if (!ed || !store.root || !isDesign(ed.document)) return vscode.commands.executeCommand('workbench.action.files.save');
    const errors = store.core.lib<DesignParse>('main/design.js').parseDesignConfig(ed.document.getText()).errors || [];
    problems.set(ed.document.uri, errors.map((e) => { const m = /line (\d+)/i.exec(e); const l = m ? Math.max(0, Number(m[1]) - 1) : 0; const dg = new vscode.Diagnostic(new vscode.Range(l, 0, l, Number.MAX_SAFE_INTEGER), e, vscode.DiagnosticSeverity.Error); dg.source = 'Code Atlas'; return dg; }));
    if (errors.length) { void vscode.window.showErrorMessage(vscode.l10n.t('design.yml is not valid, so it was not saved: {0}', errors.slice(0, 3).join('; '))); return; }
    if (ed.document.isUntitled) {
      // a suggestion or draft: written through the engine (validated again), then opened from disk
      try { const rel = await store.core.call<string>('designConfigWrite', store.root, '', ed.document.getText()); await vscode.commands.executeCommand('workbench.action.revertAndCloseActiveEditor'); await vscode.window.showTextDocument(store.uri(rel)); } catch (e) { void vscode.window.showErrorMessage(`Code Atlas: ${e instanceof Error ? e.message : String(e)}`); return; }
      void store.build({ incremental: true });
    } else await ed.document.save();
  });
  ctx.subscriptions.push(vscode.workspace.onDidSaveTextDocument((d) => {
    // a saved design.yml changes the design analysis: re-check it, then re-analyse when it is valid
    if (!isDesign(d)) return;
    const errors = store.core.lib<DesignParse>('main/design.js').parseDesignConfig(d.getText()).errors || [];
    problems.set(d.uri, errors.map((e) => { const dg = new vscode.Diagnostic(new vscode.Range(0, 0, 0, 1), e, vscode.DiagnosticSeverity.Error); dg.source = 'Code Atlas'; return dg; }));
    if (errors.length) void vscode.window.showErrorMessage(vscode.l10n.t('design.yml is not valid; the design was not re-analysed: {0}', errors.slice(0, 3).join('; ')));
    else void store.build({ incremental: true });
  }));
}
