/*
 * Proposals, natively: reviewable change plans loaded from files (and, with
 * the chat bridge, from the agent). A tree lists each proposal's plan steps
 * and changes in review order with their decision; Accept / Reject step
 * through the changes (A, X, [ and ] while reviewing), each shown as a
 * read-only markdown page (rationale and code) beside the code it touches.
 * Verify checks the accepted code against the project's standards. Apply
 * turns the accepted code into a WorkspaceEdit (hash-checked against the
 * files the engine read) shown in VS Code's refactor preview; nothing is
 * written until the developer confirms there, and edited files stay unsaved.
 */
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as vscode from 'vscode';
import type { AtlasStore } from '../store';
import type { GraphApi } from './graph';
import type { Proposal, ProposalChange, ProposalEdits, Standards } from '../types';
import { sendToChat } from '../chat/send';

/** The URI scheme of the read-only proposal pages (plan, change, verification). */
export const PROPOSAL_SCHEME = 'codeatlas-proposal';

/** The engine's shared proposal helpers (src/shared/proposal.ts, applycode.ts). */
interface ProposalModule { validate(p: unknown): { errors: string[]; warnings: string[] }; normalize(p: unknown): Proposal; orderedChanges(p: Pick<Proposal, 'changes'>): ProposalChange[]; describe(c: ProposalChange): string }
/** siteOf from src/shared/applycode.ts. */
interface ApplyModule {
  /** The smallest range two texts differ in, and its replacement. */
  narrowEdit(before: string, after: string): { start: { line: number; ch: number }; end: { line: number; ch: number }; text: string };
  /** Where a change's code goes. */
  siteOf(c: ProposalChange, nodeOf: (id: string) => { kind: string; path?: string; line?: number; endLine?: number } | undefined): { file?: string; line?: number; endLine?: number } }

/** A decision on a change. */
type Decision = 'accepted' | 'rejected';
/** A tree node: a proposal, a plan step, or a change. */
type Node = { kind: 'proposal'; p: Proposal } | { kind: 'step'; p: Proposal; step: { id: string; title?: string; detail?: string }; changes: ProposalChange[] } | { kind: 'change'; p: Proposal; c: ProposalChange };

/** A node id's short name: the symbol after "::", else the file name. */
const short = (id = '') => (id.includes('::') ? id.slice(id.indexOf('::') + 2) : id.split('/').pop() || id);
/** The file part of a node id. */
const fileOfId = (id = '') => id.split('::')[0];
/** A change in plain words for the tree: what happens to which symbol, and in which file. */
export function changeLabel(c: ProposalChange): { label: string; file: string } {
  const id = c.target || c.node?.id || c.edge?.from || '';
  switch (c.op) {
    case 'add_node': return { label: `Add ${c.node?.kind ? `${c.node.kind} ` : ''}${c.node?.name || short(c.node?.id)}`, file: fileOfId(c.node?.id) };
    case 'modify_node': return { label: `Change ${short(id)}`, file: fileOfId(id) };
    case 'remove_node': return { label: `Remove ${short(id)}`, file: fileOfId(id) };
    case 'move_node': return { label: `Move ${short(id)} to ${short(c.new_parent)}`, file: fileOfId(id) };
    case 'add_edge': return { label: `${short(c.edge?.from)} ${c.edge?.relation || 'calls'} ${short(c.edge?.to)}`, file: fileOfId(c.edge?.from) };
    case 'remove_edge': return { label: `${short(c.edge?.from)} no longer ${c.edge?.relation || 'calls'} ${short(c.edge?.to)}`, file: fileOfId(c.edge?.from) };
    default: return { label: c.op, file: fileOfId(id) };
  }
}

/** SHA-1 of a file's bytes (the same hash the engine's edits carry). */
const sha1 = (b: Buffer | string) => crypto.createHash('sha1').update(b).digest('hex');

/** The engine's proposal-only view (src/shared/schemaview.ts). */
interface SchemaModule {
  /** One change as intent (no code). */
  changeIntent(c: ProposalChange, opts: { get?: (id: string) => unknown; review?: Decision; outcome?: string; incoming?: (id: string) => number }): unknown;
  /** The intent table as Markdown. */
  intentMarkdown(p: Proposal, intents: unknown[]): string;
}

/** Loaded proposals, review decisions, the review position, the verification results and which proposals the graph shows; persisted per workspace. Also the plan, change, verify and intent pages (the plan with its file-tree diff). */
class Proposals implements vscode.TreeDataProvider<Node>, vscode.TextDocumentContentProvider {
  list: Proposal[];
  review: Record<string, Decision>;
  /** The change being reviewed: proposal id and change id. */
  current: { p: string; c: string } | null = null;
  private readonly changed = new vscode.EventEmitter<Node | undefined>();
  readonly onDidChangeTreeData = this.changed.event;
  private readonly docChanged = new vscode.EventEmitter<vscode.Uri>();
  readonly onDidChange = this.docChanged.event;
  /** Verification results by proposal id, shown on its verify page. */
  readonly verified = new Map<string, Standards>();

