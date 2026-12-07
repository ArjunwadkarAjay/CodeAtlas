/*
 * Findings, natively: a tree view grouped by rule, file, category or severity
 * (with checkboxes to select findings), the same findings as diagnostics in
 * the Problems panel and the editor, and code actions on them (not useful,
 * false positive, about the rule). Baselining and the hidden-findings toggle
 * work as in the Electron Findings panel; feedback goes through the engine
 * (findingFeedback, baselineWrite), never into the repository.
 */
import * as vscode from 'vscode';
import type { AtlasStore } from '../store';
import type { Finding, SharedAggregate } from '../types';

/** How the tree groups findings. */
export type GroupBy = 'rule' | 'file' | 'category' | 'severity';

/** Severities, worst first. */
const SEVERITIES = ['error', 'warning', 'info', 'hint'] as const;

/** A finding's stable key (its fingerprint, or rule, file and line). */
export const findingKey = (f: Finding) => f.fp || `${f.rule}|${f.file}|${f.line}`;


/** The Codicon of a severity. */
const sevIcon = (s: string) => new vscode.ThemeIcon(s === 'error' ? 'error' : s === 'warning' ? 'warning' : s === 'info' ? 'info' : 'lightbulb',
  new vscode.ThemeColor(s === 'error' ? 'problemsErrorIcon.foreground' : s === 'warning' ? 'problemsWarningIcon.foreground' : 'problemsInfoIcon.foreground'));

/** A diagnostic severity for a finding severity. */
const diagSeverity = (s: string) => s === 'error' ? vscode.DiagnosticSeverity.Error : s === 'warning' ? vscode.DiagnosticSeverity.Warning : s === 'info' ? vscode.DiagnosticSeverity.Information : vscode.DiagnosticSeverity.Hint;

/** A tree node: a group of findings, or one finding. */
type Node = { kind: 'group'; key: string; label: string; items: Finding[] } | { kind: 'finding'; f: Finding };

/** The Findings tree: groups, then findings; checkboxes select findings. */
export class FindingsTree implements vscode.TreeDataProvider<Node> {
  groupBy: GroupBy = 'rule';
  /** Keys of the checked findings. */
  readonly selected = new Set<string>();
  private readonly changed = new vscode.EventEmitter<Node | undefined>();
  readonly onDidChangeTreeData = this.changed.event;

  /** Redraw whenever the store changes. */
  constructor(private readonly store: AtlasStore) { store.onDidChange(() => this.refresh()); }

  /** Redraw the whole tree (and drop selected findings that are gone). */
  refresh(): void {
    const keys = new Set(this.store.findings().map(findingKey));
    for (const k of [...this.selected]) if (!keys.has(k)) this.selected.delete(k);
    void vscode.commands.executeCommand('setContext', 'codeatlas.findingsSelected', this.selected.size > 0);
    this.changed.fire(undefined);
  }

  /** The rule's short title (src/shared/aggregate.ts ruleTitleOf), from the index's rule summary. */
  private ruleTitle(id: string): string {
    const r = (this.store.index?.rules || []).find((x) => x.id === id);
    return this.store.core.lib<SharedAggregate>('shared/aggregate.js').ruleTitleOf(id, r ? r.message : '');
  }

  /** Group the shown findings by the current grouping, worst groups first. */
  groups(): Node[] {
    const map = new Map<string, Finding[]>();
    for (const f of this.store.findings()) {
      const k = this.groupBy === 'rule' ? f.rule : this.groupBy === 'file' ? f.file : this.groupBy === 'category' ? this.store.core.lib<SharedAggregate>('shared/aggregate.js').findingCategory(f) : f.severity;
      const g = map.get(k); if (g) g.push(f); else map.set(k, [f]);
    }
    /** The rank of a group's worst severity. */
    const worst = (items: Finding[]) => Math.min(...items.map((f) => SEVERITIES.indexOf(f.severity)));
    return [...map].sort((a, b) => worst(a[1]) - worst(b[1]) || b[1].length - a[1].length || a[0].localeCompare(b[0]))
      .map(([key, items]) => ({ kind: 'group', key, items, label: this.groupBy === 'rule' ? this.ruleTitle(key) : key }));
  }

