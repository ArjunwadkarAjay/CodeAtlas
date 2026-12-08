/*
 * The engine's data shapes the extension reads (mirrors of src/shared/types.ts
 * and src/shared/ipc.ts, narrowed to the fields used here; the extension
 * compiles on its own, so it cannot import the engine's sources).
 */

/** A rule finding (src/shared/types.ts Finding). */
export interface Finding {
  rule: string;
  category?: string;
  severity: 'error' | 'warning' | 'info' | 'hint';
  message: string;
  note?: string;
  file: string;
  line: number;
  endLine: number;
  text?: string;
  fix?: string;
  node?: string;
  fp?: string;
  baselined?: boolean;
}

/** A node of the code graph (src/shared/types.ts IndexNode), narrowed. */
export interface IndexNode {
  id: string;
  kind: string;
  name: string;
  parent: string | null;
  /** repository-relative path (files and folders) */
  path?: string;
  line?: number;
  endLine?: number;
  signature?: string;
  qualifiedName?: string;
  language?: string;
  test?: boolean;
  [k: string]: unknown;
}

/** A relation (src/shared/types.ts IndexEdge), narrowed. */
export interface IndexEdge { from: string; to: string; relation: string; confidence: string; count: number }

/** The index (src/shared/types.ts CodeAtlasIndex), narrowed: graph, findings, design and health reports, rule summaries. */
export interface CodeAtlasIndex {
  format: string;
  meta: { root?: string; split?: boolean; chunks?: { key: string }[]; partial?: boolean; [k: string]: unknown };
  nodes: IndexNode[];
  edges: IndexEdge[];
  findings?: Finding[];
  design?: DesignReport;
  health?: HealthReport;
  rules?: { id: string; kind: string; severity: string; message: string; matches: number }[];
}

/** One rule of the Rules view (src/shared/ipc.ts RuleEntryIpc). */
export interface RuleEntry {
  id: string; kind: string; category?: string; severity: string; effectiveSeverity: string; message: string; note?: string; languages: string[];
  origin: 'default' | 'project' | 'extra' | 'builtin'; file: string; yaml: string; overrides?: boolean; overridden?: boolean; disabled: boolean; editable: boolean; setting?: string;
  examples?: { bad?: string; good?: string };
}

/** The rule set of one project, with the commit-message convention when the project has one (src/shared/ipc.ts RulesListIpc). */
export interface RulesList { project: string; projects: { path: string; root: string }[]; rules: RuleEntry[]; configFile: string; errors: string[]; commitMessage?: { pattern: string; example?: string; name?: string } }

/** Feedback on findings, with the code of each false positive (src/shared/ipc.ts FeedbackIpc). */
export interface Feedback { rules: Record<string, { fixed: number; dismissed: number; falsePositive?: number }>; dismissed: string[]; falsePositives: { rule: string; fp: string; file: string; line: number; code?: string; reason?: string }[] }

/** The engine's shared finding helpers (src/shared/aggregate.ts), loaded from the engine copy. */
export interface SharedAggregate {
  /** A rule's short title from its id and message. */
  ruleTitleOf(id: string, message: string): string;
  /** A finding's category ('rules' when it has none). */
  findingCategory(f: Finding): string;
}

/** One test case (src/shared/ipc.ts TestCaseIpc). */
export interface TestCase { name: string; line: number; suite?: boolean; doc?: string; assertions: number }
/** A layer or module of the test report (TestGroupIpc). */
export interface TestGroup { name: string; sourceFiles: number; tested: number; cases: number; coverage: number | null; untested: string[] }
/** The test suite of a repository (TestReportIpc). */
export interface TestReport {
  files: { file: string; language?: string; loc: number; cases: TestCase[]; covers: string[] }[];
  totals: { testFiles: number; cases: number; documented: number; noAssert: number; sourceFiles: number; testedFiles: number; testLoc: number; codeLoc: number; coverage: number | null; coverageFiles: number };
  layers: TestGroup[]; modules: TestGroup[]; testedBy: Record<string, string[]>;
}
/** A suggested test (TestCandidateIpc). */
export interface TestCandidate { id: string; source: string; title: string; scenario?: { given?: string; when?: string; then?: string }; target: { file: string; symbol?: string }; why: string; priority: 'high' | 'medium' | 'low' }
/** Events of a test run (src/shared/ipc.ts TestEvent). */
export type TestEvent =
  | { runId: number; type: 'start'; job: number; display: string; cwd: string }
  | { runId: number; type: 'output'; job: number; stream: 'stdout' | 'stderr'; chunk: string }
  | { runId: number; type: 'jobDone'; job: number; exitCode: number | null; durationMs?: number }
  | { runId: number; type: 'done'; results: { index: number; exitCode: number | null }[] };
