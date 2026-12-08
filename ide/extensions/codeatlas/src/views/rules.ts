/*
 * Rules, natively: a tree of the project's rule set in four groups — Project
 * (this repository's rules, adopted and customized ones, the extra rules
 * folder), Bundled (shipped rules and enabled standards packs), Analysis
 * (computed checks tuned in design.yml) and Other analyzers (SARIF, when
 * present) — by folded topic, plus Suggested (the last discovery: standards
 * packs previewed on the repository, rules written by the assistant, stated
 * rules from the docs, limits), where a checkbox turns a rule on or off and
 * actions set its severity, customize a bundled rule into the project, refine
 * it with AI, open its YAML (project rules in the editor, others read-only),
 * delete a project rule, discover rules and limits, ask the assistant for
 * rules (a read-only session with any engine; nothing is written until a
 * suggestion is adopted). A project rule replacing a bundled one says so; off
 * and replaced rules are hidden until "Show off rules". Every change goes
 * through the engine (ruleConfigSet → codeatlas/rules.yml, ruleCustomize,
 * discoverAdopt) on the user's action, then the index is re-checked.
 */
import * as path from 'path';
import * as vscode from 'vscode';
import type { AtlasStore } from '../store';
import type { RuleEntry, RulesList, SharedAggregate } from '../types';

/** The group a rule is listed in. */
const ORIGIN: Record<string, string> = { project: 'Project', default: 'Bundled', extra: 'Extra', builtin: 'Analysis', external: 'Other analyzers', suggested: 'Suggested' };
/** What each group holds. */
const ORIGIN_DESC: Record<string, string> = {
  project: 'Written for this repository by you or the assistant, adopted or customized (codeatlas/rules/), and the extra rules folder.',
  default: 'Ships with Code Atlas, with the standards packs you turned on. Customize copies a rule into this project so you can change it.',
  extra: 'From the extra rules folder (codeatlas.rulesDir).',
  builtin: 'Computed by Code Atlas from the whole index (design analysis, folder docs). Tune it in codeatlas/design.yml.',
  external: 'Findings imported from other tools (SARIF reports). Change them in the tool that produced them.',
  suggested: 'Rules and limits discovered for this codebase, each with its evidence. Nothing changes until you adopt one.',
};
/** The group of a rule: Project holds the extra folder too; SARIF rules are Other analyzers. */
const groupOf = (r: RuleEntry): string => (r.kind === 'external' ? 'external' : r.origin === 'extra' ? 'project' : r.origin);
/** Suggestion sources, as the Suggested group labels them. */
const SOURCE: Record<string, string> = { ai: 'Written by the assistant', standard: 'Standards packs and best practice', calibrated: 'Limits from your code', convention: 'Conventions of your code', docs: 'Stated in your docs', commits: 'From your fix history' };
/** Topic labels inside a group. */
const TOPIC: Record<string, string> = { docs: 'Docs', design: 'Design', health: 'Health', security: 'Security', external: 'Other analyzers', project: 'Project', '': 'Other' };

/** The URI scheme of read-only rule documents (bundled, extra and analysis rules). */
export const RULE_SCHEME = 'codeatlas-rule';

/** A discovery suggestion as the Rules view shows it: its preview, evidence cites, standards and proposed rule (src/shared/discover.ts Candidate, narrowed). */
type Candidate = {
  id: string; title: string; why: string; kind: string; severity: string; source: string;
  preview?: { matches: number; files?: number; sample?: { file: string; line?: number; text?: string }[] };
  cites?: { file: string; line?: number; text: string }[];
  standards?: { cwe?: string[]; owasp?: string[] };
  proposal?: { ruleYaml?: string; pack?: string };
};

/** A tree node: a group, a topic, a rule, a suggestion source, a suggestion, or a line of a suggestion's evidence. */
type Node = { kind: 'origin'; origin: string; rules: RuleEntry[] } | { kind: 'topic'; origin: string; topic: string; rules: RuleEntry[] } | { kind: 'rule'; r: RuleEntry }
  | { kind: 'source'; source: string; items: Candidate[] } | { kind: 'cand'; c: Candidate } | { kind: 'evidence'; label: string; description?: string; file?: string; line?: number };

