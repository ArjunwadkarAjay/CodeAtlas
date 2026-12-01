/*
 * Code Atlas — shared data types.
 *
 * codeatlas.index/v1     the normalized code graph built with ast-grep
 * codeatlas.proposal/v1  a plan document + graph changes written by an agent
 */

export type Confidence = 'typed' | 'unique' | 'ambiguous';
/** How a proposal changes a node or edge. */
export type ChangeStatus = 'added' | 'removed' | 'modified';

/** One tag of a parsed docstring (name and description). */
export interface DocTag {
  name: string;
  description: string;
  tag?: string;
}

/** Documentation extracted from a docstring / doc comment. */
export interface DocInfo {
  text: string;
  summary: string;
  description: string;
  params: DocTag[];
  returns: DocTag[];
  throws: DocTag[];
  tags: DocTag[];
  /** where it was found, e.g. "above:/**" or "body:\"\"\"" */
  source?: string;
}

/** An HTTP route a node handles. */
export interface RouteInfo {
  method: string | null;
  path: string;
  line: number;
}

/** A link that could not be resolved to one target, with its candidates. */
export interface AmbiguousLink {
  relation: string;
  detail: string;
  candidates: string[];
}

/**
 * Code metrics of a function (src/main/indexer/metrics.ts): McCabe cyclomatic complexity, SonarSource cognitive
 * complexity, nesting, an estimated Big-O, Halstead measures, the Maintainability Index (0–100), and — with a
 * coverage report — line coverage and CRAP.
 */
export interface CodeMetrics {
  /** cyclomatic complexity: 1 + decisions */
  cc: number;
  /** cognitive complexity */
  cog: number;
  /** deepest nesting of control structures */
  nest: number;
  /** deepest loop nesting */
  loops: number;
  /** estimated growth with input size (heuristic: loops, sorting in loops, recursion) */
  bigO: string;
  bigOWhy?: string;
  recursive?: boolean;
  /** lines of code (no blanks, no comments) */
  loc: number;
  /** Halstead volume, difficulty, effort and estimated delivered bugs */
  hv: number; hd: number; he: number; hb: number;
  /** Maintainability Index, 0–100 (Visual Studio scale: < 10 low, < 20 moderate) */
  mi: number;
  /** line coverage % from a coverage report */
  cov?: number;
  /** CRAP: cc² · (1 − cov)³ + cc (Savoia & Evans); > 30 is risky */
  crap?: number;
}
/** Totals of a file: code and comment lines, functions, complexity, duplicated lines, git history. */
export interface FileMetrics {
  loc: number; comments: number; functions: number;
  /** sum and maximum of the functions' cyclomatic complexity */
  cc: number; maxCc: number;
  /** lines in clones of code elsewhere */
  dupLines?: number;
  /** line coverage % of the file */
  cov?: number;
}

/** A function or file named in a health list, with the value it is listed for. */
export interface HealthRef { id: string; value: number; label?: string }
/** One part of the code-health score: points lost of its maximum, the measured value and what it means. */
export interface HealthPart { id: string; label: string; lost: number; max: number; value: string; note: string }
/** A piece of code copied elsewhere: the two places and their length. */
export interface CloneRef { a: { file: string; from: number; to: number }; b: { file: string; from: number; to: number }; lines: number }
/**
 * Code health of an index: a 0–100 score from complexity, coverage (CRAP), duplication, maintainability and
 * change risk (git hotspots), with the lists behind each part.
 */
export interface HealthReport {
  score: number;
  grade: 'A' | 'B' | 'C' | 'D' | 'E';
  parts: HealthPart[];
  functions: number;
  /** code lines in functions and in files */
  fnLoc: number; loc: number;
  complexity: { avgCc: number; p90Cc: number; overCc: number; avgCog: number; overCog: number };
  maintainability: { avg: number; low: number; moderate: number; good: number };
  /** functions per estimated Big-O */
  bigO: Record<string, number>;
  coverage?: { file: string; format: string; ageDays: number; stale: boolean; files: number; lineCov: number; measured: number; crapOver: number };
  duplication: { dupLines: number; share: number; clones: CloneRef[] };
  history?: { months: number; commits: number; authors: number; truckFactor: number; truckAuthors: string[];
    hotspots: { file: string; commits: number; cc: number; churn: number; score: number }[];
    coupling: { a: string; b: string; shared: number; degree: number; dependent: boolean }[];
    soloFiles: number };
  /** Chidamber & Kemerer metrics of the largest classes */
  classes: { id: string; wmc: number; dit: number; noc: number; cbo: number; rfc: number; methods: number }[];
  top: { cognitive: HealthRef[]; cyclomatic: HealthRef[]; crap: HealthRef[]; bigO: HealthRef[]; mi: HealthRef[] };
}