  /** Which proposals the graph overlays: every loaded one ('__all__'), one proposal id, or none (null). */
  onGraph: string | null;
  /** Called after every save (the graph redraws its overlay). */
  afterSave: () => void = () => undefined;

  /** Restore the proposals, decisions and graph choice of this workspace. */
  constructor(private readonly ctx: vscode.ExtensionContext, readonly store: AtlasStore) {
    this.list = ctx.workspaceState.get<Proposal[]>('codeatlas.proposals') || [];
    this.review = ctx.workspaceState.get<Record<string, Decision>>('codeatlas.review') || {};
    this.onGraph = ctx.workspaceState.get<string | null>('codeatlas.proposalsOnGraph', '__all__');
  }

  /** The proposals the graph overlays now. */
  shown(): Proposal[] { return this.onGraph === '__all__' ? this.list : this.list.filter((p) => p.id === this.onGraph); }

  /** The shared proposal helpers. */
  lib(): ProposalModule { return this.store.core.lib<ProposalModule>('shared/proposal.js'); }

  /** Save the state, redraw the tree and the open pages, and repaint the graph overlay. */
  save(): void {
    void this.ctx.workspaceState.update('codeatlas.proposals', this.list);
    void this.ctx.workspaceState.update('codeatlas.review', this.review);
    void this.ctx.workspaceState.update('codeatlas.proposalsOnGraph', this.onGraph);
    void vscode.commands.executeCommand('setContext', 'codeatlas.hasProposals', this.list.length > 0);
    this.changed.fire(undefined);
    for (const p of this.list) this.docChanged.fire(vscode.Uri.from({ scheme: PROPOSAL_SCHEME, path: `/${p.id}/plan.md` }));
    this.afterSave();
  }

  /** A change's decision (the review, else the proposal's own). */
  decision(p: Proposal, c: ProposalChange): Decision | undefined { return this.review[`${p.id}/${c.id}`] || c.review; }

  /** Every change of every proposal in review order. */
  steps(): { p: Proposal; c: ProposalChange }[] { return this.list.flatMap((p) => this.lib().orderedChanges(p).map((c) => ({ p, c }))); }

  /** The accepted (not rejected) changes of a proposal, in review order: what Apply writes and Verify checks. */
  accepted(p: Proposal): ProposalChange[] { return this.lib().orderedChanges(p).filter((c) => this.decision(p, c) !== 'rejected'); }

  /** The proposal with an id, or the one being reviewed, or the only one. */
  pick(id?: string): Proposal | undefined { return this.list.find((p) => p.id === (id || this.current?.p)) || (this.list.length === 1 ? this.list[0] : undefined); }

  /** Proposals at the top; then plan steps (when the plan has them) or changes. */
  getChildren(n?: Node): Node[] {
    if (!n) return this.list.map((p) => ({ kind: 'proposal', p }));
    if (n.kind === 'proposal') {
      const ordered = this.lib().orderedChanges(n.p);
      const steps = n.p.plan.steps || [];
      if (!steps.length) return ordered.map((c) => ({ kind: 'change', p: n.p, c }));
      /** The changes of a plan step (by the change's step or the step's change list). */
      const inStep = (s: { id: string; changes?: string[] }) => ordered.filter((c) => c.step === s.id || (s.changes || []).includes(c.id));
      const rest = ordered.filter((c) => !steps.some((s) => inStep(s).includes(c)));
      return [...steps.map((s) => ({ kind: 'step' as const, p: n.p, step: s, changes: inStep(s) })), ...rest.map((c) => ({ kind: 'change' as const, p: n.p, c }))];
    }
    if (n.kind === 'step') return n.changes.map((c) => ({ kind: 'change', p: n.p, c }));
    return [];
  }