/** The Rules tree: Project, Bundled, Analysis, Other analyzers and Suggested groups. Labels are translated with vscode.l10n. It shows one project's rules: a repository of an open workspace or a sub-project, picked with Choose Project for Rules. */
export class RulesTree implements vscode.TreeDataProvider<Node> {
  data: RulesList | null = null;
  /** Also list rules that are off or replaced by a project rule. */
  showOff = false;
  /** The last discovery's suggestions (the Suggested group). */
  suggested: Candidate[] | null = null;
  private readonly changed = new vscode.EventEmitter<Node | undefined>();
  readonly onDidChangeTreeData = this.changed.event;
  private loading: Promise<RulesList | null> | null = null;
  /** The project whose rules are shown ('' = the first repository): a repository of a workspace or a sub-project of a folder. */
  project = '';
  /** The engine key the rules were loaded for (the project resets when it changes). */
  private loadedKey: string | null = null;

  /** Reload the rules once an index is ready (rules and counts change with it). */
  constructor(private readonly store: AtlasStore) { store.onDidChange(() => { if (store.status === 'ready') void this.load(); }); }

  /** Load the rule list of the repository and set whether it has a commit-message convention. It loads the chosen project's rules (the first repository after the shown index changes) and whether there are several projects. */
  load(): Promise<RulesList | null> {
    const key = this.store.key();
    if (!key) return Promise.resolve(null);
    if (this.loading) return this.loading;
    if (key !== this.loadedKey) { this.project = ''; this.suggested = null; this.loadedKey = key; }
    this.loading = this.store.core.call<RulesList>('rulesList', key, this.project)
      .then((d) => {
        this.data = d;
        void vscode.commands.executeCommand('setContext', 'codeatlas.commitConvention', !!d.commitMessage);
        void vscode.commands.executeCommand('setContext', 'codeatlas.rulesProjects', d.projects.length > 1);
        this.changed.fire(undefined); return d;
      })
      .catch((e) => { void vscode.window.showErrorMessage(`Code Atlas: ${e instanceof Error ? e.message : String(e)}`); return null; })
      .finally(() => { this.loading = null; });
    return this.loading;
  }

  /** Redraw the tree. */
  refresh(): void { this.changed.fire(undefined); }

  /** The label of the shown project ('' when there is only one): its path in the workspace or folder. */
  projectLabel(): string {
    const d = this.data;
    if (!d || d.projects.length < 2) return '';
    return (d.projects.find((p) => p.root === d.project) || { path: d.project }).path;
  }

  /** A file of the shown project (a path relative to it, as rule calls return them). */
  projectUri(rel: string): vscode.Uri {
    const base = (this.data && this.data.project) || this.store.root || '/';
    return vscode.Uri.file(path.isAbsolute(rel) ? rel : path.join(base, rel));
  }

  /** The rule with an id, if loaded. */
  rule(id: string): RuleEntry | undefined { return (this.data?.rules || []).find((r) => r.id === id) || (this.data?.rules || []).find((r) => r.id === id.replace(/@.*$/, '')); }

  /** Matches of a rule in the open index. */
  private matches(id: string): number { const r = (this.store.index?.rules || []).find((x) => x.id === id); return r ? r.matches : 0; }

