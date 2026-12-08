/*
 * Findings, natively: a tree view grouped by rule, file, category or severity
 * (with checkboxes to select findings), filtered by severity, category and a
 * search (the graph's finding badges follow the same filters), with the
 * totals and how many rules ran in the view's description; each finding
 * expands to the rule behind it (origin, file, note, the rule's fix as a diff
 * preview, About / Customize / Turn off / Severity / Refine with AI). The same
 * findings are diagnostics in the Problems panel and the editor, with code
 * actions (apply the rule's fix, fix with AI, not useful, false positive,
 * about the rule). Baselining and the hidden-findings toggle work as in the
 * Electron Findings panel; feedback goes through the engine (findingFeedback,
 * baselineWrite), never into the repository.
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

/** The finding categories: label and what they hold (as the app's Findings pills). */
export const CATEGORIES: Record<string, [string, string]> = {
  docs: ['Docs', 'Missing docstrings, doc comments, file headers and folder READMEs'],
  design: ['Design', 'Code design: dependency cycles, layer rules, long or large code and smells'],
  rules: ['Project', 'Your own rules in codeatlas/rules/ and the extra rules folder'],
  health: ['Health', 'Code health: complexity, CRAP (with coverage), maintainability, duplication, growth, git hotspots and hidden coupling'],
  security: ['Security', 'Security weaknesses from the standards pack (CWE / OWASP Top 10:2025 tagged), when the project turns it on'],
  external: ['Other analyzers', 'Results of other analyzers read from their SARIF reports'],
};

/** What the list shows: hidden severities, one category only (or all), and a search. */
export interface FindingsFilter { hiddenSeverities: Set<string>; category: string; query: string }

/** A line under a finding: the rule behind it, its note, the fix preview, or an action. */
interface Detail { label: string; description?: string; tooltip?: string | vscode.MarkdownString; icon: string; command?: vscode.Command }
/** A tree node: a group of findings, one finding, or a detail line under a finding. */
type Node = { kind: 'group'; key: string; label: string; items: Finding[] } | { kind: 'finding'; f: Finding } | { kind: 'detail'; d: Detail };

/** The Findings tree: groups, then findings (each with its details and actions); checkboxes select findings; severity, category and text filters narrow what is shown. */
export class FindingsTree implements vscode.TreeDataProvider<Node> {
  groupBy: GroupBy = 'rule';
  /** The list's filters (the graph's badges follow them). */
  readonly filter: FindingsFilter = { hiddenSeverities: new Set(), category: '', query: '' };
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

  /** A finding's category. */
  category(f: Finding): string { return this.store.core.lib<SharedAggregate>('shared/aggregate.js').findingCategory(f); }

  /** The shown findings the filters and the search let through. */
  shown(): Finding[] {
    const q = this.filter.query.trim().toLowerCase();
    return this.store.findings().filter((f) => !this.filter.hiddenSeverities.has(f.severity) && (!this.filter.category || this.category(f) === this.filter.category)
      && (!q || `${f.message} ${f.rule} ${f.file} ${this.ruleTitle(f.rule)}`.toLowerCase().includes(q)));
  }

  /** Is any filter on? */
  filtered(): boolean { return this.filter.hiddenSeverities.size > 0 || !!this.filter.category || !!this.filter.query.trim(); }

  /** Group the shown findings (after the filters) by the current grouping, worst groups first. */
  groups(): Node[] {
    const map = new Map<string, Finding[]>();
    for (const f of this.shown()) {
      const k = this.groupBy === 'rule' ? f.rule : this.groupBy === 'file' ? f.file : this.groupBy === 'category' ? this.store.core.lib<SharedAggregate>('shared/aggregate.js').findingCategory(f) : f.severity;
      const g = map.get(k); if (g) g.push(f); else map.set(k, [f]);
    }
    /** The rank of a group's worst severity. */
    const worst = (items: Finding[]) => Math.min(...items.map((f) => SEVERITIES.indexOf(f.severity)));
    return [...map].sort((a, b) => worst(a[1]) - worst(b[1]) || b[1].length - a[1].length || a[0].localeCompare(b[0]))
      .map(([key, items]) => ({ kind: 'group', key, items, label: this.groupBy === 'rule' ? this.ruleTitle(key) : key }));
  }