  /** A proposal (title, accepted / rejected / to review; tooltip with the summary, how many changes carry code and the file-tree diff), a step, or a change (what it does, its decision; opens it). */
  getTreeItem(n: Node): vscode.TreeItem {
    if (n.kind === 'proposal') {
      const t = new vscode.TreeItem(n.p.title, vscode.TreeItemCollapsibleState.Expanded);
      const acc = n.p.changes.filter((c) => this.decision(n.p, c) === 'accepted').length, rej = n.p.changes.filter((c) => this.decision(n.p, c) === 'rejected').length;
      const coded = n.p.changes.filter((c) => c.code).length;
      t.id = `p:${n.p.id}`; t.description = `${n.p.changes.length} changes · ${acc} accepted · ${rej} rejected · ${n.p.changes.length - acc - rej} to review`;
      t.tooltip = new vscode.MarkdownString(`**${n.p.title}**\n\n${n.p.plan.summary || ''}\n\n${acc} accepted · ${rej} rejected · ${n.p.changes.length - acc - rej} to review · ${coded} of ${n.p.changes.length} change(s) carry code\n\n\`\`\`\n${this.tree(n.p).join('\n')}\n\`\`\``);
      t.iconPath = new vscode.ThemeIcon('git-pull-request'); t.contextValue = 'proposal';
      t.command = { command: 'codeatlas.proposal.show', title: 'Show Plan', arguments: [n.p.id] };
      return t;
    }
    if (n.kind === 'step') {
      const t = new vscode.TreeItem(n.step.title || n.step.id, vscode.TreeItemCollapsibleState.Expanded);
      t.id = `s:${n.p.id}/${n.step.id}`; t.tooltip = n.step.detail; t.description = `${n.changes.length}`; t.iconPath = new vscode.ThemeIcon('list-ordered');
      return t;
    }
    const d = this.decision(n.p, n.c);
    const what = changeLabel(n.c);
    const t = new vscode.TreeItem(what.label, vscode.TreeItemCollapsibleState.None);
    t.id = `c:${n.p.id}/${n.c.id}`;
    t.description = `${n.c.seq ? `#${n.c.seq} · ` : ''}${what.file}${d ? ` · ${d}` : ''}`;
    t.tooltip = new vscode.MarkdownString().appendText(`${this.lib().describe(n.c)}\n\n${n.c.rationale || ''}`);
    t.iconPath = new vscode.ThemeIcon(d === 'accepted' ? 'check' : d === 'rejected' ? 'close' : this.current && this.current.p === n.p.id && this.current.c === n.c.id ? 'arrow-right' : 'circle-outline');
    t.contextValue = `change${d ? `.${d}` : ''}`;
    t.command = { command: 'codeatlas.review.open', title: 'Review', arguments: [n.p.id, n.c.id] };
    return t;
  }

  /** The intent pages (no code) computed by "Show Proposal Intent", by proposal id. */
  intents = new Map<string, string>();

  /** The proposal as a compact file-tree diff (+ new, - removed, ~ changed, → links; src/shared/changeview.ts proposalTree). */
  tree(p: Proposal): string[] {
    const nodes = new Map((this.store.index?.nodes || []).map((n) => [n.id, n]));
    /** The tree from src/shared/changeview.ts, with the index's nodes for names and paths (none when it fails). */
    try { return this.store.core.lib<{ proposalTree(p: Proposal, get: (id: string) => unknown): string[] }>('shared/changeview.js').proposalTree(p, (id) => nodes.get(id)); } catch { return []; }
  }

