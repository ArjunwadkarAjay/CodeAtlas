/*
 * Tests, natively: the repository's test files and cases (from the engine's
 * test report) in VS Code's Testing view, run through the engine's test
 * runner (commands from detection or settings, never from AI content) with
 * live output, cancel, pass / fail per file, and a coverage profile that runs
 * the tests and then loads the coverage report the repository has. A "Tests"
 * tree shows the overview, suggested tests (skip), and the spread over layers
 * and modules with their untested files.
 */
import * as vscode from 'vscode';
import type { AtlasStore } from '../store';
import type { PlannedJob, TestCandidate, TestEvent, TestGroup, TestReport } from '../types';

/** The engine's coverage reader (src/main/coverage.ts), loaded from the engine copy. */
interface CoverageModule { readCoverage(root: string, files: string[], explicit?: string): { file: string; format: string; hits: Map<string, Map<number, number>> } | null }

/** Fill the native test tree from the test report: a file item per test file, a child per case (with its doc). */
function fillTests(ctl: vscode.TestController, store: AtlasStore, report: TestReport): void {
  const items: vscode.TestItem[] = [];
  for (const f of report.files) {
    const file = ctl.createTestItem(f.file, f.file, store.uri(f.file));
    file.description = f.covers.length ? `tests ${f.covers.slice(0, 3).join(', ')}${f.covers.length > 3 ? ` +${f.covers.length - 3}` : ''}` : undefined;
    for (const c of f.cases) {
      const t = ctl.createTestItem(`${f.file}#${c.line}#${c.name}`, c.name, store.uri(f.file));
      t.range = new vscode.Range(Math.max(0, c.line - 1), 0, Math.max(0, c.line - 1), 0);
      t.description = c.doc ? c.doc.split('\n')[0] : c.assertions ? undefined : 'no assertions';
      file.children.add(t);
    }
    items.push(file);
  }
  ctl.items.replace(items);
}

/** The test file of an item (its own id, or its parent's). */
const fileOf = (t: vscode.TestItem) => (t.parent ? t.parent.id : t.id);

/** What other views use of the tests: run test files and read the tests report. */
export interface TestsApi {
  /** Run test files (e.g. the tests an impact reaches) in the Test Explorer. */
  runFiles(files: string[]): Promise<void>;
  /** The tests report of the shown index (files, cases, coverage), or null before it is built. */
  report(): TestReport | null;
}