  /** The groups at the top, the findings of a group below it, and a finding's details (rule, origin, note, fix preview, actions) below it. */
  getChildren(n?: Node): Node[] {
    if (!n) return this.groups();
    if (n.kind === 'group') return [...n.items].sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line).map((f) => ({ kind: 'finding', f }));
    if (n.kind === 'finding') return this.details(n.f).map((d) => ({ kind: 'detail', d }));
    return [];
  }

  /** The rule behind a finding (origin, file, note), its fix as a diff preview, and the rule's actions. */
  private details(f: Finding): Detail[] {
    const r = (this.store.index?.rules || []).find((x) => x.id === f.rule) as { kind?: string; message?: string; source?: string; matches?: number } | undefined;
    const src = r?.source || '';
    const origin = /(^|\/)codeatlas\/rules\//.test(src) ? 'Project' : !src || src === 'builtin' || r?.kind === 'builtin' ? 'Built-in check' : /(^|\/)rules\//.test(src) ? 'Default' : 'Extra folder';
    const out: Detail[] = [{ label: this.ruleTitle(f.rule), description: `${f.rule} · ${origin}${src && src !== 'builtin' ? ` · ${src.split(/[\\/]/).slice(-3).join('/')}` : ''}${r?.matches != null ? ` · ${r.matches} found` : ''}`, icon: 'law', tooltip: f.note || f.message, command: { command: 'codeatlas.rules.open', title: 'About the rule', arguments: [f.rule] } }];
    if (f.note) out.push({ label: f.note, icon: 'lightbulb', tooltip: f.note });
    if (f.fix != null && f.text != null) {
      /** The rule's fix as a unified diff of the matched text (shared/diff.ts), for the fix preview tooltip. */
      const diff = this.store.core.lib<{ unifiedDiff(a: string, b: string, file: string, ctx?: number): string }>('shared/diff.js').unifiedDiff(f.text, f.fix, f.file, 2);
      out.push({ label: 'Fix preview', description: 'the rule\'s suggested fix', icon: 'diff', tooltip: new vscode.MarkdownString().appendCodeblock(diff.split('\n').filter((l) => !/^(---|\+\+\+)/.test(l)).join('\n'), 'diff'), command: { command: 'codeatlas.findings.previewFix', title: 'Preview fix', arguments: [f] } });
    }
    out.push(
      { label: 'Fix with AI', icon: 'sparkle', command: { command: 'codeatlas.findings.fixOne', title: 'Fix', arguments: [f] } },
      ...(this.category(f) === 'docs' ? [{ label: 'Add docs', icon: 'edit', command: { command: 'codeatlas.findings.fixOne', title: 'Add docs', arguments: [f] } }] : []),
      { label: 'Customize the rule', description: 'copy it into this project', icon: 'copy', command: { command: 'codeatlas.rules.customize', title: 'Customize', arguments: [f.rule] } },
      { label: 'Refine the rule with AI', description: 'from its false positives', icon: 'wand', command: { command: 'codeatlas.rules.refine', title: 'Refine', arguments: [f.rule] } },
      { label: 'Severity…', description: f.severity, icon: 'symbol-enum', command: { command: 'codeatlas.rules.severity', title: 'Severity', arguments: [f.rule] } },
      { label: 'Turn the rule off', description: 'in codeatlas/rules.yml', icon: 'circle-slash', command: { command: 'codeatlas.rules.disable', title: 'Turn off', arguments: [f.rule] } });
    return out;
  }

  /** A group (title, count, worst severity, checkbox), a finding (message, place, tooltip with the rule's note, checkbox, opens the code) or a detail line (runs its action). */
  getTreeItem(n: Node): vscode.TreeItem {
    if (n.kind === 'detail') {
      const t = new vscode.TreeItem(n.d.label, vscode.TreeItemCollapsibleState.None);
      t.description = n.d.description; t.tooltip = n.d.tooltip; t.iconPath = new vscode.ThemeIcon(n.d.icon); t.command = n.d.command; t.contextValue = 'findingDetail';
      return t;
    }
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
    const t = new vscode.TreeItem(f.message, vscode.TreeItemCollapsibleState.Collapsed);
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

  /** Check or uncheck findings and groups (detail lines have no checkbox). */
  setChecked(items: readonly [Node, vscode.TreeItemCheckboxState][]): void {
    for (const [n, state] of items) {
      if (n.kind === 'detail') continue;
      const list = n.kind === 'group' ? n.items : [n.f];
      for (const f of list) { if (state === vscode.TreeItemCheckboxState.Checked) this.selected.add(findingKey(f)); else this.selected.delete(findingKey(f)); }
    }
    this.refresh();
  }

  /** The selected findings, in tree order. */
  selection(): Finding[] { return this.store.findings().filter((f) => this.selected.has(findingKey(f))); }
}