  /** The read-only pages: /<proposal>/plan.md (with the file-tree diff), /<proposal>/<change>.md, /<proposal>/verify.md and /<proposal>/intent.md (no code). */
  provideTextDocumentContent(uri: vscode.Uri): string {
    const [pid, page] = decodeURIComponent(uri.path).replace(/^\//, '').split('/');
    if (page === 'intent.md') return this.intents.get(pid) || '# Run "Show Proposal Intent" again\n';
    const p = this.list.find((x) => x.id === pid);
    if (!p) return '# Proposal not loaded\n';
    /** A fenced code block (inner fences broken so they cannot close it). */
    const fence = (lang: string, text: string) => `\n\`\`\`${lang}\n${text.replace(/```/g, '``​`')}\n\`\`\`\n`;
    /** One change in markdown: what, why, where, and its code. */
    const changeMd = (c: ProposalChange) => {
      const d = this.decision(p, c);
      let md = `### ${c.seq ? `${c.seq}. ` : ''}${changeLabel(c).label}\n\n\`${this.lib().describe(c)}\` · \`${c.op}\` · \`${c.id}\`${d ? ` · **${d}**` : ''}\n\n${c.rationale || ''}\n`;
      if (c.code?.diff) md += fence('diff', c.code.diff);
      else {
        if (c.code?.before) md += `\nBefore:\n${fence(c.code.language || '', c.code.before)}`;
        if (c.code?.after) md += `\nAfter:\n${fence(c.code.language || '', c.code.after)}`;
      }
      return md;
    };
    if (page === 'verify.md') {
      const r = this.verified.get(p.id);
      if (!r) return `# Verify "${p.title}"\n\nNot verified yet.\n`;
      return `# Verify "${p.title}"\n\n${r.files} file(s) checked against ${r.rules} rule(s).${r.errors.length ? `\n\nErrors: ${r.errors.join('; ')}` : ''}\n\n` +
        (r.findings.length ? r.findings.map((f) => `- **${f.rule}** (${f.severity}) ${f.file}:${f.line} — ${f.message}${f.changes?.length ? ` _(changes ${f.changes.join(', ')})_` : ''}`).join('\n') : 'The accepted code adds no findings.') + '\n';
    }
    if (page === 'plan.md') {
      const steps = (p.plan.steps || []).map((s) => `- **${s.title || s.id}**${s.detail ? ` — ${s.detail}` : ''}`).join('\n');
      /** A plan section: a paragraph or a list. */
      const sec = (title: string, v: unknown) => (Array.isArray(v) && v.length ? `## ${title}\n\n${v.map((x) => `- ${String(x)}`).join('\n')}\n\n` : typeof v === 'string' && v ? `## ${title}\n\n${v}\n\n` : '');
      const extra = sec('Motivation', p.plan.motivation) + sec('Approach', p.plan.approach) + sec('Risks', p.plan.risks) + sec('Testing', p.plan.testing) + sec('Open questions', p.plan.open_questions);
      const tree = this.tree(p);
      return `# ${p.title}\n\n${p.author ? `by ${p.author} · ` : ''}${p.changes.length} changes${p.status ? ` · ${p.status}` : ''}\n\n${p.plan.summary || ''}\n\n${tree.length ? `\`\`\`diff\n${tree.join('\n')}\n\`\`\`\n\n` : ''}${extra}${steps ? `## Plan\n\n${steps}\n\n` : ''}## Changes\n\n${this.lib().orderedChanges(p).map(changeMd).join('\n')}`;
    }
    const c = p.changes.find((x) => `${x.id}.md` === page);
    return c ? `# ${p.title}\n\n${changeMd(c)}` : '# Change not found\n';
  }
}

