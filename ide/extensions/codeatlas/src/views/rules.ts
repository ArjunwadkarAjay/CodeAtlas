/*
 * Rules, natively: a tree of the project's rule set (Project, Bundled, Extra,
 * Analysis) by topic, where a checkbox turns a rule on or off and actions set
 * its severity, customize a bundled rule into the project, open a rule's YAML
 * (project rules in the editor, others read-only), delete a project rule, and
 * discover new rules and limits. Every change goes through the engine
 * (ruleConfigSet → codeatlas/rules.yml, ruleCustomize, discoverAdopt) on the
 * user's action, then the index is re-checked.
 */
import * as path from 'path';
import * as vscode from 'vscode';
import type { AtlasStore } from '../store';
import type { RuleEntry, RulesList, SharedAggregate } from '../types';

/** The group a rule is listed in, by origin. */
const ORIGIN: Record<string, string> = { project: 'Project', default: 'Bundled', extra: 'Extra', builtin: 'Analysis' };
/** What each group holds. */
const ORIGIN_DESC: Record<string, string> = {
  project: 'This project\'s own rules (codeatlas/rules/), committed with your code.',
  default: 'Ships with Code Atlas. Customize copies a rule into this project so you can change it.',
  extra: 'From the extra rules folder (codeatlas.rulesDir).',
  builtin: 'Computed by Code Atlas from the whole index (design analysis, folder docs). Tune it in codeatlas/design.yml.',
};
/** Topic labels inside a group. */
const TOPIC: Record<string, string> = { docs: 'Docs', design: 'Design', health: 'Health', security: 'Security', external: 'Other analyzers', project: 'Project', '': 'Other' };

/** The URI scheme of read-only rule documents (bundled, extra and analysis rules). */
export const RULE_SCHEME = 'codeatlas-rule';

/** A discovery suggestion as the quick pick shows it (src/shared/discover.ts Candidate, narrowed). */
type Candidate = { id: string; title: string; why: string; kind: string; severity: string; preview?: { matches: number } };

/** A tree node: an origin group, a topic, or a rule. */
type Node = { kind: 'origin'; origin: string; rules: RuleEntry[] } | { kind: 'topic'; origin: string; topic: string; rules: RuleEntry[] } | { kind: 'rule'; r: RuleEntry };

/** The Rules tree. Labels are translated with vscode.l10n. */
export class RulesTree implements vscode.TreeDataProvider<Node> {
  data: RulesList | null = null;
  /** Also list rules that are off or replaced by a project rule. */
  showOff = true;
  private readonly changed = new vscode.EventEmitter<Node | undefined>();
  readonly onDidChangeTreeData = this.changed.event;
  private loading: Promise<RulesList | null> | null = null;

  /** Reload the rules once an index is ready (rules and counts change with it). */
  constructor(private readonly store: AtlasStore) { store.onDidChange(() => { if (store.status === 'ready') void this.load(); }); }

  /** Load the rule list of the repository. */
  load(): Promise<RulesList | null> {
    if (!this.store.root) return Promise.resolve(null);
    if (this.loading) return this.loading;
    this.loading = this.store.core.call<RulesList>('rulesList', this.store.root, '')
      .then((d) => { this.data = d; this.changed.fire(undefined); return d; })
      .catch((e) => { void vscode.window.showErrorMessage(`Code Atlas: ${e instanceof Error ? e.message : String(e)}`); return null; })
      .finally(() => { this.loading = null; });
    return this.loading;
  }

  /** Redraw the tree. */
  refresh(): void { this.changed.fire(undefined); }

  /** The rule with an id, if loaded. */
  rule(id: string): RuleEntry | undefined { return (this.data?.rules || []).find((r) => r.id === id) || (this.data?.rules || []).find((r) => r.id === id.replace(/@.*$/, '')); }

  /** Matches of a rule in the open index. */
  private matches(id: string): number { const r = (this.store.index?.rules || []).find((x) => x.id === id); return r ? r.matches : 0; }