/** Register the test controller, its run and coverage profiles, the Tests tree and its commands (discover, ask the assistant for scenarios, skip); returns the API other views use to run test files and read the tests report. Test runs follow an open workspace. */
export function registerTests(ctx: vscode.ExtensionContext, store: AtlasStore): TestsApi {
  const ctl = vscode.tests.createTestController('codeatlas', 'Code Atlas');
  let report: TestReport | null = null;
  /** Reload the test report after the index changed. */
  const load = async () => {
    if (!store.root || !store.index) return;
    try { report = await store.core.call<TestReport>('testsReport', store.root); fillTests(ctl, store, report); tree.refresh(); }
    catch { /* no tests yet: the tree says so */ }
  };
  ctl.refreshHandler = async () => { await load(); };

  /** Run the requested tests through the engine; with coverage, load the coverage report afterwards. Files are grouped by their repository in a workspace. */
  const run = async (req: vscode.TestRunRequest, token: vscode.CancellationToken, coverage: boolean) => {
    if (!store.root) return;
    const tr = ctl.createTestRun(req);
    const wanted = req.include?.length ? req.include : [...iterate(ctl.items)];
    const excluded = new Set((req.exclude || []).map((t) => t.id));
    // the engine runs whole files, or named tests inside a file
    const byFile = new Map<string, Set<string>>();
    for (const t of wanted) {
      if (excluded.has(t.id)) continue;
      const f = fileOf(t);
      if (!byFile.has(f)) byFile.set(f, new Set());
      if (t.parent) byFile.get(f)!.add(t.label);
    }
    const files = [...byFile].map(([path, names]) => (names.size ? { path, tests: [...names] } : { path }));
    for (const f of files) { const it = ctl.items.get(f.path); if (it) tr.started(it); }
    let runId = -1;
    const jobs: PlannedJob[] = [];
    /** The requested test files a job ran: its files are relative to its folder (cwd), which is relative to the repository. */
    const itemsOf = (job: number) => {
      const j = jobs[job]; if (!j) return [];
      const full = j.files.map((f) => (j.cwd && j.cwd !== '.' ? `${j.cwd}/${f}` : f));
      return files.filter((x) => full.some((f) => x.path === f || x.path.endsWith(`/${f}`))).map((x) => ctl.items.get(x.path)).filter((t): t is vscode.TestItem => !!t);
    };
    /** Report one engine event of this run. */
    const onEvent = (e: TestEvent) => {
      if (e.type === 'start') tr.appendOutput(`\r\n> ${e.display} (in ${e.cwd})\r\n`);
      else if (e.type === 'output') tr.appendOutput(e.chunk.replace(/\r?\n/g, '\r\n'));
      else if (e.type === 'jobDone') {
        for (const it of itemsOf(e.job)) {
          if (e.exitCode === 0) tr.passed(it, e.durationMs);
          else tr.failed(it, new vscode.TestMessage(e.exitCode == null ? 'Cancelled or did not start.' : `The test command exited with ${e.exitCode}; see the output.`), e.durationMs);
        }
      }
    };
    // events can arrive before runTests returns the run id: keep them until then
    const early: TestEvent[] = [];
    /** Ends the wait for the run (set by the promise below). */
    let resolveDone: () => void = () => undefined;
    const finished = new Promise<void>((resolve) => { resolveDone = resolve; });
    const sub = store.core.on(store.core.EV.testEvent, (e: TestEvent) => {
      if (runId < 0) { early.push(e); return; }
      if (e.runId !== runId) return;
      onEvent(e);
      if (e.type === 'done') resolveDone();
    });
    token.onCancellationRequested(() => { if (runId >= 0) void store.core.call('cancelTests', runId); });
    try {
      const res = await store.core.call<{ runId: number; jobs: PlannedJob[] }>('runTests', store.key(), files);
      jobs.push(...res.jobs); runId = res.runId;
      for (const e of early.filter((x) => x.runId === runId)) { onEvent(e); if (e.type === 'done') resolveDone(); }
      for (const j of res.jobs) if (j.error) tr.appendOutput(`\r\n${j.display}: ${j.error}\r\n`);
      if (!res.jobs.length) { tr.appendOutput('No test command was found for these files (set codeatlas.testCommand).\r\n'); for (const f of files) { const it = ctl.items.get(f.path); if (it) tr.skipped(it); } }
      else await finished;
      if (coverage) {
        const cov = store.core.lib<CoverageModule>('main/coverage.js').readCoverage(store.root, store.index ? store.index.nodes.filter((n) => n.kind === 'file' && n.path).map((n) => n.path!) : [], vscode.workspace.getConfiguration('codeatlas').get<string>('coverageFile') || undefined);
        if (!cov) tr.appendOutput('\r\nNo coverage report found (lcov, Istanbul, Cobertura, coverage.py, JaCoCo, Go). Run your tests with coverage or set codeatlas.coverageFile.\r\n');
        else {
          tr.appendOutput(`\r\nCoverage from ${cov.file} (${cov.format}).\r\n`);
          for (const [file, lines] of cov.hits) tr.addCoverage(vscode.FileCoverage.fromDetails(store.uri(file), [...lines].map(([line, count]) => new vscode.StatementCoverage(count, new vscode.Position(Math.max(0, line - 1), 0)))));
        }
      }
    } catch (e) { tr.appendOutput(`\r\n${e instanceof Error ? e.message : String(e)}\r\n`); }
    finally { sub.dispose(); tr.end(); }
  };
  const runProfile = ctl.createRunProfile('Run', vscode.TestRunProfileKind.Run, (r, t) => run(r, t, false), true);
  ctl.createRunProfile('Run, then Load Coverage Report', vscode.TestRunProfileKind.Coverage, (r, t) => run(r, t, true), true);

  const tree = new TestsTree(store, () => report);
  const view = vscode.window.createTreeView('codeatlas.tests', { treeDataProvider: tree, showCollapseAll: true });
  ctx.subscriptions.push(ctl, view, store.onDidChange(() => { if (store.status === 'ready') void load(); }));
  /** Register one command. */
  const cmd = (id: string, fn: (...a: any[]) => unknown) => ctx.subscriptions.push(vscode.commands.registerCommand(id, fn)); // eslint-disable-line @typescript-eslint/no-explicit-any
  cmd('codeatlas.view.tests', () => vscode.commands.executeCommand('codeatlas.tests.focus'));
  cmd('codeatlas.tests.discover', async () => { await vscode.commands.executeCommand('codeatlas.tests.focus'); await tree.discover(); });
  cmd('codeatlas.tests.discoverAsk', async () => {
    // the assistant reads the code (read only) and suggests scenarios, listed under Suggested; nothing is written
    if (!store.root) return;
    const focus = await vscode.window.showInputBox({ title: vscode.l10n.t('Ask the assistant for test scenarios'), prompt: vscode.l10n.t('Optional: what should the scenarios focus on?'), placeHolder: vscode.l10n.t('e.g. checkout totals and discounts') });
    if (focus === undefined) return;
    await vscode.commands.executeCommand('codeatlas.tests.focus');
    try {
      tree.suggested = await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: vscode.l10n.t('Code Atlas: the assistant is suggesting test scenarios (read only)…') }, () => store.core.call('testsDiscoverAsk', store.root, focus));
      tree.refresh();
    } catch (e) { void vscode.window.showErrorMessage(`Code Atlas: ${e instanceof Error ? e.message : String(e)}`); }
  });
  cmd('codeatlas.tests.skip', async (n: { c?: TestCandidate }) => {
    if (!store.root || !n?.c) return;
    await store.core.call('testsSkip', store.root, [n.c.id], false); await tree.discover();
  });
  cmd('codeatlas.tests.resetSkipped', async () => { if (!store.root) return; await store.core.call('testsSkip', store.root, [], true); await tree.discover(); });
  cmd('codeatlas.tests.open', (file: string, line?: number) => vscode.window.showTextDocument(store.uri(file), line ? { selection: new vscode.Range(line - 1, 0, line - 1, 0) } : {}));
  void load();
  return {
    report: () => report,
    runFiles: async (files) => {
      if (!report) await load();
      const items = files.map((f) => ctl.items.get(f)).filter((t): t is vscode.TestItem => !!t);
      if (!items.length) { void vscode.window.showInformationMessage('Code Atlas: no test files to run.'); return; }
      const cts = new vscode.CancellationTokenSource();
      try { await run(new vscode.TestRunRequest(items, undefined, runProfile), cts.token, false); } finally { cts.dispose(); }
    },
  };
}