  /** The groups at the top, the findings of a group below it. */
  getChildren(n?: Node): Node[] {
    if (!n) return this.groups();
    if (n.kind === 'group') return [...n.items].sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line).map((f) => ({ kind: 'finding', f }));
    return [];
  }

  /** A group (title, count, worst severity, checkbox) or a finding (message, place, tooltip with the rule's note, checkbox, opens the code). */
  getTreeItem(n: Node): vscode.TreeItem {
    if (n.kind === 'group') {
      const t = new vscode.TreeItem(n.label, vscode.TreeItemCollapsibleState.Collapsed);
      t.id = `g:${this.groupBy}:${n.key}`;
      t.description = `${n.items.length}`;
      const sev = SEVERITIES[Math.min(...n.items.map((f) => SEVERITIES.indexOf(f.severity)))] || 'info';
      t.iconPath = this.groupBy === 'file' ? vscode.ThemeIcon.File : sevIcon(sev);
      if (this.groupBy === 'file') t.resourceUri = this.store.uri(n.key);
      t.tooltip = this.groupBy === 'rule' ? `${n.label}\nRule: ${n.key}` : n.label;
      t.contextValue = this.groupBy === 'rule' ? 'findingGroup.rule' : 'findingGroup';
      const checked = n.items.filter((f) => this.selected.has(findingKey(f))).length;
      t.checkboxState = checked === n.items.length ? vscode.TreeItemCheckboxState.Checked : vscode.TreeItemCheckboxState.Unchecked;
      return t;
    }
    const f = n.f;
    const name = f.file.split('/').pop() || f.file;
    const t = new vscode.TreeItem(f.message, vscode.TreeItemCollapsibleState.None);
    t.id = `f:${this.groupBy}:${findingKey(f)}`;
    t.description = this.groupBy === 'rule' ? `${name}:${f.line}` : this.groupBy === 'file' ? `line ${f.line} · ${f.rule}` : `${name}:${f.line} · ${f.rule}`;
    t.iconPath = sevIcon(f.severity);
    const md = new vscode.MarkdownString();
    md.appendMarkdown(`**${f.message}**\n\n`);
    md.appendText(`${f.rule} · ${f.severity} · ${f.file}:${f.line}${f.node ? ` · in ${f.node}` : ''}`);
    if (f.note) md.appendMarkdown('\n\n').appendText(f.note);
    if (f.baselined) md.appendMarkdown('\n\n*Baselined (recorded in codeatlas/baseline.json).*');
    if (f.fp && this.store.feedback.dismissed.includes(f.fp)) md.appendMarkdown('\n\n*Dismissed as not useful or a false positive.*');
    t.tooltip = md;
    const hidden = this.store.isHidden(f);
    t.contextValue = hidden ? 'finding.hidden' : f.fp ? 'finding' : 'finding.nofp';
    t.checkboxState = this.selected.has(findingKey(f)) ? vscode.TreeItemCheckboxState.Checked : vscode.TreeItemCheckboxState.Unchecked;
    t.command = { command: 'codeatlas.findings.open', title: 'Open', arguments: [f] };
    return t;
  }

  /** Check or uncheck findings and groups. */
  setChecked(items: readonly [Node, vscode.TreeItemCheckboxState][]): void {
    for (const [n, state] of items) {
      const list = n.kind === 'group' ? n.items : [n.f];
      for (const f of list) { if (state === vscode.TreeItemCheckboxState.Checked) this.selected.add(findingKey(f)); else this.selected.delete(findingKey(f)); }
    }
    this.refresh();
  }

  /** The selected findings, in tree order. */
  selection(): Finding[] { return this.store.findings().filter((f) => this.selected.has(findingKey(f))); }
}

/** The findings at a place, for the code actions of a diagnostic. */
function findingsAt(store: AtlasStore, uri: vscode.Uri, line: number, rule: string): Finding[] {
  if (!store.root) return [];
  const rel = vscode.workspace.asRelativePath(uri, false);
  return store.allFindings().filter((f) => f.file === rel && f.line - 1 === line && f.rule === rule);
}

