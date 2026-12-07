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

/** The index (src/shared/types.ts CodeAtlasIndex), narrowed. */
export interface CodeAtlasIndex {
  format: string;
  meta: { root?: string; split?: boolean; chunks?: { key: string }[]; partial?: boolean; [k: string]: unknown };
  nodes: IndexNode[];
  edges: IndexEdge[];
  findings?: Finding[];
  design?: Record<string, unknown>;
  health?: Record<string, unknown>;
  rules?: { id: string; kind: string; severity: string; message: string; matches: number }[];
}

/** One rule of the Rules view (src/shared/ipc.ts RuleEntryIpc). */
export interface RuleEntry {
  id: string; kind: string; category?: string; severity: string; effectiveSeverity: string; message: string; note?: string; languages: string[];
  origin: 'default' | 'project' | 'extra' | 'builtin'; file: string; yaml: string; overrides?: boolean; overridden?: boolean; disabled: boolean; editable: boolean; setting?: string;
  examples?: { bad?: string; good?: string };
}

/** The rule set of one project (src/shared/ipc.ts RulesListIpc). */
export interface RulesList { project: string; projects: { path: string; root: string }[]; rules: RuleEntry[]; configFile: string; errors: string[] }

/** Feedback on findings (src/shared/ipc.ts FeedbackIpc). */
export interface Feedback { rules: Record<string, { fixed: number; dismissed: number; falsePositive?: number }>; dismissed: string[]; falsePositives: { rule: string; fp: string; file: string; line: number; reason?: string }[] }

/** The engine's shared finding helpers (src/shared/aggregate.ts), loaded from the engine copy. */
export interface SharedAggregate {
  /** A rule's short title from its id and message. */
  ruleTitleOf(id: string, message: string): string;
  /** A finding's category ('rules' when it has none). */
  findingCategory(f: Finding): string;
}
