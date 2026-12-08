/*
 * The Inspector, natively: the symbol (or file) under the editor's cursor, or
 * the node selected on the graph (folders and packages too), as a tree — a
 * header (kind and status tags, id, place, what it contains), its
 * documentation (or "No documentation — click to add"), metrics as label /
 * value rows with their limits (a warning icon when over, how many are over,
 * Halstead folded), its findings (a severity summary, one group per rule worst
 * first with its advice and places, Fix / Add docs), the tests that test it
 * (or a test file's own cases), the wiki pages citing it, its design facts
 * (layer, coupling Ca / Ce / I / A / D, cycles, hotspots, pattern roles),
 * relations both ways, and on request its impact (dependents by depth,
 * affected files, risk, the tests to run) with "Run affected tests". Every
 * measure has a tooltip from the shared glossary. The title bar has Impact,
 * Show in Graph and Open File. The graph model, impact analysis and glossary
 * are the engine's shared modules.
 */
import * as vscode from 'vscode';
import type { AtlasStore } from '../store';
import type { Finding, ImpactResult, IndexEdge, IndexNode, Model, TestReport } from '../types';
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

/** The shared glossary (src/shared/glossary.ts): what each measure is and how to read it. */
interface GlossaryModule { TIPS: Record<string, [string, string]>; tipText(key: string | undefined, own: string): string }
/** The design report fields the Inspector reads (src/shared/design.ts DesignReport). */
interface Design {
  config: { thresholds: { cyclomatic: number; cognitive: number; crap: number; maintainability: number } };
  units: { id: string; ca: number; ce: number; instability: number; abstractness: number; distance: number; types: number }[];
  cycles: { nodes: string[]; level: string }[];
  hotspots: { id: string; metric: string; value: number; limit: number }[];
  patterns: { pattern: string; evidence: string; participants: { id: string; role: string }[] }[];
  layerOf: Record<string, string>; fileCoupling: Record<string, { ca: number; ce: number }>;
}
/** A wiki page citing a file or folder (wikiPages). */
interface WikiPage { page: string; title: string; summary?: string }

/** Kinds that are folders of code (their docs come from a README). */
const UNITS = new Set(['dir', 'package', 'repository']);
/** Severities, worst first. */
const SEVS = ['error', 'warning', 'info', 'hint'] as const;

/** A tree node: a section, or one line in it (optionally pointing at a node or a place, running a command, or holding lines of its own). */
type Node = { kind: 'section'; id: string; label: string; icon: string; lines: Line[]; open?: boolean; tooltip?: string } | { kind: 'line'; line: Line };
/** One line of a section: opens a node or a place, or runs a command; may hold folded lines. */
interface Line { label: string; description?: string; tooltip?: string | vscode.MarkdownString; icon?: string; node?: string; file?: string; at?: number; command?: vscode.Command; children?: Line[]; context?: string; warn?: boolean }

/** The Inspector tree for one node: header, docs, proposed changes, metrics, findings, tests, wiki pages, design, relations, contains and impact. Labels are translated with vscode.l10n. */
class Inspector implements vscode.TreeDataProvider<Node> {
  private readonly changed = new vscode.EventEmitter<Node | undefined>();
  readonly onDidChangeTreeData = this.changed.event;
  /** The node shown (null: nothing under the cursor). */
  current: string | null = null;
  /** The impact of the current node, once asked for. */
  impact: ImpactResult | null = null;
  private model: Model | null = null;
  private modelOf: unknown = null;
  /** The wiki pages citing each node (loaded once per node and index). */
  private readonly wiki = new Map<string, WikiPage[]>();
  /** The test report (set by the Tests view). */
  tests: () => TestReport | null = () => null;

  /** Rebuild the model and forget the wiki pages when the index changes. */
  constructor(private readonly store: AtlasStore) { store.onDidChange(() => { this.model = null; this.wiki.clear(); this.changed.fire(undefined); }); }

  /** The glossary tooltip of a measure: what it is, how to read it, then this value's note. */
  private tip(key: string, own = ''): vscode.MarkdownString {
    const g = this.store.core.lib<GlossaryModule>('shared/glossary.js');
    return new vscode.MarkdownString().appendText(g.tipText(key, own).trim());
  }