  /** Origin groups at the top, then sources or topics (when a group has several), then rules; Suggested lists sources, their suggestions and each suggestion's evidence. */
  getChildren(n?: Node): Node[] {
    const rules = (this.data?.rules || []).filter((r) => this.showOff || (!r.disabled && !r.overridden));
    if (!n) {
      const groups: Node[] = ['project', 'default', 'builtin', 'external'].map((origin) => ({ kind: 'origin' as const, origin, rules: rules.filter((r) => groupOf(r) === origin) })).filter((g) => g.rules.length);
      if (this.data) groups.push({ kind: 'origin', origin: 'suggested', rules: [] });
      return groups;
    }
    if (n.kind === 'origin' && n.origin === 'suggested') {
      if (!this.suggested) return [{ kind: 'evidence', label: vscode.l10n.t('Discover rules and limits…'), description: vscode.l10n.t('from your code, docs and history; writes nothing') }];
      const by = new Map<string, Candidate[]>();
      for (const c of this.suggested) { const l = by.get(c.source); if (l) l.push(c); else by.set(c.source, [c]); }
      return [...by].map(([source, items]) => ({ kind: 'source', source, items }));
    }
    if (n.kind === 'source') return n.items.map((c) => ({ kind: 'cand', c }));
    if (n.kind === 'cand') {
      const c = n.c; const out: Node[] = [{ kind: 'evidence', label: c.why }];
      if (c.preview) out.push({ kind: 'evidence', label: vscode.l10n.t('Flags {0} place(s) in {1} file(s) today', c.preview.matches, c.preview.files ?? 0) }, ...(c.preview.sample || []).slice(0, 5).map((x) => ({ kind: 'evidence' as const, label: `${x.file}${x.line ? `:${x.line}` : ''}`, description: x.text, file: x.file, line: x.line })));
      if (c.standards && (c.standards.cwe?.length || c.standards.owasp?.length)) out.push({ kind: 'evidence', label: [...(c.standards.cwe || []), ...(c.standards.owasp || [])].join(', '), description: vscode.l10n.t('standards covered') });
      for (const x of (c.cites || []).slice(0, 5)) out.push({ kind: 'evidence', label: `${x.file}${x.line ? `:${x.line}` : ''}`, description: x.text, file: x.file, line: x.line });
      return out;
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

  /** An origin group, source or topic with counts, a rule (title, id, severity, matches, feedback, noise, replaces-bundled badge, on/off checkbox; opens its YAML), a suggestion or a line of its evidence. Labels are translated with vscode.l10n. */
  getTreeItem(n: Node): vscode.TreeItem {
    if (n.kind === 'origin') {
      const t = new vscode.TreeItem(vscode.l10n.t(ORIGIN[n.origin] || n.origin), n.origin === 'project' ? vscode.TreeItemCollapsibleState.Expanded : vscode.TreeItemCollapsibleState.Collapsed);
      t.id = `o:${n.origin}`; t.tooltip = ORIGIN_DESC[n.origin];
      t.description = n.origin === 'suggested' ? (this.suggested ? `${this.suggested.length}` : '') : `${n.rules.filter((r) => !r.disabled).length} on · ${n.rules.length}`;
      t.iconPath = new vscode.ThemeIcon(n.origin === 'project' ? 'repo' : n.origin === 'builtin' ? 'graph' : n.origin === 'external' ? 'plug' : n.origin === 'suggested' ? 'lightbulb' : 'package');
      t.contextValue = n.origin === 'suggested' ? 'rulesSuggested' : 'rulesGroup';
      return t;
    }
    if (n.kind === 'source') {
      const t = new vscode.TreeItem(vscode.l10n.t(SOURCE[n.source] || n.source), vscode.TreeItemCollapsibleState.Expanded);
      t.id = `s:${n.source}`; t.description = `${n.items.length}`; t.iconPath = new vscode.ThemeIcon(n.source === 'ai' ? 'sparkle' : n.source === 'docs' ? 'book' : n.source === 'commits' ? 'git-commit' : n.source === 'standard' ? 'shield' : 'symbol-ruler');
      return t;
    }
    if (n.kind === 'cand') {
      const c = n.c;
      const t = new vscode.TreeItem(c.title, vscode.TreeItemCollapsibleState.Collapsed);
      t.id = `c:${c.id}`; t.description = `${c.kind}${c.proposal?.pack ? ` · pack ${c.proposal.pack}` : ''} · ${c.severity}${c.preview ? ` · flags ${c.preview.matches} today` : ''}`;
      t.tooltip = new vscode.MarkdownString().appendText(c.why).appendCodeblock(c.proposal?.ruleYaml || '', 'yaml');
      t.iconPath = new vscode.ThemeIcon(c.kind === 'pack' ? 'package' : c.kind === 'limit' ? 'symbol-ruler' : c.kind === 'statement' ? 'quote' : 'law');
      t.contextValue = `candidate.${c.kind}`;
      return t;
    }
    if (n.kind === 'evidence') {
      const t = new vscode.TreeItem(n.label, vscode.TreeItemCollapsibleState.None);
      t.description = n.description; t.tooltip = n.description ? `${n.label}\n${n.description}` : n.label;
      if (n.file) t.command = { command: 'vscode.open', title: 'Open', arguments: [this.store.uri(n.file), n.line ? { selection: new vscode.Range(n.line - 1, 0, n.line - 1, 0) } : {}] };
      else if (!this.suggested) { t.command = { command: 'codeatlas.rules.discover', title: 'Discover' }; t.iconPath = new vscode.ThemeIcon('search'); }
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
    t.description = `${title !== r.id ? `${r.id} · ` : ''}${r.overrides ? 'replaces bundled · ' : ''}${r.effectiveSeverity}${r.effectiveSeverity !== r.severity ? ` (was ${r.severity})` : ''}${m ? ` · ${m} found` : ''}${r.overridden ? ' · replaced by a project rule' : ''}${events ? ` · ${fb.fixed} fixed, ${fb.dismissed} dismissed` : ''}${noisy ? ` · noisy (${Math.round((100 * fb.dismissed) / events)} % dismissed)` : ''}`;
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

/** Register the Rules view, the read-only rule documents and the rules commands (discover, shown in the Rules view, adopt or skip a suggestion, ask the assistant, refine with AI, save a project rule checked against its own examples, commit with the convention). Labels are translated with vscode.l10n. Every rules call works on the chosen project, and Choose Project for Rules picks it. */
export function registerRules(ctx: vscode.ExtensionContext, store: AtlasStore): RulesTree {
  const tree = new RulesTree(store);
  const view = vscode.window.createTreeView('codeatlas.rules', { treeDataProvider: tree, showCollapseAll: true, manageCheckboxStateManually: true });
  /** Register one command. */
  const cmd = (id: string, fn: (...a: any[]) => unknown) => ctx.subscriptions.push(vscode.commands.registerCommand(id, fn)); // eslint-disable-line @typescript-eslint/no-explicit-any
  /** The rule id behind a command's argument: a tree node or an id. */
  const idOf = (x: unknown): string | undefined => typeof x === 'string' ? x : (x as { r?: RuleEntry })?.r?.id;
  /** Show an engine error. */
  const fail = (e: unknown) => void vscode.window.showErrorMessage(`Code Atlas: ${e instanceof Error ? e.message : String(e)}`);
  /** Change a rule in codeatlas/rules.yml, then reload the rules and re-check the code. It works on the chosen project and re-checks what is shown. */
  const configure = async (change: { id: string; disabled?: boolean; severity?: string | null }) => {
    if (!store.key()) return;
    try { await store.core.call('ruleConfigSet', store.key(), tree.project, change); await tree.load(); void store.refresh(); } catch (e) { fail(e); }
  };

  ctx.subscriptions.push(view, tree.onDidChangeTreeData(() => { view.description = tree.projectLabel() || undefined; }),
    view.onDidChangeCheckboxState((e) => { for (const [n, s] of e.items) if (n.kind === 'rule') void configure({ id: n.r.id, disabled: s === vscode.TreeItemCheckboxState.Unchecked }); }),
    vscode.workspace.registerTextDocumentContentProvider(RULE_SCHEME, {
      provideTextDocumentContent: (uri) => {
        const r = tree.rule(decodeURIComponent(uri.path.replace(/^\//, '').replace(/\.ya?ml$/, '')));
        return r ? `# ${ORIGIN[r.origin] || r.origin} rule (${r.file}) — read-only. Customize it to change it in this project.\n${r.yaml}` : '# Rule not found.';
      },
    }));

  cmd('codeatlas.rules.show', () => vscode.commands.executeCommand('codeatlas.rules.focus'));
  // Choose the project whose rules are shown and edited: a repository of an open workspace, or a sub-project of a folder
  cmd('codeatlas.rules.pickProject', async () => {
    const d = tree.data || await tree.load();
    if (!d || d.projects.length < 2) { void vscode.window.showInformationMessage(vscode.l10n.t('This repository has one project.')); return; }
    const pick = await vscode.window.showQuickPick(d.projects.map((p) => ({ label: p.path, description: p.root === d.project ? vscode.l10n.t('shown') : undefined, detail: p.root, root: p.root })),
      { title: vscode.l10n.t('Rules of which project?'), placeHolder: vscode.l10n.t('Each project keeps its own codeatlas/rules and rules.yml') });
    if (!pick) return;
    tree.project = pick.root; tree.suggested = null;
    await tree.load();
  });
  cmd('codeatlas.rules.refresh', () => tree.load());
  cmd('codeatlas.rules.showOff', () => { tree.showOff = true; void vscode.commands.executeCommand('setContext', 'codeatlas.rulesShowOff', true); tree.refresh(); });
  cmd('codeatlas.rules.hideOff', () => { tree.showOff = false; void vscode.commands.executeCommand('setContext', 'codeatlas.rulesShowOff', false); tree.refresh(); });
  void vscode.commands.executeCommand('setContext', 'codeatlas.rulesShowOff', tree.showOff);
  /** The candidate behind a command's argument. */
  const candOf = (x: unknown): Candidate | undefined => (x as { c?: Candidate })?.c;
  /** Adopt suggestions (written to codeatlas/ now), then reload the rules and re-check. It writes into the chosen project. */
  const adopt = async (ids: string[]) => {
    if (!store.key() || !ids.length) return;
    try {
      await store.core.call('discoverAdopt', store.key(), tree.project, ids, {});
      if (tree.suggested) tree.suggested = tree.suggested.filter((c) => !ids.includes(c.id));
      void vscode.window.showInformationMessage(vscode.l10n.t('Adopted {0} suggestion(s); re-checking…', ids.length));
      await tree.load(); void store.refresh();
    } catch (e) { fail(e); }
  };
  cmd('codeatlas.rules.adopt', (x: unknown) => { const c = candOf(x); if (c) return adopt([c.id]); });
  cmd('codeatlas.rules.skipSuggestion', async (x: unknown) => {
    const c = candOf(x); if (!c || !store.key()) return;
    await store.core.call('discoverSkip', store.key(), tree.project, [c.id], false).catch(fail);
    if (tree.suggested) tree.suggested = tree.suggested.filter((y) => y.id !== c.id);
    tree.refresh();
  });
  // Ask the assistant: a read-only session with any engine that reads the discovery, the fix history and the code, and submits rules (atlas_submit_rules); they are listed under Suggested
  cmd('codeatlas.rules.askAssistant', async (x?: unknown) => {
    if (!store.key()) return;
    if (!store.index) await store.build();
    const c = candOf(x);
    const focus = c && c.kind === 'statement' ? `Write a rule that checks this stated rule: ${c.title}${c.cites?.[0] ? ` (${c.cites[0].file}${c.cites[0].line ? `:${c.cites[0].line}` : ''}: ${c.cites[0].text})` : ''}`
      : await vscode.window.showInputBox({ title: vscode.l10n.t('Ask the assistant for rules'), prompt: vscode.l10n.t('Optional: what should the rules focus on?'), placeHolder: vscode.l10n.t('e.g. our money handling, the API layer') });
    if (focus === undefined) return;
    try {
      const res = await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: vscode.l10n.t('Code Atlas: the assistant is writing rules (read only)…') },
        () => store.core.call<{ candidates: Candidate[] }>('discoverAsk', store.key(), tree.project, focus));
      tree.suggested = res.candidates; tree.refresh();
      const ai = res.candidates.filter((y) => y.source === 'ai').length;
      void vscode.window.showInformationMessage(vscode.l10n.t('{0} rule(s) written by the assistant, listed under Rules ▸ Suggested. Nothing is written until you adopt one.', ai));
      await vscode.commands.executeCommand('codeatlas.rules.focus');
    } catch (e) { fail(e); }
  });
  cmd('codeatlas.rules.open', async (x: unknown) => {
    const id = idOf(x); if (!id || !store.key()) return;
    if (!tree.data) await tree.load();
    const r = tree.rule(id);
    if (!r) { void vscode.window.showWarningMessage(`Code Atlas: no rule "${id}" in this project.`); return; }
    const uri = r.origin === 'project' ? tree.projectUri(r.file) : vscode.Uri.from({ scheme: RULE_SCHEME, path: `/${encodeURIComponent(r.id)}.yml` });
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
    const id = idOf(x); if (!id || !store.key()) return;
    try {
      const rel = await store.core.call<string>('ruleCustomize', store.key(), tree.project, id);
      await tree.load();
      await vscode.window.showTextDocument(tree.projectUri(rel));
    } catch (e) { fail(e); }
  });
  // Refine with AI: the assistant writes a project rule with the same id that no longer flags the false positives (Agent mode, in the chat)
  cmd('codeatlas.rules.refine', async (x: unknown) => {
    const id = idOf(x); if (!id || !store.key()) return;
    if (!tree.data) await tree.load();
    const r = tree.rule(id);
    if (!r) { void vscode.window.showWarningMessage(`Code Atlas: no rule "${id}" in this project.`); return; }
    if (r.origin === 'builtin') { void vscode.window.showInformationMessage(`${id} is computed from the whole index: tune it in codeatlas/design.yml.`); return; }
    const fps = store.feedback.falsePositives.filter((f) => f.rule === id).map((f) => ({ file: f.file, line: f.line, code: f.code || '', reason: f.reason || '' }));
    let ask = '';
    if (!fps.length) {
      const what = await vscode.window.showInputBox({ title: `Refine ${id} with AI`, prompt: 'No false positives are recorded for this rule. What should change?', placeHolder: 'e.g. do not flag calls inside tests' });
      if (!what) return;
      ask = what;
    }
    /** The shared prompt that asks to improve a rule from its false positives (src/shared/prompts.ts). */
    const lib = store.core.lib<{ improveRulePrompt(rule: { id: string; yaml: string; file: string; origin: string }, fps: { file: string; line: number; code: string; reason: string }[]): string }>('shared/prompts.js');
    const q = fps.length ? lib.improveRulePrompt({ id, yaml: r.yaml, file: r.file, origin: r.origin }, fps)
      : `Refine the ast-grep rule \`${id}\` (${r.file}): ${ask}. Keep what it is meant to catch; update its examples; write it to ${r.origin === 'project' ? r.file : `codeatlas/rules/${id}.yml (a project rule with the same id replaces the bundled one)`}; then check it with atlas_rules / atlas_findings.\n\nCurrent rule:\n\`\`\`yaml\n${r.yaml.slice(0, 4000)}\n\`\`\``;
    await vscode.commands.executeCommand('workbench.action.chat.open', { query: `@codeatlas /agent ${q}`, mode: 'agent' });
  });
  // Commit from Source Control with the project's commit-message convention (codeatlas/rules.yml commitMessage): ask when the message does not fit, never block
  cmd('codeatlas.scm.commit', async () => {
    const d = tree.data || await tree.load();
    const cm = d?.commitMessage;
    /** A repository of the built-in git extension, as far as the commit check needs it. */
    type GitRepo = { rootUri: vscode.Uri; inputBox: { value: string } };
    /** The built-in git extension, whose API gives the commit message box. */
    const git = vscode.extensions.getExtension<{ getAPI(v: 1): { repositories: GitRepo[] } }>('vscode.git');
    const api = git ? (git.isActive ? git.exports : await git.activate()).getAPI(1) : null;
    const want = d?.project || store.root;
    const repo = api?.repositories.find((r) => want && (want === r.rootUri.fsPath || want.startsWith(r.rootUri.fsPath + path.sep))) || api?.repositories[0];
    const msg = repo?.inputBox.value.trim() || '';
    if (cm && msg) {
      let fits = true;
      try { fits = new RegExp(cm.pattern).test(msg.split('\n')[0]); } catch { /* a bad pattern checks nothing */ }
      if (!fits) {
        const go = await vscode.window.showWarningMessage(vscode.l10n.t('This project\'s commit messages follow "{0}"{1}. "{2}" does not. Commit anyway?', cm.name || cm.pattern, cm.example ? `, e.g. "${cm.example}"` : '', msg.split('\n')[0]), { modal: true }, vscode.l10n.t('Commit anyway'));
        if (!go) return;
      }
    }
    await vscode.commands.executeCommand('git.commit', repo);
  });
  cmd('codeatlas.rules.delete', async (x: unknown) => {
    const id = idOf(x); if (!id || !store.key()) return;
    const ok = await vscode.window.showWarningMessage(`Delete the project rule ${id}?`, { modal: true }, vscode.l10n.t('Delete'));
    if (ok !== vscode.l10n.t('Delete')) return;
    try { await store.core.call('ruleDelete', store.key(), tree.project, id); await tree.load(); void store.refresh(); } catch (e) { fail(e); }
  });
  // Save a project rule (Ctrl/Cmd+S on codeatlas/rules/*.yml): the engine checks its YAML, runs its own examples and the rule itself, then writes it; an invalid rule is not saved and its problems are listed
  const ruleProblems = vscode.languages.createDiagnosticCollection('codeatlas-rule');
  ctx.subscriptions.push(ruleProblems);
  cmd('codeatlas.rules.save', async () => {
    const ed = vscode.window.activeTextEditor;
    const isRule = !!ed && /[\\/]codeatlas[\\/]rules[\\/][^\\/]+\.ya?ml$/.test(ed.document.uri.path);
    if (!ed || !store.key() || !isRule) return vscode.commands.executeCommand('workbench.action.files.save');
    const text = ed.document.getText();
    const id = (/^id:\s*([^\s#]+)/m.exec(text) || [])[1] || path.basename(ed.document.uri.path).replace(/\.ya?ml$/, '');
    try {
      const rel = await store.core.call<string>('ruleWrite', store.key(), tree.project, id, text);
      ruleProblems.delete(ed.document.uri);
      if (ed.document.isUntitled) { await vscode.commands.executeCommand('workbench.action.revertAndCloseActiveEditor'); await vscode.window.showTextDocument(tree.projectUri(rel)); }
      else await ed.document.save(); // the engine wrote the same text; this clears the editor's unsaved state
      await tree.load(); void store.refresh();
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      const dg = new vscode.Diagnostic(new vscode.Range(0, 0, 0, Number.MAX_SAFE_INTEGER), msg, vscode.DiagnosticSeverity.Error); dg.source = 'Code Atlas';
      ruleProblems.set(ed.document.uri, [dg]);
      void vscode.window.showErrorMessage(vscode.l10n.t('The rule was not saved: {0}', msg));
    }
  });
  cmd('codeatlas.rules.discover', async () => {
    if (!store.key()) return;
    if (!store.index) await store.build();
    try {
      const res = await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: 'Code Atlas: discovering rules and limits…' },
        () => store.core.call<{ candidates: Candidate[]; skipped: number; notes: string[] }>('discoverRun', store.key(), tree.project));
      tree.suggested = res.candidates; tree.refresh();
      await vscode.commands.executeCommand('codeatlas.rules.focus');
      if (!res.candidates.length) { void vscode.window.showInformationMessage(`No new rules or limits to suggest${res.skipped ? ` (${res.skipped} skipped before)` : ''}.`); return; }
      const picks = await vscode.window.showQuickPick(res.candidates.map((c) => ({
        label: c.title, description: `${c.kind} · ${c.severity}${c.preview ? ` · flags ${c.preview.matches} today` : ''}`, detail: c.why, id: c.id,
      })), { canPickMany: true, title: 'Discover rules and limits', placeHolder: 'Pick what to adopt (written to codeatlas/ on adopt); the rest can be skipped' });
      if (!picks) return;
      if (picks.length) await adopt(picks.map((p) => p.id));
      const rest = res.candidates.filter((c) => !picks.some((p) => p.id === c.id));
      if (rest.length && (await vscode.window.showInformationMessage(`Skip the other ${rest.length} suggestion(s) next time?`, 'Skip them')) === 'Skip them') {
        await store.core.call('discoverSkip', store.key(), tree.project, rest.map((c) => c.id), false);
      }
    } catch (e) { fail(e); }
  });
  return tree;
}