/** A file's text with a finding's rule fix applied (its matched text replaced, searched from the finding's line), or null when the text is no longer there. */
export function withRuleFix(text: string, f: Finding): { text: string; start: number; end: number } | null {
  if (f.fix == null || f.text == null || !f.text) return null;
  let off = 0;
  for (let i = 1; i < f.line && off >= 0; i++) off = text.indexOf('\n', off) + 1;
  let at = text.indexOf(f.text, Math.max(0, off));
  if (at < 0) at = text.indexOf(f.text);
  if (at < 0) return null;
  return { text: text.slice(0, at) + f.fix + text.slice(at + f.text.length), start: at, end: at + f.text.length };
}

/** The findings at a place, for the code actions of a diagnostic. The file's path is the one the shown index uses (with the repository prefix in a workspace). */
function findingsAt(store: AtlasStore, uri: vscode.Uri, line: number, rule: string): Finding[] {
  const rel = store.relOf(uri);
  if (!rel) return [];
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

/** Quick fixes on Code Atlas diagnostics: apply the rule's fix (preferred), preview it, fix with AI, not useful, false positive, about the rule. */
class FindingActions implements vscode.CodeActionProvider {
  static readonly kinds = [vscode.CodeActionKind.QuickFix];
  /** Read findings from the store. */
  constructor(private readonly store: AtlasStore) {}
  /** The quick fixes of the Code Atlas diagnostics in a range; a finding with a rule fix gets Apply (a WorkspaceEdit) and Preview. */
  provideCodeActions(doc: vscode.TextDocument, _r: vscode.Range, ctx: vscode.CodeActionContext): vscode.CodeAction[] {
    const out: vscode.CodeAction[] = [];
    for (const d of ctx.diagnostics) {
      if (d.source !== 'Code Atlas') continue;
      const rule = String(typeof d.code === 'object' ? d.code.value : d.code);
      for (const f of findingsAt(this.store, doc.uri, d.range.start.line, rule)) {
        const fixed = withRuleFix(doc.getText(), f);
        if (fixed) {
          const a = new vscode.CodeAction(`Apply the rule's fix (${rule})`, vscode.CodeActionKind.QuickFix);
          a.diagnostics = [d]; a.isPreferred = true;
          a.edit = new vscode.WorkspaceEdit();
          a.edit.replace(doc.uri, new vscode.Range(doc.positionAt(fixed.start), doc.positionAt(fixed.end)), f.fix!);
          const p = new vscode.CodeAction(`Preview the rule's fix (${rule})`, vscode.CodeActionKind.QuickFix);
          p.diagnostics = [d]; p.command = { command: 'codeatlas.findings.previewFix', title: p.title, arguments: [f] };
          out.push(a, p);
        }
        const ai = new vscode.CodeAction(`Fix with AI (${rule})`, vscode.CodeActionKind.QuickFix);
        ai.diagnostics = [d]; ai.command = { command: 'codeatlas.findings.fixOne', title: ai.title, arguments: [f] };
        out.push(ai);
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

/** Register the Findings view, its diagnostics and code actions, the filters, the fix preview, and the findings commands. Feedback and Baseline follow an open workspace (Baseline writes one file per repository). */
export function registerFindings(ctx: vscode.ExtensionContext, store: AtlasStore): FindingsTree {
  const tree = new FindingsTree(store);
  // the fixed text of a file for the fix preview (read only)
  const fixes = new Map<string, string>();
  const fixChanged = new vscode.EventEmitter<vscode.Uri>();
  /** The preview document of a file's fixed text. */
  const fixUri = (u: vscode.Uri) => vscode.Uri.from({ scheme: 'codeatlas-fix', path: u.path, query: u.toString() });
  ctx.subscriptions.push(fixChanged, vscode.workspace.registerTextDocumentContentProvider('codeatlas-fix', { onDidChange: fixChanged.event, provideTextDocumentContent: (u) => fixes.get(u.query) ?? '' }));
  const view = vscode.window.createTreeView('codeatlas.findings', { treeDataProvider: tree, showCollapseAll: true, manageCheckboxStateManually: true });
  const coll = vscode.languages.createDiagnosticCollection('codeatlas');
  /** Update the view's badge, description (counts per severity, rules that ran), message (why it is empty or filtered) and the diagnostics from the store. */
  const update = () => {
    const all = store.findings();
    const shown = tree.shown();
    const hidden = store.allFindings().length - store.findings().filter((f) => !store.isHidden(f)).length;
    const ran = (store.index?.rules || []).filter((r) => r.kind === 'finding');
    const hit = ran.filter((r) => r.matches > 0).length;
    const sev = SEVERITIES.map((sv) => [sv, all.filter((f) => f.severity === sv).length] as const).filter(([, c]) => c);
    view.badge = shown.length ? { value: shown.length, tooltip: `${shown.length} findings` } : undefined;
    view.message = !store.index ? undefined
      : !all.length ? (hidden ? `No findings shown (${hidden} hidden: baselined, not useful or false positives).` : ran.length ? `No problems found. ${ran.length} rules checked this repository.` : 'No rules ran. Check the indexing settings or add rules in codeatlas/rules/.')
        : !shown.length ? (tree.filter.query ? `Nothing matches "${tree.filter.query}".` : 'Every finding is hidden by the filters.')
          : tree.filtered() ? `Filtered: ${shown.length} of ${all.length}${tree.filter.category ? ` · ${CATEGORIES[tree.filter.category]?.[0] || tree.filter.category}` : ''}${tree.filter.hiddenSeverities.size ? ` · hiding ${[...tree.filter.hiddenSeverities].join(', ')}` : ''}${tree.filter.query ? ` · "${tree.filter.query}"` : ''}` : undefined;
    view.description = [sev.map(([s, c]) => `${c} ${s}`).join(' · '), ran.length ? `rules ran: ${ran.length} (${hit} with matches)` : '', hidden && !store.showHidden ? `${hidden} hidden` : ''].filter(Boolean).join(' — ');
    void vscode.commands.executeCommand('setContext', 'codeatlas.findingsFiltered', tree.filtered());
    publishDiagnostics(store, coll);
  };
  /** Apply the filters to the list and the graph's finding badges. */
  const filtersChanged = () => {
    tree.refresh(); update();
    const cats = Object.keys(CATEGORIES);
    void vscode.commands.executeCommand('codeatlas.graph.findingFilters', { hiddenSeverities: [...tree.filter.hiddenSeverities], hiddenCategories: tree.filter.category ? cats.filter((c) => c !== tree.filter.category) : [] });
  };
  /** Record a feedback change and reload the feedback. In a workspace the engine sends it to the repository owning the finding's file. */
  const feedback = async (change: object, done: string) => {
    const key = store.key();
    if (!key) return;
    try { await store.core.call('findingFeedback', key, change); await store.reloadFeedback(); vscode.window.setStatusBarMessage(done, 3000); }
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
  cmd('codeatlas.findings.filterSeverity', async () => {
    const all = store.findings();
    const pick = await vscode.window.showQuickPick(SEVERITIES.map((sv) => ({ label: sv, description: `${all.filter((f) => f.severity === sv).length}`, picked: !tree.filter.hiddenSeverities.has(sv) })), { canPickMany: true, title: 'Show these severities (list and graph)' });
    if (!pick) return;
    tree.filter.hiddenSeverities.clear(); for (const sv of SEVERITIES) if (!pick.some((p) => p.label === sv)) tree.filter.hiddenSeverities.add(sv);
    filtersChanged();
  });
  cmd('codeatlas.findings.filterCategory', async () => {
    const counts = new Map<string, number>(); for (const f of store.findings()) { const c = tree.category(f); counts.set(c, (counts.get(c) || 0) + 1); }
    const pick = await vscode.window.showQuickPick([{ label: 'All', id: '', description: `${store.findings().length}`, detail: undefined as string | undefined }, ...[...counts].sort((a, b) => b[1] - a[1]).map(([c, n]) => ({ label: CATEGORIES[c]?.[0] || c, id: c, description: `${n}`, detail: CATEGORIES[c]?.[1] }))], { title: 'Show one category (list and graph)' });
    if (!pick) return;
    tree.filter.category = pick.id; filtersChanged();
  });
  cmd('codeatlas.findings.search', async () => {
    const q = await vscode.window.showInputBox({ title: 'Search findings', prompt: 'Message, rule, file or the problem\'s title (empty: show all)', value: tree.filter.query });
    if (q === undefined) return;
    tree.filter.query = q; filtersChanged();
  });
  cmd('codeatlas.findings.clearFilters', () => { tree.filter.hiddenSeverities.clear(); tree.filter.category = ''; tree.filter.query = ''; filtersChanged(); });
  cmd('codeatlas.findings.previewFix', async (x: unknown) => {
    const f = asFinding(x); if (!f) return;
    const uri = store.uri(f.file);
    const doc = await vscode.workspace.openTextDocument(uri);
    const fixed = withRuleFix(doc.getText(), f);
    if (!fixed) { void vscode.window.showWarningMessage('Code Atlas: the flagged code is no longer there; re-index.'); return; }
    fixes.set(uri.toString(), fixed.text); fixChanged.fire(fixUri(uri));
    await vscode.commands.executeCommand('vscode.diff', uri, fixUri(uri), `${f.file}: ${f.rule} fix (preview)`, { preview: true, selection: new vscode.Range(f.line - 1, 0, f.line - 1, 0) });
  });
  cmd('codeatlas.findings.fixOne', (x: unknown) => {
    const f = asFinding(x); if (!f) return;
    const docs = tree.category(f) === 'docs';
    return vscode.commands.executeCommand('workbench.action.chat.open', { query: `@codeatlas /${docs ? 'docs' : 'fix'} ${docs ? 'write the missing docs flagged' : 'fix the finding'} ${f.rule} at ${f.file}:${f.line}${f.node ? ` (${f.node})` : ''}: ${f.message}`, attachFiles: [store.uri(f.file)] });
  });
  cmd('codeatlas.findings.showBaselined', () => store.setShowHidden(true));
  cmd('codeatlas.findings.hideBaselined', () => store.setShowHidden(false));
  cmd('codeatlas.findings.selectAll', () => { for (const f of store.findings()) tree.selected.add(findingKey(f)); tree.refresh(); });
  cmd('codeatlas.findings.clearSelection', () => { tree.selected.clear(); tree.refresh(); });
  cmd('codeatlas.findings.dismiss', (x: unknown) => { const f = asFinding(x); if (f && f.fp) return feedback({ dismiss: { rule: f.rule, fp: f.fp, file: f.file } }, `Hidden as not useful (${f.rule})`); });
  cmd('codeatlas.findings.restore', (x: unknown) => { const f = asFinding(x); if (f && f.fp) return feedback({ undismiss: { rule: f.rule, fp: f.fp, file: f.file } }, `Brought back (${f.rule})`); });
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
    if (!store.key() || !store.index) return;
    const sel = tree.selection();
    const rules = sel.length ? [...new Set(sel.map((f) => f.rule))] : null;
    const ok = await vscode.window.showInformationMessage(
      rules ? `Baseline the current findings of ${rules.length} rule(s)? They are recorded in codeatlas/baseline.json and only new findings show.` : 'Baseline every current finding? They are recorded in codeatlas/baseline.json and only new findings show.',
      { modal: true }, 'Baseline');
    if (ok !== 'Baseline') return;
    try {
      // a workspace: each repository records its own findings
      let added = 0; const files: string[] = [];
      for (const r of store.repos()) {
        const b = await store.core.call<{ file: string; added: number }>('baselineWrite', store.key(), store.source.kind === 'workspace' ? r.root : '', rules);
        added += b.added; files.push(r.prefix ? `${r.prefix}/${b.file}` : b.file);
      }
      void vscode.window.showInformationMessage(`Recorded ${added} finding(s) in ${files.join(', ')}; re-checking…`);
      await store.refresh({ incremental: true });
    } catch (e) { void vscode.window.showErrorMessage(`Code Atlas: ${e instanceof Error ? e.message : String(e)}`); }
  });
  update();
  return tree;
}