  /** Load the wiki pages citing a node's file or folder, then redraw (nothing when there is no wiki). */
  private loadWiki(id: string, rel: string): void {
    if (this.wiki.has(id) || !this.store.root) return;
    this.wiki.set(id, []);
    const key = this.store.source.kind === 'workspace' ? `workspace:${this.store.source.name}` : this.store.root;
    void this.store.core.call<WikiPage[]>('wikiPages', key, rel).then((pages) => { this.wiki.set(id, pages || []); if (pages && pages.length && this.current === id) this.changed.fire(undefined); }, () => undefined);
  }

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

  /** The sections for the current node, in the order of the app's Inspector. Labels are translated with vscode.l10n. */
  private sections(): Node[] {
    const m = this.get(); const id = this.current;
    const n = id && m ? m.get(id) : undefined;
    if (!m || !id || !n) return [];
    const where = this.place(id);
    const unit = UNITS.has(n.kind);
    const out: Node[] = [];
    /** Add a section (left out when it has no lines). Labels are translated with vscode.l10n. */
    const sec = (sid: string, label: string, icon: string, lines: Line[], open = false, tooltip?: string) => { if (lines.length) out.push({ kind: 'section', id: sid, label: vscode.l10n.t(label), icon, lines, open, tooltip }); };

    // header: kind and status tags, id, place, what it holds
    const tags = [n.kind, n.status, n.test ? 'test' : '', n.moved ? 'moved' : ''].filter(Boolean).join(' · ');
    const head: Line[] = [{ label: n.qualifiedName || n.name, description: tags, tooltip: n.id, icon: 'symbol-' + (n.kind === 'function' || n.kind === 'method' ? 'method' : n.kind === 'class' ? 'class' : n.kind === 'file' ? 'file' : unit ? 'folder' : 'misc'), file: where.file, at: where.line }];
    head.push({ label: n.id, description: vscode.l10n.t('id'), icon: 'symbol-key' });
    if (n.signature) head.push({ label: String(n.signature), icon: 'symbol-parameter' });
    if (where.file && !unit) head.push({ label: `${where.file}${n.line ? `:${n.line}${n.endLine && n.endLine !== n.line ? `–${n.endLine}` : ''}` : ''}`, icon: 'location', file: where.file, at: where.line });
    if (n.language) head.push({ label: String(n.language), description: vscode.l10n.t('language'), icon: 'code' });
    for (const [k, v] of [['package', n.packageName], ['manifest', n.manifest], ['revision', n.rev ? `${n.rev}${n.dirty ? '+dirty' : ''}${n.branch ? ` (${n.branch})` : ''}` : undefined]] as [string, unknown][]) if (v) head.push({ label: String(v), description: vscode.l10n.t(k), icon: 'info' });
    const routes = n.routes as { method?: string; path: string }[] | undefined;
    if (routes?.length) head.push({ label: routes.map((r) => `${r.method || 'ANY'} ${r.path}`).join(', '), description: vscode.l10n.t('routes'), icon: 'globe' });
    const kids = m.childrenOf(id);
    if (kids.length) { const c: Record<string, number> = {}; for (const k of kids) { const kk = m.get(k)!.kind; c[kk] = (c[kk] || 0) + 1; } head.push({ label: Object.entries(c).map(([k, v]) => `${v} ${k}`).join(', '), description: vscode.l10n.t('contains'), icon: 'list-tree' }); }
    sec('what', unit ? 'Folder' : n.kind === 'file' ? 'File' : 'Symbol', 'symbol-namespace', head, true);

    // documentation (a folder's from its README); none: click to add
    const doc = n.doc as { summary?: string; description?: string; source?: string; params?: { name?: string; text?: string }[]; returns?: { text?: string }[] } | undefined;
    sec('docs', 'Documentation', 'book', doc && (doc.summary || doc.description)
      ? [{ label: doc.summary || doc.description!.split('\n')[0], description: doc.source ? String(doc.source) : undefined, tooltip: new vscode.MarkdownString().appendText(`${doc.summary || ''}\n\n${doc.description || ''}`), icon: 'note', file: unit && doc.source ? String(doc.source) : undefined },
        ...(doc.params || []).map((p) => ({ label: `${p.name || 'param'}: ${p.text || ''}`, icon: 'symbol-parameter' })),
        ...(doc.returns || []).map((r) => ({ label: `returns ${r.text || ''}`, icon: 'arrow-right' }))]
      : [{ label: vscode.l10n.t('No documentation — click to add'), description: unit ? vscode.l10n.t('a README.md') : vscode.l10n.t('a docstring'), icon: 'warning', command: { command: 'codeatlas.inspector.addDocs', title: 'Add documentation', arguments: [id] } }], true);

    // proposed changes on this node (the graph's proposal overlay)
    const changes = n.changes as string[] | undefined;
    if (changes?.length) sec('changes', `Proposed changes (${changes.length})`, 'git-pull-request', [...new Set(changes)].map((k) => ({ label: k, icon: 'diff', command: { command: 'codeatlas.review.open', title: 'Review', arguments: k.split('/') } })), true);

    // metrics: label / value, limit and a warning when over it; Halstead folded
    const th = (this.store.index?.design as Design | undefined)?.config.thresholds || { cyclomatic: 10, cognitive: 15, crap: 30, maintainability: 10 };
    const mt = n.metrics as Record<string, number | string | null | undefined> | undefined;
    const fm = n.fileMetrics as Record<string, number | null | undefined> | undefined;
    /** One measure: label, value, its limit (warning when over) and its glossary tooltip. */
    const row = (label: string, key: string, value: string, own: string, bad?: boolean, limit?: string): Line => ({ label, description: `${value}${limit ? `   (${limit})` : ''}`, tooltip: this.tip(key, own), icon: bad ? 'warning' : limit ? 'pass' : 'dash', warn: bad });
    if (mt) {
      const cc = Number(mt.cc), cog = Number(mt.cog), mi = Number(mt.mi), crap = mt.crap == null ? null : Number(mt.crap);
      const over = [cc > th.cyclomatic, cog > th.cognitive, mi < th.maintainability, (crap || 0) > th.crap].filter(Boolean).length;
      sec('metrics', over ? `Metrics · ${over} over the limit` : 'Metrics', 'pulse', [
        row('Cyclomatic', 'cyclomatic', String(cc), `McCabe: ${cc} independent paths. Limit ${th.cyclomatic}.`, cc > th.cyclomatic, `≤ ${th.cyclomatic}`),
        row('Cognitive', 'cognitive', String(cog), `Limit ${th.cognitive}.`, cog > th.cognitive, `≤ ${th.cognitive}`),
        row('Maintainability', 'maintainability', String(mi), '20+ good, 10–19 moderate, under 10 low.', mi < th.maintainability, `≥ ${th.maintainability}`),
        row('CRAP', 'crap', crap == null ? '—' : String(crap), crap == null ? 'Needs a coverage report.' : `Over ${th.crap} is risky to change.`, crap == null ? undefined : crap > th.crap, crap == null ? undefined : `≤ ${th.crap}`),
        row('Growth', 'growth', String(mt.bigO ?? '—'), `Estimated from ${mt.bigOWhy || 'its loops'}.`, /2ⁿ|³|\^|² log/.test(String(mt.bigO || '')) || undefined),
        row('Nesting', 'nesting', String(mt.nest ?? '—'), 'Deepest nesting of control structures.', Number(mt.nest) > 4 || undefined),
        row('Lines', 'lines', String(mt.loc ?? '—'), 'Lines of code (no blanks or comments).'),
        row('Coverage', 'coverage', mt.cov == null ? '—' : `${mt.cov}%`, mt.cov == null ? 'Not in the coverage report (or none found).' : 'Share of its reported lines run by the tests.'),
        { label: vscode.l10n.t('Halstead measures'), icon: 'symbol-numeric', tooltip: this.tip('halstead'), children: [
          { label: `Volume ${mt.hv ?? '—'}`, icon: 'dash' }, { label: `Difficulty ${mt.hd ?? '—'}`, icon: 'dash' }, { label: `Effort ${mt.he ?? '—'}`, icon: 'dash' }, { label: `Estimated bugs ${mt.hb ?? '—'}${mt.recursive ? ' · recursive' : ''}`, icon: 'dash' }] },
      ], over > 0);
    } else if (fm) {
      const loc = Number(fm.loc) || 0, comments = Number(fm.comments) || 0, maxCc = Number(fm.maxCc) || 0;
      sec('metrics', 'Metrics', 'pulse', [
        row('Lines', 'lines', String(loc), 'Lines of code (no blanks or comments).'),
        row('Functions', 'file-functions', String(fm.functions ?? 0), 'Functions and methods measured.'),
        row('Complexity', 'file-complexity', String(fm.cc ?? 0), `Most complex: ${maxCc}.`, maxCc > th.cyclomatic * 2 || undefined),
        row('Most complex', 'file-maxcc', String(maxCc), `Limit ${th.cyclomatic}.`, maxCc > th.cyclomatic, `≤ ${th.cyclomatic}`),
        row('Comments', 'comments', loc ? `${Math.round((100 * comments) / (loc + comments))}%` : '—', 'Comment lines of all non-blank lines.'),
        row('Copied', 'copied', fm.dupLines ? `${fm.dupLines} lines` : '0', 'Lines in copies of code elsewhere.', (Number(fm.dupLines) || 0) > 20 || undefined),
        row('Coverage', 'coverage', fm.cov == null ? '—' : `${fm.cov}%`, fm.cov == null ? 'Not in the coverage report (or none found).' : 'Reported lines run by the tests.'),
      ]);
    }

    // findings under the node: severity summary, then one group per rule (worst first, then most frequent) with its advice and places
    const under = this.findingsUnder(m, id);
    if (under.length) {
      const by = new Map<string, Finding[]>();
      for (const f of under) { const l = by.get(f.rule); if (l) l.push(f); else by.set(f.rule, [f]); }
      /** The worst severity of a rule's findings, for ordering (lower is worse). */
      const rank = (l: Finding[]) => Math.min(...l.map((f) => SEVS.indexOf(f.severity)));
      const groups = [...by].sort((a, b) => rank(a[1]) - rank(b[1]) || b[1].length - a[1].length);
      const summary = SEVS.map((sv) => [sv, under.filter((f) => f.severity === sv).length] as const).filter(([, c]) => c).map(([sv, c]) => `${c} ${sv}`).join(' · ');
      const docs = under.filter((f) => f.category === 'docs');
      const lines: Line[] = [{ label: summary, description: docs.length ? `${docs.length} docs` : undefined, icon: 'graph', tooltip: this.tip('severity') }];
      lines.push({ label: vscode.l10n.t('Fix with AI'), description: vscode.l10n.t('{0} finding(s)', under.length - docs.length), icon: 'sparkle', command: { command: 'codeatlas.inspector.fix', title: 'Fix', arguments: [id] } });
      if (docs.length) lines.push({ label: vscode.l10n.t('Add docs'), description: vscode.l10n.t('{0} missing', docs.length), icon: 'edit', command: { command: 'codeatlas.inspector.addDocs', title: 'Add docs', arguments: [id] } });
      for (const [rule, list] of groups) {
        const worst = SEVS[rank(list)];
        /** One place of the rule: where, its symbol and its own detail; opens it. */
        const place = (f: Finding): Line => ({ label: `${f.file}:${f.line}`, description: [f.node && m.get(f.node)?.name, f.message].filter(Boolean).join(' — '), icon: 'location', file: f.file, at: f.line, context: f.fix ? 'inspector.finding.fix' : 'inspector.finding', tooltip: f.fix ? new vscode.MarkdownString().appendCodeblock(f.fix, 'diff') : undefined });
        lines.push(list.length > 1
          ? { label: rule, description: `${list.length} × · ${list[0].note || list[0].message}`, icon: worst === 'error' ? 'error' : worst === 'warning' ? 'warning' : 'info', tooltip: new vscode.MarkdownString().appendText(`${list[0].message}\n\n${list[0].note || ''}`), children: list.slice(0, 60).map(place), context: 'inspector.rule' }
          : { ...place(list[0]), label: rule, description: `${list[0].file}:${list[0].line} — ${list[0].message}`, icon: worst === 'error' ? 'error' : worst === 'warning' ? 'warning' : 'info', tooltip: new vscode.MarkdownString().appendText(`${list[0].message}\n\n${list[0].note || ''}`) });
      }
      sec('findings', `Findings (${under.length})`, 'warning', lines, true);
    }

    // tests: for a source file, the test files that test it with their cases; for a test file, its own cases
    const rep = this.tests();
    if (rep && n.path && (n.kind === 'file' || n.kind === 'test' || unit)) {
      /** A test file with its cases (and what each checks). */
      const tfile = (t: TestReport['files'][number]): Line => ({ label: t.file, description: `${t.cases.filter((c) => !c.suite).length} cases`, icon: 'beaker', file: t.file, children: t.cases.map((c) => ({ label: c.name, description: c.doc, icon: c.suite ? 'symbol-namespace' : c.assertions ? 'pass' : 'warning', file: t.file, at: c.line, tooltip: c.assertions ? undefined : vscode.l10n.t('No assertion: this test passes whatever the code does.') })) });
      if (n.test) { const f = rep.files.find((x) => x.file === n.path); if (f) sec('tests', 'Tests', 'beaker', [tfile(f)], true); }
      else if (n.kind === 'file') {
        const t = (rep.testedBy[n.path] || []).map((p) => rep.files.find((x) => x.file === p)).filter((x): x is TestReport['files'][number] => !!x);
        sec('tests', `Tests (${t.length})`, 'beaker', t.length ? [...t.map(tfile), { label: vscode.l10n.t('Add tests for what is not covered'), icon: 'sparkle', command: { command: 'codeatlas.inspector.writeTests', title: 'Write tests', arguments: [n.path] } }]
          : [{ label: vscode.l10n.t('No test imports or calls this file — write tests with AI'), icon: 'warning', command: { command: 'codeatlas.inspector.writeTests', title: 'Write tests', arguments: [n.path] } }]);
      } else {
        const t = rep.files.filter((f) => f.covers.some((c) => c.startsWith(n.path + '/')) || f.file.startsWith(n.path + '/'));
        if (t.length) sec('tests', `Tests (${t.length})`, 'beaker', t.slice(0, 50).map(tfile));
      }
    }

    // wiki pages citing its file or folder
    const rel = unit ? n.id : where.file;
    if (rel) { this.loadWiki(id, rel); const pages = this.wiki.get(id) || []; sec('wiki', `Wiki (${pages.length})`, 'library', pages.slice(0, 12).map((p) => ({ label: p.title, description: p.page, tooltip: p.summary || p.page, icon: 'book', file: p.page }))); }

    // design facts: layer, coupling, cycles, hotspots, pattern roles
    const d = this.store.index?.design as Design | undefined;
    if (d) {
      const fileId = where.file ? [...m.nodes.values()].find((x) => x.kind === 'file' && x.path === where.file)?.id : undefined;
      const design: Line[] = [];
      const layer = d.layerOf?.[id] || d.layerOf?.[id.split('::')[0]] || (fileId ? d.layerOf?.[fileId] : undefined);
      if (layer) design.push({ label: vscode.l10n.t('Layer: {0}', layer), icon: 'layers' });
      const u = d.units?.find((x) => x.id === id);
      if (u && u.ca + u.ce > 0) design.push({ label: `Ca ${u.ca} · Ce ${u.ce} · I ${u.instability} · A ${u.abstractness} · D ${u.distance}`, description: u.distance > 0.7 && u.types > 0 ? vscode.l10n.t('far from the main sequence') : undefined, warn: u.distance > 0.7 && u.types > 0, icon: 'type-hierarchy',
        tooltip: new vscode.MarkdownString().appendText(['ca', 'ce', 'instability', 'abstractness', 'distance'].map((k) => `${k}: ${this.store.core.lib<GlossaryModule>('shared/glossary.js').TIPS[k].join(' ')}`).join('\n\n')) });
      const cpl = d.fileCoupling?.[id] || (fileId ? d.fileCoupling?.[fileId] : undefined);
      if (cpl) design.push({ label: vscode.l10n.t('{0} file(s) depend on it · it depends on {1}', cpl.ca, cpl.ce), icon: 'type-hierarchy', tooltip: this.tip('ca') });
      for (const c of d.cycles || []) if (c.nodes.includes(id)) design.push({ label: vscode.l10n.t('In a dependency cycle of {0} {1}', c.nodes.length, c.level), icon: 'sync', warn: true, tooltip: this.tip('cycles'), command: { command: 'codeatlas.inspector.highlight', title: 'Show', arguments: [c.nodes] } });
      const NAMES: Record<string, string> = { lines: 'lines', params: 'parameters', members: 'members', symbols: 'functions and types', fanOut: 'functions called', fanIn: 'callers' };
      for (const x of d.hotspots || []) if (x.id === id) design.push({ label: `${x.value} ${NAMES[x.metric] || x.metric}`, description: vscode.l10n.t('limit {0}', x.limit), icon: 'flame', warn: true, tooltip: this.tip('hotspots') });
      for (const p of d.patterns || []) { const r = p.participants.find((x) => x.id === id); if (r) design.push({ label: `${p.pattern}: ${r.role}`, description: p.evidence, icon: 'symbol-structure', tooltip: this.tip('patterns', p.participants.map((x) => `${x.role}: ${x.id}`).join('\n')), command: { command: 'codeatlas.inspector.highlight', title: 'Show', arguments: [p.participants.map((x) => x.id)] } }); }
      sec('design', 'Design', 'symbol-structure', design);
    }

    /** Relations of the node grouped by relation: outgoing ("uses") or incoming ("used by"). */
    const relLines = (edges: IndexEdge[] | undefined, other: (e: IndexEdge) => string) => {
      const by = new Map<string, IndexEdge[]>();
      for (const e of edges || []) { const l = by.get(e.relation); if (l) l.push(e); else by.set(e.relation, [e]); }
      return [...by].flatMap(([r, list]) => list.slice(0, 50).map((e) => this.ref(other(e), `${r}${e.confidence && e.confidence !== 'local' ? ` · ${e.confidence}` : ''}${e.count > 1 ? ` ×${e.count}` : ''}`, 'arrow-small-right')));
    };
    sec('out', `Uses (${(m.out.get(id) || []).length})`, 'arrow-right', relLines(m.out.get(id), (e) => e.to));
    sec('in', `Used by (${(m.in.get(id) || []).length})`, 'arrow-left', relLines(m.in.get(id), (e) => e.from));
    if (n.kind === 'file' || CONTAINERS.has(n.kind) || unit) sec('members', `Contains (${kids.length})`, 'list-tree', kids.slice(0, 100).map((c) => this.ref(c)));

    // impact: dependents by depth, affected files, risk, the tests to run
    if (this.impact) {
      const im = this.impact;
      const depths = [...new Set(im.impacted.map((x) => x.depth))].sort((a, b) => a - b);
      sec('impact', `Impact: ${im.risk.level} risk (${im.risk.score}) · ${im.files.length} files`, 'flame', [
        { label: vscode.l10n.t('Tests to run ({0})', im.tests.length), icon: 'beaker', command: { command: 'codeatlas.impact.runTests', title: 'Run' }, children: im.tests.map((t) => ({ label: t.path, description: `depth ${t.depth}${t.tests.length ? ` · ${t.tests.length} cases` : ''}`, icon: 'beaker', file: t.path })) },
        { label: vscode.l10n.t('Affected files ({0})', im.files.filter((f) => !f.test).length), icon: 'files', children: im.files.filter((f) => !f.test).map((f) => ({ label: f.path, description: `depth ${f.depth} · ${f.symbols} symbols`, icon: 'file', file: f.path })) },
        ...depths.filter((dd) => dd > 0).map((dd) => { const at = im.impacted.filter((x) => x.depth === dd); return { label: vscode.l10n.t('Depth {0}: {1} dependent(s)', dd, at.length), icon: 'debug-step-into', children: at.slice(0, 80).map((x) => this.ref(x.id, x.relation || undefined)) }; }),
      ], true);
    } else sec('impact', 'Impact', 'flame', [{ label: 'Analyze impact…', description: 'what depends on it, and its tests', icon: 'search', command: { command: 'codeatlas.impact', title: 'Analyze Impact' } }]);
    return out;
  }