  /** Origin groups at the top, then topics (when a group has several), then rules. */
  getChildren(n?: Node): Node[] {
    const rules = (this.data?.rules || []).filter((r) => this.showOff || (!r.disabled && !r.overridden));
    if (!n) {
      return ['project', 'default', 'extra', 'builtin'].map((origin) => ({ kind: 'origin' as const, origin, rules: rules.filter((r) => r.origin === origin) })).filter((g) => g.rules.length);
    }
    if (n.kind === 'origin') {
      const topics = new Map<string, RuleEntry[]>();
      for (const r of n.rules) { const t = r.category || ''; const l = topics.get(t); if (l) l.push(r); else topics.set(t, [r]); }
      if (topics.size === 1) return this.ruleNodes(n.rules);
      return [...topics].sort((a, b) => (TOPIC[a[0]] || a[0]).localeCompare(TOPIC[b[0]] || b[0])).map(([topic, list]) => ({ kind: 'topic', origin: n.origin, topic, rules: list }));
    }
    if (n.kind === 'topic') return this.ruleNodes(n.rules);
    return [];
  }

  /** Rule nodes, by id. */
  private ruleNodes(list: RuleEntry[]): Node[] { return [...list].sort((a, b) => a.id.localeCompare(b.id)).map((r) => ({ kind: 'rule', r })); }

  /** An origin group or topic with counts, or a rule: title, id, severity, matches, feedback, noise, on/off checkbox; opens its YAML. Labels are translated with vscode.l10n. */
  getTreeItem(n: Node): vscode.TreeItem {
    if (n.kind === 'origin') {
      const t = new vscode.TreeItem(vscode.l10n.t(ORIGIN[n.origin] || n.origin), n.origin === 'project' ? vscode.TreeItemCollapsibleState.Expanded : vscode.TreeItemCollapsibleState.Collapsed);
      t.id = `o:${n.origin}`; t.description = `${n.rules.filter((r) => !r.disabled).length} on · ${n.rules.length}`; t.tooltip = ORIGIN_DESC[n.origin];
      t.iconPath = new vscode.ThemeIcon(n.origin === 'project' ? 'repo' : n.origin === 'builtin' ? 'graph' : n.origin === 'extra' ? 'folder-library' : 'package');
      return t;
    }
    if (n.kind === 'topic') {
      const t = new vscode.TreeItem(vscode.l10n.t(TOPIC[n.topic] || n.topic), vscode.TreeItemCollapsibleState.Collapsed);
      t.id = `t:${n.origin}:${n.topic}`; t.description = `${n.rules.length}`;
      return t;
    }
    const r = n.r;
    const title = this.store.core.lib<SharedAggregate>('shared/aggregate.js').ruleTitleOf(r.id, r.message);
    const t = new vscode.TreeItem(title, vscode.TreeItemCollapsibleState.None);
    t.id = `r:${r.origin}:${r.id}`;
    const m = this.matches(r.id);
    // fixed and dismissed counts (user data), and the noise rate from 5 events (Sadowski et al.: keep it under about 10 %)
    const fb = this.store.feedback.rules[r.id.replace(/@.*$/, '')] || { fixed: 0, dismissed: 0 };
    const events = fb.fixed + fb.dismissed;
    const noisy = events >= 5 && fb.dismissed / events > 0.1;
    t.description = `${title !== r.id ? `${r.id} · ` : ''}${r.effectiveSeverity}${r.effectiveSeverity !== r.severity ? ` (was ${r.severity})` : ''}${m ? ` · ${m} found` : ''}${r.overridden ? ' · replaced by a project rule' : ''}${events ? ` · ${fb.fixed} fixed, ${fb.dismissed} dismissed` : ''}${noisy ? ` · noisy (${Math.round((100 * fb.dismissed) / events)} % dismissed)` : ''}`;
    const md = new vscode.MarkdownString();
    md.appendMarkdown(`**${r.id}** — ${ORIGIN[r.origin] || r.origin}\n\n`).appendText(r.message);
    if (r.note) md.appendMarkdown('\n\n').appendText(r.note);
    md.appendMarkdown('\n\n').appendText(`${r.languages.join(', ')} · ${r.file}`);
    if (noisy) md.appendMarkdown('\n\n').appendText(`Noisy: ${Math.round((100 * fb.dismissed) / events)} % of its findings were dismissed: consider refining or turning off this rule.`);
    t.tooltip = md;
    t.iconPath = new vscode.ThemeIcon(r.disabled ? 'circle-slash' : r.effectiveSeverity === 'error' ? 'error' : r.effectiveSeverity === 'warning' ? 'warning' : 'info');
    if (r.kind !== 'external' && !r.overridden) t.checkboxState = { state: r.disabled ? vscode.TreeItemCheckboxState.Unchecked : vscode.TreeItemCheckboxState.Checked, tooltip: r.disabled ? 'Turn this rule on' : 'Turn this rule off' };
    t.contextValue = `rule.${r.origin}${r.origin === 'default' ? '.customizable' : ''}`;
    t.command = { command: 'codeatlas.rules.open', title: 'Open Rule', arguments: [r.id] };
    return t;
  }
}