/** Register the Proposals view, its pages and the proposal and review commands: load (verified on load per Settings ▸ Proposals check), add (from the chat's edits), show the intent page (no code), show on the graph, export the merged index, the proposal format help, review (each step shown on the graph and in the Inspector), verify (auto-approve, Revise with AI), apply (Undo, Implement the rest with AI) and implement with AI. Apply and Verify work on what is shown (a workspace's repositories too). */
export function registerProposals(ctx: vscode.ExtensionContext, store: AtlasStore, graph: GraphApi): void {
  const pr = new Proposals(ctx, store);
  // the graph overlays the shown proposals (added / changed / removed nodes and links, rejected changes left out)
  pr.afterSave = () => graph.proposals({ proposals: pr.shown(), review: pr.review });
  pr.afterSave();
  const view = vscode.window.createTreeView('codeatlas.proposals', { treeDataProvider: pr, showCollapseAll: true });
  ctx.subscriptions.push(view, vscode.workspace.registerTextDocumentContentProvider(PROPOSAL_SCHEME, pr));
  void vscode.commands.executeCommand('setContext', 'codeatlas.hasProposals', pr.list.length > 0);
  /** Register one command. */
  const cmd = (id: string, fn: (...a: any[]) => unknown) => ctx.subscriptions.push(vscode.commands.registerCommand(id, fn)); // eslint-disable-line @typescript-eslint/no-explicit-any
  /** Show an error from the engine. */
  const fail = (e: unknown) => void vscode.window.showErrorMessage(`Code Atlas: ${e instanceof Error ? e.message : String(e)}`);
  /** A page of a proposal. */
  const page = (pid: string, name: string) => vscode.Uri.from({ scheme: PROPOSAL_SCHEME, path: `/${pid}/${name}` });
  /** Open a page as a read-only markdown document (beside the code when reviewing). */
  const preview = async (uri: vscode.Uri, side = false) => {
    const doc = await vscode.languages.setTextDocumentLanguage(await vscode.workspace.openTextDocument(uri), 'markdown');
    await vscode.window.showTextDocument(doc, { viewColumn: side ? vscode.ViewColumn.Beside : vscode.ViewColumn.Active, preview: true, preserveFocus: side });
  };
  /** The proposal behind a command argument (a tree node or an id). */
  const proposalOf = (x: unknown) => pr.pick(typeof x === 'string' ? x : (x as { p?: { id: string } })?.p?.id);
  /** Index nodes by id (for where a change's code goes). */
  const nodeOf = () => { const m = new Map((store.index?.nodes || []).map((n) => [n.id, n])); return (id: string) => m.get(id) as { kind: string; path?: string; line?: number; endLine?: number } | undefined; };
  /** The changes as the engine's applier takes them. */
  const codeChanges = (changes: ProposalChange[]) => {
    const at = nodeOf(); const lib = store.core.lib<ApplyModule>('shared/applycode.js');
    return changes.map((c) => ({ id: c.id, op: c.op, seq: c.seq, title: c.rationale, code: c.code, site: lib.siteOf(c, at) }));
  };

  /** Review one change: mark it current, open its code and its page beside it, show it on the graph (when open) and its node in the Inspector. */
  const open = async (pid: string, cid: string) => {
    const p = pr.list.find((x) => x.id === pid); const c = p?.changes.find((x) => x.id === cid);
    if (!p || !c) return;
    pr.current = { p: pid, c: cid };
    void vscode.commands.executeCommand('setContext', 'codeatlas.reviewing', true);
    pr.save();
    const site = store.core.lib<ApplyModule>('shared/applycode.js').siteOf(c, nodeOf());
    if (site.file && store.root && fs.existsSync(store.uri(site.file).fsPath)) {
      const l = Math.max(0, (site.line || 1) - 1);
      await vscode.window.showTextDocument(store.uri(site.file), { selection: new vscode.Range(l, 0, l, 0), preview: true, viewColumn: vscode.ViewColumn.One });
    }
    await preview(page(pid, `${cid}.md`), true);
    // the graph (when open) shows the change: its node, or the lowest container holding both ends of a link; the Inspector shows the node
    const ends = [c.target, c.node?.id, c.edge?.from, c.edge?.to, c.new_parent].filter((x): x is string => !!x);
    if (ends.length && graph.isOpen()) graph.post({ type: 'command', name: 'focusChange', arg: { ends, edge: !!c.edge } });
    const shown = (store.index?.nodes || []).find((n) => ends.includes(n.id));
    if (shown) void vscode.commands.executeCommand('codeatlas.inspector.select', shown.id);
  };
  /** Move through the changes of every proposal in review order (+1, −1, or to the first / last). */
  const step = (by: number | 'first' | 'last') => {
    const all = pr.steps(); if (!all.length) return;
    const i = pr.current ? all.findIndex((s) => s.p.id === pr.current!.p && s.c.id === pr.current!.c) : -1;
    const j = by === 'first' ? 0 : by === 'last' ? all.length - 1 : Math.min(all.length - 1, Math.max(0, i + by));
    return open(all[j].p.id, all[j].c.id);
  };
  /** Decide the current (or given) change and go to the next. */
  const decide = (d: Decision, x?: unknown) => {
    const n = x as { kind?: string; p?: Proposal; c?: ProposalChange } | undefined;
    const target = n && n.kind === 'change' && n.p && n.c ? { p: n.p.id, c: n.c.id } : pr.current;
    if (!target) return;
    pr.review[`${target.p}/${target.c}`] = d;
    pr.current = target;
    pr.save();
    return step(1);
  };

  cmd('codeatlas.view.proposals', () => vscode.commands.executeCommand('codeatlas.proposals.focus'));
  /** Load proposal files (the given one, e.g. from the chat, or picked): validate, normalize, replace one with the same id, verify those with code (unless the check is off); returns the loaded ids. */
  const load = async (given?: unknown): Promise<string[]> => {
    const uris = given instanceof vscode.Uri ? [given] : await vscode.window.showOpenDialog({ title: 'Load proposal', canSelectMany: true, filters: { Proposal: ['json'] } });
    if (!uris) return [];
    const ids: string[] = [];
    for (const u of uris) {
      try {
        const data = JSON.parse(Buffer.from(await vscode.workspace.fs.readFile(u)).toString('utf8')) as unknown;
        const v = pr.lib().validate(data);
        if (v.errors.length) { void vscode.window.showErrorMessage(`${u.path.split('/').pop()}: not a valid proposal — ${v.errors.slice(0, 3).join('; ')}`); continue; }
        const p = pr.lib().normalize(data);
        pr.list = [...pr.list.filter((x) => x.id !== p.id), p];
        ids.push(p.id);
        if (v.warnings.length) void vscode.window.showWarningMessage(`${p.title}: ${v.warnings.slice(0, 3).join('; ')}`);
      } catch (e) { fail(e); }
    }
    pr.save();
    await vscode.commands.executeCommand('codeatlas.proposals.focus');
    // Settings ▸ Proposals check: verify each loaded proposal's code against the standards (and accept what passes)
    if (vscode.workspace.getConfiguration('codeatlas').get<string>('proposalCheck', 'verify') !== 'off') {
      for (const id of ids) { const p = pr.pick(id); if (p && p.changes.some((c) => c.code)) void verify(p, true); }
    }
    return ids;
  };
  cmd('codeatlas.loadProposal', load);
  cmd('codeatlas.proposal.load', load);
  cmd('codeatlas.unloadProposal', async (x?: unknown) => {
    const p = proposalOf(x) || (pr.list.length ? await vscode.window.showQuickPick(pr.list.map((q) => ({ label: q.title, p: q })), { title: 'Unload proposal' }).then((r) => r?.p) : undefined);
    if (!p) return;
    pr.list = pr.list.filter((q) => q.id !== p.id);
    for (const k of Object.keys(pr.review)) if (k.startsWith(`${p.id}/`)) delete pr.review[k];
    if (pr.current?.p === p.id) { pr.current = null; void vscode.commands.executeCommand('setContext', 'codeatlas.reviewing', false); }
    pr.save();
    // its status colours go with the overlay; its impact heat and highlights go too
    graph.post({ type: 'command', name: 'clearHeat' });
  });
  cmd('codeatlas.proposal.onGraph', async () => {
    const items = [{ label: 'All loaded proposals', id: '__all__' as string | null }, ...pr.list.map((p) => ({ label: p.title, description: p.id, id: p.id as string | null })), { label: 'None (the code as it is)', id: null }];
    const pick = await vscode.window.showQuickPick(items.map((i) => ({ ...i, picked: i.id === pr.onGraph })), { title: 'Show on the graph' });
    if (!pick) return;
    pr.onGraph = pick.id; pr.save();
    graph.post({ type: 'command', name: 'clearHeat' });
    await vscode.commands.executeCommand('codeatlas.view.graph');
  });
  cmd('codeatlas.exportMerged', async () => {
    if (!store.index) { void vscode.window.showWarningMessage('Code Atlas: index the repository first.'); return; }
    const shown = pr.shown();
    /** The index with the shown proposals applied under the review decisions (shared/proposal.ts apply). */
    const o = store.core.lib<{ apply(i: unknown, p: Proposal[], o: { review: Record<string, Decision> }): { index: Record<string, unknown>; warnings: unknown[] } }>('shared/proposal.js').apply(store.index, shown, { review: pr.review });
    try { const f = await store.core.call<string | null>('saveJSON', 'merged-index.json', { ...o.index, review: pr.review, warnings: o.warnings }); if (f) vscode.window.setStatusBarMessage(`Saved ${f} (${shown.length} proposal(s) merged)`, 4000); } catch (e) { fail(e); }
  });
  cmd('codeatlas.help', async () => {
    const example = {
      format: 'codeatlas.proposal/v1', id: 'add-free-shipping', title: 'Free shipping over $50', status: 'draft',
      plan: { summary: 'Waive shipping when the cart total exceeds $50.', motivation: '…', approach: '…', steps: [{ id: 's1', title: 'Add threshold helper', changes: ['c1', 'c2'] }], risks: ['…'], testing: ['…'] },
      changes: [
        { id: 'c1', op: 'add_node', step: 's1', node: { id: 'web/lib/pricing.ts::qualifiesForFreeShipping', kind: 'function', signature: 'export function qualifiesForFreeShipping(total: number): boolean' }, rationale: 'pure helper, unit tested' },
        { id: 'c2', op: 'add_edge', edge: { from: 'web/lib/pricing.ts::quote', to: 'web/lib/pricing.ts::qualifiesForFreeShipping', relation: 'calls' }, rationale: 'quote() decides shipping' },
      ],
    };
    pr.intents.set('_help', `# Proposal format\n\nA proposal is a JSON plan document plus graph changes. Minimal example:\n\n\`\`\`json\n${JSON.stringify(example, null, 2)}\n\`\`\`\n\nOps: \`add_node\`, \`modify_node\`, \`remove_node\`, \`move_node\`, \`add_edge\`, \`remove_edge\`. Full reference: \`docs/PROPOSAL_FORMAT.md\` and the JSON schema \`schema/proposal.schema.json\` (bundled with Code Atlas).\n`);
    await vscode.commands.executeCommand('markdown.showPreview', page('_help', 'intent.md'));
  });
  cmd('codeatlas.proposal.show', (x?: unknown) => { const p = proposalOf(x); if (p) return preview(page(p.id, 'plan.md')); });
  cmd('codeatlas.proposal.intent', async (x?: unknown) => {
    const p = proposalOf(x);
    if (!p || !store.key()) return;
    const sv = store.core.lib<SchemaModule>('shared/schemaview.js');
    const ordered = pr.lib().orderedChanges(p);
    // what Apply would find in the files now (nothing is written): applied already, or a conflict
    const outcomes = new Map<string, string>();
    const withCode = ordered.filter((c) => c.code);
    if (withCode.length) { try { const r = await store.core.call<{ outcomes: { id: string; status: string }[] }>('proposalEdits', store.key(), codeChanges(withCode)); for (const o of r.outcomes) outcomes.set(o.id, o.status); } catch { /* review states only */ } }
    const nodes = new Map((store.index?.nodes || []).map((n) => [n.id, n]));
    const incoming = new Map<string, number>();
    for (const e of store.index?.edges || []) incoming.set(e.to, (incoming.get(e.to) || 0) + 1);
    const list = ordered.map((c) => sv.changeIntent(c, { get: (id) => nodes.get(id), review: pr.decision(p, c), outcome: outcomes.get(c.id), incoming: (id) => incoming.get(id) || 0 }));
    pr.intents.set(p.id, sv.intentMarkdown(p, list));
    await vscode.commands.executeCommand('markdown.showPreview', page(p.id, 'intent.md'));
  });
  cmd('codeatlas.review.open', (pid: string, cid: string) => open(pid, cid));
  cmd('codeatlas.review.accept', (x?: unknown) => decide('accepted', x));
  cmd('codeatlas.review.reject', (x?: unknown) => decide('rejected', x));
  cmd('codeatlas.review.next', () => step(1));
  cmd('codeatlas.review.prev', () => step(-1));
  cmd('codeatlas.review.first', () => step('first'));
  cmd('codeatlas.review.last', () => step('last'));
  cmd('codeatlas.review.exit', () => { pr.current = null; void vscode.commands.executeCommand('setContext', 'codeatlas.reviewing', false); pr.save(); });
  cmd('codeatlas.proposal.save', async (x?: unknown) => {
    const p = proposalOf(x); if (!p) return;
    const out = { ...p, changes: p.changes.map((c) => ({ ...c, review: pr.decision(p, c) })) };
    try { const f = await store.core.call<string | null>('saveJSON', `${p.id}.json`, out); if (f) vscode.window.setStatusBarMessage(`Saved ${f}`, 3000); } catch (e) { fail(e); }
  });
  /**
   * Verify a proposal's accepted code against the standards and show the result. Where the check is Verify and
   * auto-approve, the changes that pass and have no decision yet are accepted; findings offer Revise with AI (a new
   * planning request for a revised proposal without them).
   * It checks the shown index's repositories (a workspace too).
   */
  const verify = async (p: Proposal, quiet = false) => {
    if (!store.key()) return;
    try {
      const r = await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: `Verifying "${p.title}" against the standards…` },
        () => store.core.call<Standards>('proposalVerify', store.key(), codeChanges(pr.accepted(p))));
      pr.verified.set(p.id, r);
      let approved = 0;
      if (vscode.workspace.getConfiguration('codeatlas').get<string>('proposalCheck', 'verify') === 'verify-approve') {
        const failing = new Set(r.findings.flatMap((f) => f.changes || []));
        for (const c of p.changes) if (c.code && !failing.has(c.id) && !pr.decision(p, c)) { pr.review[`${p.id}/${c.id}`] = 'accepted'; approved++; }
      }
      pr.save();
      if (!quiet || r.findings.length) await preview(page(p.id, 'verify.md'), true);
      if (r.findings.length) {
        const revise = 'Revise with AI';
        const pick = await vscode.window.showWarningMessage(`"${p.title}": ${r.findings.length} finding(s) against the standards${approved ? `; ${approved} passing change(s) accepted` : ''}.`, revise);
        if (pick === revise) {
          /** The shared prompt that asks for a revised proposal without the findings (src/shared/prompts.ts). */
          const lib = store.core.lib<{ reviseProposalPrompt(p: unknown, items: unknown[]): string }>('shared/prompts.js');
          await sendToChat(`Revise "${p.title}" without its findings`, lib.reviseProposalPrompt(p, r.findings.slice(0, 40)), 'plan');
        }
      } else if (approved) vscode.window.setStatusBarMessage(`Verified: ${approved} change(s) accepted`, 4000);
    } catch (e) { fail(e); }
  };
  cmd('codeatlas.proposal.verify', async (x?: unknown) => {
    const p = proposalOf(x); if (!p || !store.key()) { void vscode.window.showWarningMessage('Code Atlas: load a proposal first.'); return; }
    await verify(p);
  });
  cmd('codeatlas.proposal.add', (data: unknown) => {
    const v = pr.lib().validate(data);
    if (v.errors.length) { void vscode.window.showErrorMessage(`Not a valid proposal — ${v.errors.slice(0, 3).join('; ')}`); return undefined; }
    const p = pr.lib().normalize(data);
    pr.list = [...pr.list.filter((x) => x.id !== p.id), p];
    pr.save();
    void vscode.commands.executeCommand('codeatlas.proposals.focus');
    return p.id;
  });
  /** Implement a proposal's accepted changes with AI in the chat (Agent mode), naming those already applied. */
  const implement = async (p: Proposal, applied: string[] = []) => {
    const accepted = pr.accepted(p).filter((c) => !applied.includes(c.id));
    if (!accepted.length) { void vscode.window.showWarningMessage('Every change is rejected or applied.'); return; }
    /** The shared prompt that implements accepted changes (src/shared/prompts.ts). */
    const lib = store.core.lib<{ implementPrompt(p: unknown, a: unknown[], applied?: string[]): string }>('shared/prompts.js');
    await sendToChat(`Implement ${accepted.length} change(s) of "${p.title}"`, lib.implementPrompt(p, accepted, applied), 'auto');
  };
  cmd('codeatlas.proposal.implement', (x?: unknown) => { const p = proposalOf(x); if (p) return implement(p); });
  /** Undo an Apply: restore each edited file's text, delete each created file whose text is still what Apply wrote. */
  const undoApply = async (res: ProposalEdits) => {
    const we = new vscode.WorkspaceEdit();
    for (const e of res.edits) {
      const uri = store.uri(e.path);
      const doc = await vscode.workspace.openTextDocument(uri).then((d) => d, () => null);
      if (!doc) continue;
      if (e.original == null) { if (doc.getText() === e.updated) we.deleteFile(uri, { ignoreIfNotExists: true }); continue; }
      we.replace(uri, new vscode.Range(0, 0, doc.lineCount, 0), e.original);
    }
    if (await vscode.workspace.applyEdit(we)) vscode.window.setStatusBarMessage('Apply undone', 3000);
  };
  cmd('codeatlas.proposal.apply', async (x?: unknown) => {
    const p = proposalOf(x); if (!p || !store.key()) { void vscode.window.showWarningMessage('Code Atlas: load a proposal first.'); return; }
    const changes = pr.accepted(p);
    if (!changes.length) { void vscode.window.showWarningMessage('Every change is rejected.'); return; }
    let res: ProposalEdits;
    try { res = await store.core.call<ProposalEdits>('proposalEdits', store.key(), codeChanges(changes)); } catch (e) { fail(e); return; }
    const we = new vscode.WorkspaceEdit();
    const conflicts: string[] = [];
    for (const e of res.edits) {
      const uri = store.uri(e.path);
      const meta = { label: `${e.path} (+${e.added} −${e.removed})`, description: e.changes.join(', '), needsConfirmation: true };
      if (e.original == null) {
        if (fs.existsSync(uri.fsPath)) { conflicts.push(`${e.path}: created since the proposal was read`); continue; }
        we.createFile(uri, { contents: Buffer.from(e.updated, 'utf8') }, meta);
        continue;
      }
      // the file must still be what the engine read: on disk and in any open editor
      const open = vscode.workspace.textDocuments.find((d) => d.uri.fsPath === uri.fsPath);
      if (open?.isDirty || !fs.existsSync(uri.fsPath) || sha1(fs.readFileSync(uri.fsPath)) !== e.hash) { conflicts.push(`${e.path}: changed since it was read`); continue; }
      // only the changed lines, so the refactor preview shows the change itself
      const n = store.core.lib<ApplyModule>('shared/applycode.js').narrowEdit(e.original, e.updated);
      we.replace(uri, new vscode.Range(n.start.line, n.start.ch, n.end.line, n.end.ch), n.text, meta);
    }
    /** How many changes have an outcome. */
    const count = (s: string) => res.outcomes.filter((o) => o.status === s).length;
    const summary = `${count('applied')} change(s) apply, ${count('already')} already in the code, ${count('conflict') + conflicts.length} conflict(s), ${count('needs-ai')} need the AI.`;
    if (!we.size) { void vscode.window.showWarningMessage(`Nothing to apply. ${summary}${conflicts.length ? ` ${conflicts.join('; ')}` : ''}`); return; }
    // the refactor preview lists every file; nothing changes until the developer applies it there
    const ok = await vscode.workspace.applyEdit(we, { isRefactoring: true });
    if (conflicts.length) void vscode.window.showWarningMessage(`Skipped: ${conflicts.join('; ')}`);
    if (!ok) return;
    // Undo restores every edited file and deletes created ones that are unchanged; changes without code (or in conflict) can go to the AI
    const applied = res.outcomes.filter((o) => o.status === 'applied' || o.status === 'already').map((o) => o.id);
    const rest = changes.length - applied.length;
    const undo = 'Undo', more = `Implement the other ${rest} with AI`;
    const pick = await vscode.window.showInformationMessage(`Applied "${p.title}": ${summary} Review and save the edited files.`, undo, ...(rest > 0 ? [more] : []));
    if (pick === undo) await undoApply(res);
    else if (pick === more) await implement(p, applied);
  });
}
