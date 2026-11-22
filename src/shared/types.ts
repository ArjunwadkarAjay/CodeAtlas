/*
 * Code Atlas — shared data types.
 *
 * codeatlas.index/v1     the normalized code graph built with ast-grep
 * codeatlas.proposal/v1  a plan document + graph changes written by an agent
 */

export type Confidence = 'typed' | 'unique' | 'ambiguous';
export type ChangeStatus = 'added' | 'removed' | 'modified';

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

export interface RouteInfo {
  method: string | null;
  path: string;
  line: number;
}

export interface AmbiguousLink {
  relation: string;
  detail: string;
  candidates: string[];
}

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
}

/** A rule finding (ast-grep scan), attached to the innermost enclosing node. */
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

export interface RuleSummary { id: string; kind: string; category?: string; severity: string; message: string; languages: string[]; source: string; matches: number }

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

export interface CodeAtlasIndex {
  format: 'codeatlas.index/v1';
  meta: IndexMeta;
  nodes: IndexNode[];
  edges: IndexEdge[];
  proposals?: { id: string; title: string; status?: string; base?: ProposalBase }[];
  findings?: Finding[];
  sites?: LinkSite[];
  rules?: RuleSummary[];
}

// ------------------------------------------------------------ proposals

export type ChangeOp = 'add_node' | 'modify_node' | 'remove_node' | 'move_node' | 'add_edge' | 'remove_edge';

export interface ProposalBase {
  index_rev?: string;
  branch?: string;
}

export interface PlanStep {
  id: string;
  title?: string;
  detail?: string;
  changes?: string[];
}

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

export interface CodeSnippet {
  language?: string;
  before?: string;
  after?: string;
  diff?: string;
}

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

export interface ProposedEdge {
  from: string;
  to: string;
  relation?: string;
  confidence?: Confidence;
  count?: number;
}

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

export type ReviewDecision = 'accepted' | 'rejected';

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

export interface OverlayWarning {
  proposal: string;
  change: string | null;
  message: string;
}

export interface ChangeAnchor {
  id: string;
  kind: ChangeStatus;
  proposal: string;
  change: string;
  edge?: boolean;
}