/** Register the Rules view, the read-only rule documents and the rules commands. Labels are translated with vscode.l10n. */
export function registerRules(ctx: vscode.ExtensionContext, store: AtlasStore): RulesTree {
  const tree = new RulesTree(store);
  const view = vscode.window.createTreeView('codeatlas.rules', { treeDataProvider: tree, showCollapseAll: true, manageCheckboxStateManually: true });
  /** Register one command. */
  const cmd = (id: string, fn: (...a: any[]) => unknown) => ctx.subscriptions.push(vscode.commands.registerCommand(id, fn)); // eslint-disable-line @typescript-eslint/no-explicit-any
  /** The rule id behind a command's argument: a tree node or an id. */
  const idOf = (x: unknown): string | undefined => typeof x === 'string' ? x : (x as { r?: RuleEntry })?.r?.id;
  /** Show an engine error. */
  const fail = (e: unknown) => void vscode.window.showErrorMessage(`Code Atlas: ${e instanceof Error ? e.message : String(e)}`);
  /** Change a rule in codeatlas/rules.yml, then reload the rules and re-check the code. */
  const configure = async (change: { id: string; disabled?: boolean; severity?: string | null }) => {
    if (!store.root) return;
    try { await store.core.call('ruleConfigSet', store.root, '', change); await tree.load(); void store.build({ incremental: true }); } catch (e) { fail(e); }
  };

  ctx.subscriptions.push(view,
    view.onDidChangeCheckboxState((e) => { for (const [n, s] of e.items) if (n.kind === 'rule') void configure({ id: n.r.id, disabled: s === vscode.TreeItemCheckboxState.Unchecked }); }),
    vscode.workspace.registerTextDocumentContentProvider(RULE_SCHEME, {
      provideTextDocumentContent: (uri) => {
        const r = tree.rule(decodeURIComponent(uri.path.replace(/^\//, '').replace(/\.ya?ml$/, '')));
        return r ? `# ${ORIGIN[r.origin] || r.origin} rule (${r.file}) — read-only. Customize it to change it in this project.\n${r.yaml}` : '# Rule not found.';
      },
    }));

  cmd('codeatlas.rules.show', () => vscode.commands.executeCommand('codeatlas.rules.focus'));
  cmd('codeatlas.rules.refresh', () => tree.load());
  cmd('codeatlas.rules.showOff', () => { tree.showOff = true; void vscode.commands.executeCommand('setContext', 'codeatlas.rulesShowOff', true); tree.refresh(); });
  cmd('codeatlas.rules.hideOff', () => { tree.showOff = false; void vscode.commands.executeCommand('setContext', 'codeatlas.rulesShowOff', false); tree.refresh(); });
  void vscode.commands.executeCommand('setContext', 'codeatlas.rulesShowOff', tree.showOff);
  cmd('codeatlas.rules.open', async (x: unknown) => {
    const id = idOf(x); if (!id || !store.root) return;
    if (!tree.data) await tree.load();
    const r = tree.rule(id);
    if (!r) { void vscode.window.showWarningMessage(`Code Atlas: no rule "${id}" in this project.`); return; }
    const uri = r.origin === 'project' ? vscode.Uri.file(path.isAbsolute(r.file) ? r.file : path.join(store.root, r.file)) : vscode.Uri.from({ scheme: RULE_SCHEME, path: `/${encodeURIComponent(r.id)}.yml` });
    await vscode.window.showTextDocument(uri, { preview: true });
  });
  cmd('codeatlas.rules.enable', (x: unknown) => { const id = idOf(x); if (id) return configure({ id, disabled: false }); });
  cmd('codeatlas.rules.disable', (x: unknown) => { const id = idOf(x); if (id) return configure({ id, disabled: true }); });
  cmd('codeatlas.rules.severity', async (x: unknown) => {
    const id = idOf(x); if (!id) return;
    const r = tree.rule(id);
    const pick = await vscode.window.showQuickPick([
      ...['error', 'warning', 'info', 'hint'].map((s) => ({ label: s, description: r && s === r.effectiveSeverity ? 'current' : r && s === r.severity ? 'the rule\'s own' : undefined, value: s as string | null })),
      { label: 'Reset', description: 'use the rule\'s own severity', value: null },
    ], { title: `Severity of ${id}`, placeHolder: 'Recorded in codeatlas/rules.yml' });
    if (pick) return configure({ id, severity: pick.value });
  });
  cmd('codeatlas.rules.customize', async (x: unknown) => {
    const id = idOf(x); if (!id || !store.root) return;
    try {
      const rel = await store.core.call<string>('ruleCustomize', store.root, '', id);
      await tree.load();
      await vscode.window.showTextDocument(store.uri(rel));
    } catch (e) { fail(e); }
  });
  cmd('codeatlas.rules.delete', async (x: unknown) => {
    const id = idOf(x); if (!id || !store.root) return;
    const ok = await vscode.window.showWarningMessage(`Delete the project rule ${id}?`, { modal: true }, vscode.l10n.t('Delete'));
    if (ok !== vscode.l10n.t('Delete')) return;
    try { await store.core.call('ruleDelete', store.root, '', id); await tree.load(); void store.build({ incremental: true }); } catch (e) { fail(e); }
  });
  cmd('codeatlas.rules.discover', async () => {
    if (!store.root) return;
    if (!store.index) await store.build();
    try {
      const res = await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: 'Code Atlas: discovering rules and limits…' },
        () => store.core.call<{ candidates: Candidate[]; skipped: number; notes: string[] }>('discoverRun', store.root, ''));
      if (!res.candidates.length) { void vscode.window.showInformationMessage(`No new rules or limits to suggest${res.skipped ? ` (${res.skipped} skipped before)` : ''}.`); return; }
      const picks = await vscode.window.showQuickPick(res.candidates.map((c) => ({
        label: c.title, description: `${c.kind} · ${c.severity}${c.preview ? ` · flags ${c.preview.matches} today` : ''}`, detail: c.why, id: c.id,
      })), { canPickMany: true, title: 'Discover rules and limits', placeHolder: 'Pick what to adopt (written to codeatlas/ on adopt); the rest can be skipped' });
      if (!picks) return;
      if (picks.length) {
        await store.core.call('discoverAdopt', store.root, '', picks.map((p) => p.id), {});
        void vscode.window.showInformationMessage(`Adopted ${picks.length} suggestion(s); re-checking…`);
        await tree.load(); void store.build({ incremental: true });
      }
      const rest = res.candidates.filter((c) => !picks.some((p) => p.id === c.id));
      if (rest.length && (await vscode.window.showInformationMessage(`Skip the other ${rest.length} suggestion(s) next time?`, 'Skip them')) === 'Skip them') {
        await store.core.call('discoverSkip', store.root, '', rest.map((c) => c.id), false);
      }
    } catch (e) { fail(e); }
  });
  return tree;
}
