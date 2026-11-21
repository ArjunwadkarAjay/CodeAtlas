/*
 * The typed contract between the renderer and the Electron main process.
 * The preload script exposes exactly this object as `window.atlas`.
 */
import type { CodeAtlasIndex } from './types.js';

export type WorkspaceModeSetting = 'auto' | 'single' | 'multi';

export interface AppSettings {
  /** extra language-pack / rule directory (in addition to bundled and <repo>/codeatlas/rules) */
  rulesDir: string;
  /** missing-docs rules: every symbol, public API only, or off */
  docsRules: 'on' | 'public' | 'off';
  /** override, e.g. "npm test -- {files}"; empty = auto-detect */
  testCommand: string;
  /** called as: <editor> -g file:line */
  editorCommand: string;
  impactDepth: number;
  theme: 'light' | 'dark';
  /** auto | single | multi (index sub-projects separately and link them) */
  workspaceMode: WorkspaceModeSetting;
  /** keep the opened repository's index + wiki in sync while files change */
  autoSync: boolean;
  /** write the codeatlas/ wiki + AGENTS.md pointer when indexing from the app */
  writeWiki: boolean;
  /** shell for the integrated terminal; empty = $SHELL / PowerShell */
  terminalShell: string;
  recentRepos: string[];
}

export interface WorkspaceSummary { name: string; active: boolean; repos: string[]; created: string; updated?: string; indexed: boolean }

export interface AppState {
  version: string;
  platform: string;
  settings: AppSettings;
  startRepo: string | null;
  sampleRepo: string | null;
  /** indexing engine description (ast-grep version, languages) */
  engine: string;
  workspaces: WorkspaceSummary[];
}

export interface IndexRequest { incremental?: boolean; sync?: boolean }
export interface SourceSlice { text: string | null; from?: number; to?: number; total?: number; tooLarge?: boolean }
export interface TestFileRef { path: string; tests?: string[] }
export interface PlannedJob { cwd: string; framework: string; display: string; files: string[]; error?: string }

export interface PatternQueryIpc { pattern?: string; rule?: string; lang?: string; rewrite?: string; paths?: string[]; limit?: number }
export interface PatternMatchIpc { file: string; line: number; endLine: number; column: number; text: string; vars: Record<string, string>; replacement?: string }
export interface PatternResultIpc { matches: PatternMatchIpc[]; files: number; scanned: number; truncated: boolean; errors: string[]; rewrites?: { file: string; diff: string; edits: number }[]; applied?: boolean }

export interface DirEntry { name: string; path: string; dir: boolean; size?: number; indexed?: boolean }
export interface TerminalInfo { id: number; backend: 'pty' | 'script' | 'pipe'; shell: string; cwd: string }
export interface TerminalData { id: number; data: string }
export interface TerminalExit { id: number; code: number | null }

export type TestEvent =
  | { runId: number; type: 'start'; job: number; display: string; cwd: string }
  | { runId: number; type: 'output'; job: number; stream: 'stdout' | 'stderr'; chunk: string }
  | { runId: number; type: 'jobDone'; job: number; exitCode: number | null; durationMs?: number }
  | { runId: number; type: 'done'; results: { index: number; exitCode: number | null }[] };

export interface MenuEvent { action: string; arg?: string }
export interface ProgressEvent { repo: string; message: string }
export interface IndexUpdatedEvent { repo: string; index: CodeAtlasIndex; reason: string }

export interface AtlasApi {
  getState(): Promise<AppState>;
  setSettings(patch: Partial<AppSettings>): Promise<AppSettings>;
  chooseRepo(): Promise<string | null>;
  chooseFolders(): Promise<string[]>;
  indexRepo(repo: string, opts?: IndexRequest): Promise<CodeAtlasIndex>;
  loadCachedIndex(repo: string): Promise<CodeAtlasIndex | null>;
  openIndexFile(): Promise<{ path: string; index: CodeAtlasIndex } | null>;
  openProposalFiles(): Promise<{ path: string; data?: unknown; error?: string }[]>;
  saveJSON(defaultName: string, data: unknown): Promise<string | null>;
  /** `root` is index.meta.root, or "workspace:<name>" for registry workspaces */
  readSource(root: string, rel: string, range?: { from: number; to: number }): Promise<SourceSlice>;
  planTests(root: string, files: TestFileRef[]): Promise<PlannedJob[]>;
  runTests(root: string, files: TestFileRef[]): Promise<{ runId: number; jobs: PlannedJob[] }>;
  cancelTests(runId: number): Promise<boolean>;
  openInEditor(root: string, rel: string, line: number): Promise<string>;
  listWorkspaces(): Promise<WorkspaceSummary[]>;
  openWorkspace(name: string, opts?: { sync?: boolean }): Promise<CodeAtlasIndex>;
  linkWorkspace(dirs: string[], name?: string): Promise<{ name: string; repos: string[] }>;
  /** List a directory of the opened codebase (`rel` '' = root). */
  listDir(root: string, rel: string): Promise<DirEntry[]>;
  /** Start a shell in the repository (or `rel` inside it); null root = home folder. */
  termCreate(root: string | null, opts: { cols: number; rows: number; rel?: string }): Promise<TerminalInfo>;
  termWrite(id: number, data: string): Promise<void>;
  termResize(id: number, cols: number, rows: number): Promise<void>;
  termKill(id: number): Promise<void>;
  /** ast-grep search / rewrite over the opened codebase (apply writes files). */
  patternSearch(root: string, query: PatternQueryIpc, opts?: { apply?: boolean }): Promise<PatternResultIpc>;
  patternTest(lang: string, snippet: string, query: PatternQueryIpc): Promise<{ matches: PatternMatchIpc[]; output?: string }>;
  syntaxTree(lang: string, snippet: string): Promise<string>;
  languages(): Promise<string[]>;
  onTermData(cb: (e: TerminalData) => void): () => void;
  onTermExit(cb: (e: TerminalExit) => void): () => void;
  onProgress(cb: (e: ProgressEvent) => void): () => void;
  onTestEvent(cb: (e: TestEvent) => void): () => void;
  onMenu(cb: (e: MenuEvent) => void): () => void;
  onIndexUpdated(cb: (e: IndexUpdatedEvent) => void): () => void;
}

/** IPC channel names (invoke), in the same order as AtlasApi. */
export const CHANNELS = {
  getState: 'app:getState',
  setSettings: 'settings:set',
  chooseRepo: 'repo:choose',
  chooseFolders: 'repo:chooseFolders',
  indexRepo: 'repo:index',
  loadCachedIndex: 'repo:cached',
  openIndexFile: 'index:open',
  openProposalFiles: 'proposal:open',
  saveJSON: 'file:saveJSON',
  readSource: 'source:read',
  planTests: 'tests:plan',
  runTests: 'tests:run',
  cancelTests: 'tests:cancel',
  openInEditor: 'editor:open',
  listWorkspaces: 'workspace:list',
  openWorkspace: 'workspace:open',
  linkWorkspace: 'workspace:link',
  listDir: 'fs:list',
  termCreate: 'term:create',
  termWrite: 'term:write',
  termResize: 'term:resize',
  termKill: 'term:kill',
  patternSearch: 'pattern:search',
  patternTest: 'pattern:test',
  syntaxTree: 'pattern:tree',
  languages: 'pattern:languages',
} as const;

export const EVENTS = {
  progress: 'index:progress',
  testEvent: 'tests:event',
  menu: 'menu:action',
  indexUpdated: 'index:updated',
  termData: 'term:data',
  termExit: 'term:exit',
} as const;