/** A node of the graph: a folder, file or symbol with location, docs, relations metadata and review state. `metrics` / `fileMetrics` hold code-health measures. */
export interface IndexNode {
  id: string;
  kind: string;
  name: string;
  parent: string | null;
  path?: string;
  line?: number;
  endLine?: number;
  signature?: string;
  qualifiedName?: string;
  doc?: DocInfo;
  test?: boolean;
  language?: string;
  receiver?: string;
  externalBases?: { name: string; relation: string }[];
  unresolvedImports?: string[];
  routes?: RouteInfo[];
  ambiguousLinks?: AmbiguousLink[];
  packageName?: string;
  manifest?: string;
  git?: boolean;
  rev?: string;
  branch?: string;
  dirty?: boolean;
  // proposal overlay
  status?: ChangeStatus;
  proposed?: boolean;
  changes?: string[];
  before?: Partial<IndexNode> & { parent?: string | null };
  moved?: boolean;
  /** function metrics (symbols) */
  metrics?: CodeMetrics;
  /** file metrics (files) */
  fileMetrics?: FileMetrics;
}

/** A rule finding (ast-grep scan), attached to the innermost enclosing node. `fp` is its fingerprint; `baselined` marks findings in the baseline. */
export interface Finding {
  rule: string;
  /** e.g. 'docs' for missing-documentation findings */
  category?: string;
  severity: 'error' | 'warning' | 'info' | 'hint';
  message: string;
  note?: string;
  file: string;
  line: number;
  endLine: number;
  text?: string;
  /** suggested replacement text (rule `fix`) */
  fix?: string;
  node?: string;
  /** fingerprint: rule, file, symbol and the normalized line text (stays when lines move) */
  fp?: string;
  /** in codeatlas/baseline.json: it predates a rule adopted for new code only (hidden by default) */
  baselined?: boolean;
}

/** A place in code that takes part in cross-project linking (from link rules). */
export interface LinkSite {
  role: 'route' | 'client' | 'producer' | 'consumer';
  file: string;
  line: number;
  rule?: string;
  method?: string;
  path?: string;
  topic?: string;
  handler?: string;
}

/** Summary of a rule in the index. */
export interface RuleSummary { id: string; kind: string; category?: string; severity: string; message: string; languages: string[]; source: string; matches: number }

/** A relation between two nodes with confidence, count and evidence. */
export interface IndexEdge {
  from: string;
  to: string;
  relation: string;
  confidence: Confidence;
  count: number;
  resolution?: string;
  line?: number;
  candidates?: number;
  detail?: string;
  crossProject?: boolean;
  // proposal overlay
  status?: ChangeStatus;
  proposed?: boolean;
  changes?: string[];
  rationale?: string;
}

/** One project inside a workspace graph. */
export interface WorkspaceProject {
  path: string;
  root?: string;
  rev?: string;
  branch?: string;
  dirty?: boolean;
  label?: string;
  counts?: IndexCounts;
  git?: boolean;
  manifest?: string | null;
  engine?: string;
  error?: string;
}

/** Counts stored with an index (nodes, edges, docs coverage). */
export interface IndexCounts {
  nodes: number;
  symbols: number;
  files: number;
  edges: number;
  calls: number;
  referencesResolved: number;
  referencesTotal: number;
  importsResolved?: number;
  importsTotal?: number;
  documented: number;
  documentable: number;
  /** folders with docs (README / package doc) and total folders */
  foldersDocumented?: number;
  folders?: number;
}

/** Statistics of cross-project linking. */
export interface LinkStats {
  units: number;
  http: number;
  httpAmbiguous: number;
  messages: number;
  messagesAmbiguous: number;
  packages: number;
  imports: number;
  routes: number;
  clientCalls: number;
}