/** Every test item, depth first. */
function* iterate(c: vscode.TestItemCollection): Generator<vscode.TestItem> { for (const [, t] of c) { yield t; } }

/** A node of the Tests tree. */
type Node = { kind: 'section'; id: 'overview' | 'suggested' | 'layers' | 'modules' } | { kind: 'line'; label: string; detail?: string; icon?: string }
  | { kind: 'group'; g: TestGroup } | { kind: 'file'; file: string } | { kind: 'candidate'; c: TestCandidate };

/** The Tests tree: overview, suggested tests (found, or suggested by the assistant; skip), layers and modules. */
class TestsTree implements vscode.TreeDataProvider<Node> {
  private readonly changed = new vscode.EventEmitter<Node | undefined>();
  readonly onDidChangeTreeData = this.changed.event;
  suggested: { candidates: TestCandidate[]; skipped: number } | null = null;

  /** Read the report through a getter (it is reloaded with the index). */
  constructor(private readonly store: AtlasStore, private readonly report: () => TestReport | null) {}

  /** Redraw the tree. */
  refresh(): void { this.changed.fire(undefined); }

  /** Find suggested tests (requirements, docs, complexity, history, entry points); nothing is written. */
  async discover(): Promise<void> {
    if (!this.store.root) return;
    this.suggested = await vscode.window.withProgress({ location: { viewId: 'codeatlas.tests' } }, () => this.store.core.call('testsDiscover', this.store.root));
    this.refresh();
  }