/** A planned test job (PlannedJob): where it runs, the framework, its command line and its files. */
export interface PlannedJob { cwd: string; framework: string; display: string; files: string[]; error?: string }

/** The design analysis of an index, with the config's source, errors, layers, rules, limits and ignores (src/shared/design.ts DesignReport), narrowed. */
export interface DesignReport {
  score: number; grade: string; breakdown: { cycles: number; layers: number; hotspots: number; smells: number };
  config: {
    source?: string; layers: string[]; errors: string[]; description?: string; layerDefs?: { name: string; paths: string[]; description?: string }[];
    thresholds?: Record<string, number>; reasons?: Record<string, string>; projectThresholds?: string[]; targets?: Record<string, number>;
    allow?: { from: string; to: string[] }[]; forbid?: { from: string; to: string; reason?: string }[]; ignore?: string[];
  };
  cycles: { level: 'file' | 'folder'; nodes: string[] }[];
  violations: { fromLayer: string; toLayer: string; from: string; to: string; count: number; line?: number }[];
  forbidden: { from: string; to: string; reason: string; line?: number }[];
  layerSkips: { fromLayer: string; toLayer: string; from: string; to: string; count: number; line?: number }[];
  hotspots: { id: string; kind: string; metric: string; value: number; limit: number }[];
  patterns: { pattern: string; id: string; participants: { id: string; role: string }[]; evidence: string; confidence: string }[];
}
/** The code-health report with coverage, the riskiest functions and the function count (src/shared/types.ts HealthReport), narrowed. */
export interface HealthReport { score: number; grade: string; parts: { id: string; label: string; lost: number; max: number; value: string; note: string }[]; coverage?: unknown; top?: { crap?: unknown[] }; functions?: number }
/** A project's design config (DesignConfigIpc). */
export interface DesignConfig { project: string; file: string; text: string | null; defaults: string; errors: string[] }

/** A change of a proposal (src/shared/types.ts ProposalChange), narrowed. */
export interface ProposalChange {
  id: string; op: string; step?: string; seq?: number; rationale?: string;
  node?: { id?: string; kind?: string; name?: string; parent?: string | null; path?: string };
  target?: string; new_parent?: string; edge?: { from?: string; to?: string; relation?: string };
  code?: { language?: string; before?: string; after?: string; diff?: string };
  review?: 'accepted' | 'rejected';
}
/** A change proposal (src/shared/types.ts Proposal), narrowed. */
export interface Proposal {
  format: string; id: string; title: string; author?: string; created?: string; status?: string;
  plan: { summary?: string; steps?: { id: string; title?: string; detail?: string; changes?: string[] }[]; [k: string]: unknown };
  changes: ProposalChange[];
}
/** File edits of a proposal and what happened to each change (ProposalEditsIpc). */
export interface ProposalEdits {
  edits: { path: string; original: string | null; updated: string; changes: string[]; hash: string; writtenHash: string; added: number; removed: number }[];
  outcomes: { id: string; status: 'applied' | 'already' | 'conflict' | 'needs-ai' | 'no-code'; reason?: string; files: string[] }[];
}
/** The findings a proposal's code adds against the standards (StandardsIpc). */
export interface Standards { findings: (Finding & { changes?: string[] })[]; files: number; rules: number; errors: string[] }

/** The engine's graph model (src/shared/model.ts Model), narrowed. */
export interface Model {
  nodes: Map<string, IndexNode>;
  out: Map<string, IndexEdge[]>;
  in: Map<string, IndexEdge[]>;
  /** The node with an id. */
  get(id: string): IndexNode | undefined;
  /** The ids of a node's children (the top level for null). */
  childrenOf(id: string | null | undefined): string[];
}
/** What an impact analysis reached (src/shared/impact.ts ImpactResult), narrowed; its heat is painted on the graph. */
export interface ImpactResult {
  impacted: { id: string; depth: number; relation: string | null }[];
  files: { path: string; depth: number; symbols: number; test: boolean }[];
  tests: { path: string; tests: string[]; depth: number }[];
  risk: { score: number; level: 'low' | 'medium' | 'high' };
  /** node id → depth reached (painted on the graph) */
  heat: Map<string, number>;
}