/** Show findings as diagnostics: in the Problems panel and as squiggles in the editor. Hidden findings are left out. */
function publishDiagnostics(store: AtlasStore, coll: vscode.DiagnosticCollection): void {
  coll.clear();
  const byFile = new Map<string, vscode.Diagnostic[]>();
  for (const f of store.findings()) {
    if (store.isHidden(f)) continue;
    const range = new vscode.Range(Math.max(0, f.line - 1), 0, Math.max(0, (f.endLine || f.line) - 1), Number.MAX_SAFE_INTEGER);
    const d = new vscode.Diagnostic(range, f.message, diagSeverity(f.severity));
    d.source = 'Code Atlas';
    d.code = f.rule;
    const list = byFile.get(f.file); if (list) list.push(d); else byFile.set(f.file, [d]);
  }
  coll.set([...byFile].map(([file, list]) => [store.uri(file), list] as [vscode.Uri, vscode.Diagnostic[]]));
}

/** Quick fixes on Code Atlas diagnostics: not useful, false positive, about the rule. */
class FindingActions implements vscode.CodeActionProvider {
  static readonly kinds = [vscode.CodeActionKind.QuickFix];
  /** Read findings from the store. */
  constructor(private readonly store: AtlasStore) {}
  /** The quick fixes of the Code Atlas diagnostics in a range. */
  provideCodeActions(doc: vscode.TextDocument, _r: vscode.Range, ctx: vscode.CodeActionContext): vscode.CodeAction[] {
    const out: vscode.CodeAction[] = [];
    for (const d of ctx.diagnostics) {
      if (d.source !== 'Code Atlas') continue;
      const rule = String(typeof d.code === 'object' ? d.code.value : d.code);
      for (const f of findingsAt(this.store, doc.uri, d.range.start.line, rule)) {
        if (f.fp) {
          const a = new vscode.CodeAction(`Not useful: hide this finding (${rule})`, vscode.CodeActionKind.QuickFix);
          a.diagnostics = [d]; a.command = { command: 'codeatlas.findings.dismiss', title: a.title, arguments: [f] };
          const b = new vscode.CodeAction(`False positive: the code is right here (${rule})…`, vscode.CodeActionKind.QuickFix);
          b.diagnostics = [d]; b.command = { command: 'codeatlas.findings.falsePositive', title: b.title, arguments: [f] };
          out.push(a, b);
        }
        const c = new vscode.CodeAction(`About the rule ${rule}`, vscode.CodeActionKind.Empty);
        c.diagnostics = [d]; c.command = { command: 'codeatlas.rules.open', title: c.title, arguments: [rule] };
        out.push(c);
      }
    }
    return out;
  }
}

/** The finding behind a command's argument: a tree node or a finding. */
const asFinding = (x: unknown): Finding | null => {
  const n = x as { kind?: string; f?: Finding; rule?: string };
  return n && n.kind === 'finding' && n.f ? n.f : n && typeof n.rule === 'string' ? n as Finding : null;
};