/** Metadata of an index: root, revision, counts, engine and workspace info. Also phase timings and whether it is an early skeleton. Also the early-view stage and whether findings are stored apart. Also per-folder storage (outline, chunks) and the listing key. */
export interface IndexMeta {
  generatedAt?: string;
  generator?: string;
  root?: string;
  /** per-project roots for workspaces whose repos do not share a folder */
  roots?: Record<string, string>;
  openedAs?: string;
  name?: string;
  projectLabel?: string;
  rev?: string;
  branch?: string;
  dirty?: boolean;
  /** how the index was built (ast-grep engine stats) */
  engine?: { name: string; parsed: number; reused: number; skipped: number; languages: string[]; ruleErrors: number };
  /** milliseconds per indexing phase (tree, parse, resolve, build, scan, design, links, save) and in total */
  timings?: Record<string, number>;
  /** an early view while indexing: folders and files only, or the graph before its findings */
  partial?: boolean;
  /** which early view: 'files' (folders and files) or 'graph' (symbols and links; findings and design follow) */
  stage?: 'files' | 'graph';
  /** stored without its findings and design report (loaded after the graph is drawn) */
  split?: boolean;
  /** stored per folder: this is the outline (folders, files, rolled-up file relations); `chunks` lists the symbol chunks */
  outline?: boolean;
  chunks?: { key: string; symbols: number; edges: number }[];
  /** the listing options the graph was built with (a rules-only re-run may reuse the graph only when they are the same) */
  listingKey?: string;
  counts?: IndexCounts;
  graph?: {
    nodes: number;
    edges: number;
    resolvedEdges: number;
    referencesSeen: number;
    referencesLinked: number;
    byConfidence?: unknown;
  };
  workspace?: { mode: 'single' | 'multi'; name?: string; reason?: string; projects?: WorkspaceProject[] };
  links?: LinkStats;
  /** ast-grep scan problems (invalid rule files etc.) */
  ruleErrors?: string[];
}

/** The index: nodes, edges, findings, link sites and rules. `health` is the code-health report. */
export interface CodeAtlasIndex {
  format: 'codeatlas.index/v1';
  meta: IndexMeta;
  nodes: IndexNode[];
  edges: IndexEdge[];
  proposals?: { id: string; title: string; status?: string; base?: ProposalBase }[];
  /** design analysis: coupling, cycles, layers, hotspots, patterns (src/shared/design.ts) */
  design?: import('./design.js').DesignReport;
  /** code health: complexity, coverage and CRAP, duplication, maintainability, git hotspots (src/main/health.ts) */
  health?: HealthReport;
  findings?: Finding[];
  sites?: LinkSite[];
  rules?: RuleSummary[];
}

// ------------------------------------------------------------ proposals

export type ChangeOp = 'add_node' | 'modify_node' | 'remove_node' | 'move_node' | 'add_edge' | 'remove_edge';

/** What a proposal is based on (index revision). */
export interface ProposalBase {
  index_rev?: string;
  branch?: string;
}

/** One step of a proposal's plan. */
export interface PlanStep {
  id: string;
  title?: string;
  detail?: string;
  changes?: string[];
}

/** The plan of a proposal: summary and steps. */
export interface ProposalPlan {
  summary?: string;
  motivation?: string;
  approach?: string;
  steps?: PlanStep[];
  risks?: string[];
  testing?: string[];
  rollout?: string;
  open_questions?: string[];
  out_of_scope?: string[];
  alternatives?: string[];
}

/** A before/after code snippet of a change. */
export interface CodeSnippet {
  language?: string;
  before?: string;
  after?: string;
  diff?: string;
}

/** A node a proposal adds or modifies. */
export interface ProposedNode {
  id: string;
  kind?: string;
  name?: string;
  parent?: string;
  path?: string;
  line?: number;
  endLine?: number;
  signature?: string;
  doc?: string | DocInfo;
  test?: boolean;
}

/** An edge a proposal adds or removes. */
export interface ProposedEdge {
  from: string;
  to: string;
  relation?: string;
  confidence?: Confidence;
  count?: number;
}

/** One reviewable change of a proposal (add, remove or modify a node or edge) with its order. */
export interface ProposalChange {
  id: string;
  op: ChangeOp;
  step?: string;
  /** review order (1 = first); optional, see orderedChanges() */
  seq?: number;
  rationale?: string;
  node?: ProposedNode;
  target?: string;
  patch?: Partial<IndexNode> & { doc?: string | DocInfo };
  new_parent?: string;
  edge?: ProposedEdge;
  code?: CodeSnippet;
  review?: ReviewDecision;
}

/** A reviewer's decision on a change. */
export type ReviewDecision = 'accepted' | 'rejected';

/** A change proposal: plan, changes and metadata. */
export interface Proposal {
  format: 'codeatlas.proposal/v1';
  id: string;
  title: string;
  author?: string;
  created?: string;
  base?: ProposalBase;
  status?: 'draft' | 'ready' | 'approved' | 'rejected' | 'applied';
  plan: ProposalPlan;
  changes: ProposalChange[];
}

/** A problem found while overlaying a proposal on the graph. */
export interface OverlayWarning {
  proposal: string;
  change: string | null;
  message: string;
}

/** Where in the graph a change attaches. */
export interface ChangeAnchor {
  id: string;
  kind: ChangeStatus;
  proposal: string;
  change: string;
  edge?: boolean;
}