  /** The shown findings in a node's subtree (a file's, a folder's, a symbol's and its members'). */
  private findingsUnder(m: Model, id: string): Finding[] {
    const n = m.get(id); if (!n) return [];
    const unit = UNITS.has(n.kind);
    /** Is a node the current one or inside it? */
    const inside = (nodeId: string | undefined) => { let x = nodeId; while (x) { if (x === id) return true; x = m.get(x)?.parent || undefined; } return false; };
    return this.store.findings().filter((f) => (f.node ? inside(f.node) : false) || (n.kind === 'file' && f.file === n.path) || (unit && !!n.path && f.file.startsWith(n.path + '/')));
  }

  /** The sections, then their lines, then a line's own lines. */
  getChildren(n?: Node): Node[] { return !n ? this.sections() : n.kind === 'section' ? n.lines.map((line) => ({ kind: 'line', line })) : (n.line.children || []).map((line) => ({ kind: 'line', line })); }

  /** A section (open or folded) or a line (opens its node or place, or runs its command; a warning icon when over a limit). */
  getTreeItem(n: Node): vscode.TreeItem {
    if (n.kind === 'section') {
      const t = new vscode.TreeItem(n.label, n.open ? vscode.TreeItemCollapsibleState.Expanded : vscode.TreeItemCollapsibleState.Collapsed);
      t.id = `${this.current}#${n.id}${n.id === 'impact' && this.impact ? '+' : ''}`; t.iconPath = new vscode.ThemeIcon(n.icon); t.contextValue = `inspector.${n.id}${n.id === 'impact' && this.impact ? '.done' : ''}`;
      return t;
    }
    const l = n.line;
    const t = new vscode.TreeItem(l.label, l.children?.length ? vscode.TreeItemCollapsibleState.Collapsed : vscode.TreeItemCollapsibleState.None);
    t.description = l.description; t.tooltip = l.tooltip || l.label;
    if (l.icon) t.iconPath = new vscode.ThemeIcon(l.icon, l.warn ? new vscode.ThemeColor('list.warningForeground') : undefined);
    if (l.context) t.contextValue = l.context;
    if (l.command) t.command = l.command;
    else if (l.node) t.command = { command: 'codeatlas.inspector.reveal', title: 'Open', arguments: [l.node] };
    else if (l.file && !l.children) t.command = { command: 'codeatlas.inspector.open', title: 'Open', arguments: [l.file, l.at] };
    if (l.file && l.context?.startsWith('inspector.finding')) t.id = undefined;
    return t;
  }
}