/** Register the Findings view, its diagnostics and code actions, and the findings commands. */
export function registerFindings(ctx: vscode.ExtensionContext, store: AtlasStore): FindingsTree {
  const tree = new FindingsTree(store);
  const view = vscode.window.createTreeView('codeatlas.findings', { treeDataProvider: tree, showCollapseAll: true, manageCheckboxStateManually: true });
  const coll = vscode.languages.createDiagnosticCollection('codeatlas');
  /** Update the view's badge, message and the diagnostics from the store. */
  const update = () => {
    const shown = store.findings();
    const hidden = store.allFindings().length - store.findings().filter((f) => !store.isHidden(f)).length;
    view.badge = shown.length ? { value: shown.length, tooltip: `${shown.length} findings` } : undefined;
    view.message = !store.index ? undefined : !shown.length ? (hidden ? `No findings shown (${hidden} hidden: baselined, not useful or false positives).` : 'No findings.') : undefined;
    view.description = hidden && !store.showHidden ? `${hidden} hidden` : undefined;
    publishDiagnostics(store, coll);
  };
  /** Record a feedback change and reload the feedback. */
  const feedback = async (change: object, done: string) => {
    if (!store.root) return;
    try { await store.core.call('findingFeedback', store.root, change); await store.reloadFeedback(); vscode.window.setStatusBarMessage(done, 3000); }
    catch (e) { void vscode.window.showErrorMessage(`Code Atlas: ${e instanceof Error ? e.message : String(e)}`); }
  };
  /** Register one command. */
  const cmd = (id: string, fn: (...a: any[]) => unknown) => ctx.subscriptions.push(vscode.commands.registerCommand(id, fn)); // eslint-disable-line @typescript-eslint/no-explicit-any

  ctx.subscriptions.push(view, coll, store.onDidChange(update),
    view.onDidChangeCheckboxState((e) => tree.setChecked(e.items)),
    vscode.languages.registerCodeActionsProvider({ scheme: 'file' }, new FindingActions(store), { providedCodeActionKinds: FindingActions.kinds }));

  cmd('codeatlas.view.findings', () => vscode.commands.executeCommand('codeatlas.findings.focus'));
  cmd('codeatlas.findings.open', async (x: unknown) => {
    const f = asFinding(x); if (!f) return;
    const line = Math.max(0, f.line - 1);
    await vscode.window.showTextDocument(store.uri(f.file), { selection: new vscode.Range(line, 0, line, 0), preview: true });
  });
  for (const g of ['rule', 'file', 'category', 'severity'] as GroupBy[]) {
    cmd(`codeatlas.findings.groupBy.${g}`, () => { tree.groupBy = g; void vscode.commands.executeCommand('setContext', 'codeatlas.findingsGroupBy', g); tree.refresh(); });
  }
  void vscode.commands.executeCommand('setContext', 'codeatlas.findingsGroupBy', tree.groupBy);
  cmd('codeatlas.findings.showBaselined', () => store.setShowHidden(true));
  cmd('codeatlas.findings.hideBaselined', () => store.setShowHidden(false));
  cmd('codeatlas.findings.selectAll', () => { for (const f of store.findings()) tree.selected.add(findingKey(f)); tree.refresh(); });
  cmd('codeatlas.findings.clearSelection', () => { tree.selected.clear(); tree.refresh(); });
  cmd('codeatlas.findings.dismiss', (x: unknown) => { const f = asFinding(x); if (f && f.fp) return feedback({ dismiss: { rule: f.rule, fp: f.fp } }, `Hidden as not useful (${f.rule})`); });
  cmd('codeatlas.findings.restore', (x: unknown) => { const f = asFinding(x); if (f && f.fp) return feedback({ undismiss: { rule: f.rule, fp: f.fp } }, `Brought back (${f.rule})`); });
  cmd('codeatlas.findings.falsePositive', async (x: unknown) => {
    const f = asFinding(x); if (!f || !f.fp) return;
    const reason = await vscode.window.showInputBox({ title: 'False positive: why is the code right here?', prompt: 'Optional — it helps improve the rule', placeHolder: 'e.g. the value is checked two lines above' });
    if (reason === undefined) return;
    return feedback({ falsePositive: { rule: f.rule, fp: f.fp, file: f.file, line: f.line, reason } }, `Marked as a false positive (${f.rule})`);
  });
  cmd('codeatlas.findings.aboutRule', (x: unknown) => {
    const n = x as { kind?: string; key?: string };
    const id = n && n.kind === 'group' ? n.key : asFinding(x)?.rule;
    if (id) return vscode.commands.executeCommand('codeatlas.rules.open', id);
  });
  cmd('codeatlas.findings.baseline', async () => {
    if (!store.root || !store.index) return;
    const sel = tree.selection();
    const rules = sel.length ? [...new Set(sel.map((f) => f.rule))] : null;
    const ok = await vscode.window.showInformationMessage(
      rules ? `Baseline the current findings of ${rules.length} rule(s)? They are recorded in codeatlas/baseline.json and only new findings show.` : 'Baseline every current finding? They are recorded in codeatlas/baseline.json and only new findings show.',
      { modal: true }, 'Baseline');
    if (ok !== 'Baseline') return;
    try {
      const b = await store.core.call<{ file: string; added: number }>('baselineWrite', store.root, '', rules);
      void vscode.window.showInformationMessage(`Recorded ${b.added} finding(s) in ${b.file}; re-checking…`);
      await store.build({ incremental: true });
    } catch (e) { void vscode.window.showErrorMessage(`Code Atlas: ${e instanceof Error ? e.message : String(e)}`); }
  });
  update();
  return tree;
}