  /** Sections at the top; totals, candidates, groups and their untested files below. */
  getChildren(n?: Node): Node[] {
    const r = this.report();
    if (!n) return r ? [{ kind: 'section', id: 'overview' }, { kind: 'section', id: 'suggested' }, { kind: 'section', id: 'layers' }, { kind: 'section', id: 'modules' }] : [];
    if (n.kind === 'section' && r) {
      if (n.id === 'overview') {
        const t = r.totals;
        return [
          { kind: 'line', label: `${t.cases} test cases in ${t.testFiles} files`, detail: `${t.documented} documented · ${t.noAssert} without assertions`, icon: 'beaker' },
          { kind: 'line', label: `${t.testedFiles} of ${t.sourceFiles} source files tested`, detail: t.sourceFiles ? `${Math.round((100 * t.testedFiles) / t.sourceFiles)} %` : undefined, icon: 'checklist' },
          { kind: 'line', label: t.coverage == null ? 'No coverage report' : `${t.coverage} % line coverage`, detail: t.coverage == null ? 'run tests with coverage' : `${t.coverageFiles} files measured`, icon: 'shield' },
          { kind: 'line', label: `${t.testLoc} lines of tests for ${t.codeLoc} lines of code`, icon: 'symbol-ruler' },
        ];
      }
      if (n.id === 'suggested') return this.suggested ? this.suggested.candidates.map((c) => ({ kind: 'candidate', c })) : [{ kind: 'line', label: 'Discover suggested tests…', icon: 'search' }];
      return (n.id === 'layers' ? r.layers : r.modules).map((g) => ({ kind: 'group', g }));
    }
    if (n.kind === 'group') return n.g.untested.map((file) => ({ kind: 'file', file }));
    return [];
  }

  /** How each node looks (counts, coverage, priority) and what clicking it does. Labels are translated with vscode.l10n. */
  getTreeItem(n: Node): vscode.TreeItem {
    const C = vscode.TreeItemCollapsibleState;
    if (n.kind === 'section') {
      const labels = { overview: 'Overview', suggested: 'Suggested', layers: 'By layer', modules: 'By module' };
      const t = new vscode.TreeItem(vscode.l10n.t(labels[n.id]), n.id === 'overview' ? C.Expanded : C.Collapsed);
      t.id = `s:${n.id}`;
      if (n.id === 'suggested') { t.contextValue = 'testsSuggested'; t.description = this.suggested ? `${this.suggested.candidates.length}${this.suggested.skipped ? ` · ${this.suggested.skipped} skipped` : ''}` : undefined; }
      return t;
    }
    if (n.kind === 'line') {
      const t = new vscode.TreeItem(n.label, C.None);
      t.description = n.detail; t.iconPath = n.icon ? new vscode.ThemeIcon(n.icon) : undefined;
      if (n.icon === 'search') t.command = { command: 'codeatlas.tests.discover', title: 'Discover' };
      return t;
    }
    if (n.kind === 'group') {
      const g = n.g;
      const t = new vscode.TreeItem(g.name, g.untested.length ? C.Collapsed : C.None);
      t.id = `g:${g.name}`;
      t.description = `${g.tested}/${g.sourceFiles} tested · ${g.cases} cases${g.coverage == null ? '' : ` · ${g.coverage} %`}`;
      t.iconPath = new vscode.ThemeIcon(g.tested === g.sourceFiles ? 'pass' : g.tested ? 'circle-large-outline' : 'circle-slash');
      return t;
    }
    if (n.kind === 'file') {
      const t = new vscode.TreeItem(n.file.split('/').pop() || n.file, C.None);
      t.description = n.file; t.resourceUri = this.store.uri(n.file); t.tooltip = `${n.file} — no test covers it`;
      t.command = { command: 'codeatlas.tests.open', title: 'Open', arguments: [n.file] };
      return t;
    }
    const c = n.c;
    const t = new vscode.TreeItem(c.title, C.None);
    t.id = `c:${c.id}`;
    t.description = `${c.target.symbol ? `${c.target.symbol} · ` : ''}${c.target.file} · ${c.source}`;
    t.iconPath = new vscode.ThemeIcon(c.priority === 'high' ? 'circle-filled' : 'circle-outline');
    const md = new vscode.MarkdownString().appendText(c.why);
    if (c.scenario) md.appendMarkdown('\n\n').appendText(`Given ${c.scenario.given || '…'}; when ${c.scenario.when || '…'}; then ${c.scenario.then || '…'}`);
    t.tooltip = md;
    t.contextValue = 'testCandidate';
    t.command = { command: 'codeatlas.tests.open', title: 'Open', arguments: [c.target.file] };
    return t;
  }
}