/** Register the Inspector view, following the editor's cursor and the graph's selection, its commands (add docs, fix, write tests, highlight a pattern, select, open a file) and the impact commands; impact heat is also painted on the graph, and "Show in Graph" reveals the symbol there. */
export function registerInspector(ctx: vscode.ExtensionContext, store: AtlasStore, tests: TestsApi, graph: GraphApi): void {
  const ins = new Inspector(store);
  ins.tests = () => tests.report();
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
  /** Open the chat with a request for @codeatlas about a node, its file attached. */
  const ask = async (query: string, id: string) => {
    const p = ins.place(id);
    await vscode.commands.executeCommand('workbench.action.chat.open', { query: `@codeatlas ${query}`, attachFiles: p.file ? [store.uri(p.file)] : [] });
  };
  cmd('codeatlas.inspector.addDocs', (id?: string) => { const t = id || ins.current; if (t) return ask(`/docs ${t} — and everything missing under it`, t); });
  cmd('codeatlas.inspector.fix', (id?: string) => { const t = id || ins.current; if (t) return ask(`/fix the findings of ${t}`, t); });
  cmd('codeatlas.inspector.writeTests', (file?: string) => { if (file) return vscode.commands.executeCommand('workbench.action.chat.open', { query: `@codeatlas /tests ${file}: add tests for what is not covered`, attachFiles: [store.uri(file)] }); });
  cmd('codeatlas.inspector.highlight', async (ids: string[]) => { await vscode.commands.executeCommand('codeatlas.view.graph'); graph.post({ type: 'highlight', ids }); });
  // a node selected on the graph (a folder too) is shown here without moving the editor
  cmd('codeatlas.inspector.select', (id: string) => { if (id && ins.get()?.get(id)) { ins.show(id); view.description = ins.get()?.get(id)?.name; } });
  cmd('codeatlas.inspector.openFile', async () => { const p = ins.current ? ins.place(ins.current) : {}; if (p.file) await open(p.file, p.line); });
  cmd('codeatlas.graph.clearHeat', () => { ins.impact = null; ins.refresh(); graph.post({ type: 'command', name: 'clearHeat' }); });
  cmd('codeatlas.inspector.showInGraph', async (id?: string) => { follow(); const target = typeof id === 'string' ? id : ins.current; if (target) await graph.reveal(target); else await vscode.commands.executeCommand('codeatlas.view.graph'); });
}
