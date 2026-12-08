/*
 * The typed contract between the renderer and the Electron main process.
 * The preload script exposes exactly this object as `window.atlas`.
 */
import type { SessionState, Stage } from './session.js';
import type { Appearance, ColorScheme } from './theme.js';
import type { BehaviourItem } from './behaviour.js';
import type { CodeAtlasIndex, Finding } from './types.js';
import type { DiscoveryResult } from './discover.js';

/** How a folder with several projects is indexed. */
export type WorkspaceModeSetting = 'auto' | 'single' | 'multi';

/** Persisted workbench layout (renderer). */
export interface LayoutState {
  /** open side-bar view, or null when the side bar is hidden */
  side?: string | null;
  sideW?: number;
  rightW?: number;
  rightOpen?: boolean;
  dockH?: number;
  dockOpen?: boolean;
  /** activity-bar item order (ids) */
  order?: string[];
  /** tab ids per panel area, in order (terminals are not persisted) */
  areas?: { bottom?: string[]; right?: string[]; center?: string[] };
  active?: { bottom?: string; right?: string; center?: string };
  /** collapsed side-bar sections */
  collapsed?: string[];
  /** last open Settings tab */
  settingsTab?: string;
}

/** The persisted app settings (including the Standards checks for proposals and AI edits). Includes index-ignore patterns and Auto documentation rules. `coverageFile` and `sarifFiles` point at reports to read (blank: the usual places). `graphDepth` is how deep graph boxes open by default, within `graphLinkBudget` links; `viewScope` is level by level or full for every view. `setupSeen` / `setupPrompt` drive the setup flow. `appearance` holds theme, accent, density, colour scheme and display language. `wikiBrief` and `wikiSync` steer the wiki brief and the docs sync after AI edits. `aiContextAuto`, `proposalFlow` and `flowOnChat` steer AI context files, plan / change first and the Flow view. `proposalFlow`: plan first (wait after the plan), plan then implement (no waiting) or change first. `mcpMode` is the mode of the Code Atlas MCP server. */
export interface AppSettings {
  /** extra language-pack / rule directory (in addition to bundled and <repo>/codeatlas/rules) */
  rulesDir: string;
  /** missing-docs rules: every symbol, public API only, or off */
  docsRules: 'auto' | 'on' | 'public' | 'off';
  /** show dotfiles / dot-folders in the graph and explorer */
  /** hide dotfiles / dot-folders (default: shown) */
  hideDotfiles: boolean;
  /** hide files ignored by git (default: shown, listed but not parsed) */
  hideGitIgnored: boolean;
  /** hide files listed in other ignore files (default: shown) */
  hideOtherIgnored: boolean;
  /** the other ignore files, comma separated (e.g. .ignore, .dockerignore) */
  otherIgnoreFiles: string;
  /** shown but not indexed: vendored, generated, minified code (gitignore patterns, comma separated) */
  indexIgnore: string;
  /** coverage report for CRAP and coverage (relative to the repository); '' = the newest in the usual places */
  coverageFile: string;
  /** SARIF reports of other analyzers (comma separated, relative); '' = every *.sarif in the usual folders */
  sarifFiles: string;
  /** after AI edits: check docs of changed code and notify, fix or do nothing */
  docsSync: 'off' | 'notify' | 'autofix';
  /** the wiki brief (openwiki/INSTRUCTIONS.md) Generate adds when there is none: the Code Atlas behaviour docs, or none (the wiki's own default) */
  wikiBrief: 'behaviour' | 'plain';
  /** after AI edits: wiki pages and behaviour docs that cite the changed files — tell, update them in the same chat, or do nothing */
  wikiSync: 'off' | 'notify' | 'autofix';
  /** keep the AI context files (the Code Atlas section of AGENTS.md and the instruction files that exist) up to date when a repository opens */
  aiContextAuto: boolean;
  /** proposals: plan first (the AI proposes, you review, then apply) or change first (the AI edits; the edits show as a proposal to review) */
  proposalFlow: 'plan-first' | 'plan-continue' | 'change-first';
  /** show the Flow view (AI SDLC) in the centre when an AI chat starts */
  flowOnChat: boolean;
  /** what the Add documentation button does */
  docsAddMode: 'auto' | 'plan';
  /** after AI edits: check the changes against the project's standards (rules, design.yml) and ask before fixing, fix right away, or do nothing */
  standardsAfterAi: 'off' | 'ask' | 'autofix';
  /** proposals: verify each change against the standards when loaded, and accept the changes that pass */
  proposalCheck: 'off' | 'verify' | 'verify-approve';
  /** override, e.g. "npm test -- {files}"; empty = auto-detect */
  testCommand: string;
  /** called as: <editor> -g file:line */
  editorCommand: string;
  /** impact: how many levels of callers and dependents are followed */
  impactDepth: number;
  /** Mode of the Code Atlas MCP server (codeatlas mcp, and VS Code's MCP clients in the IDE): plan is read-only, auto adds the editing tools. */
  mcpMode: 'plan' | 'auto';
  /** graph: how many levels of inner contents are drawn inside each box (0 = boxes only) */
  graphDepth: number;
  /** graph: boxes opened by default open only while the level keeps at most this many links (0 = no limit); boxes opened by hand always open */
  graphLinkBudget: number;
  /** every view (Graph, Canvas, Wheel, Districts): follow the breadcrumb level by level, or show the full repository */
  viewScope: 'level' | 'full';
  /** repositories whose setup flow (docs, wiki, rules, tests) was shown — it opens once per repository */
  setupSeen: string[];
  /** offer the setup flow when a repository is opened for the first time */
  setupPrompt: boolean;
  /** the last explicit light / dark choice (kept for older versions; `appearance.theme` wins) */
  theme: 'light' | 'dark';
  /** theme (light, dark, system), accent, density, colour scheme and display language */
  appearance: Appearance;
  /** auto | single | multi (index sub-projects separately and link them) */
  workspaceMode: WorkspaceModeSetting;
  /** keep the opened repository's index in sync while files change */
  autoSync: boolean;
  /** which agent runs the AI features: the built-in one (API key) or a local CLI with its own login */
  aiEngine: 'pi' | 'pi-cli' | 'claude' | 'gemini' | 'opencode';
  /** AI provider for OpenWiki and the pi agent (OpenWiki provider id; '' = OpenWiki's own config) */
  aiProvider: string;
  /** default model of the AI engine ('' = the engine's own default) */
  aiModel: string;
  /** optional base URL (required for openai-compatible) */
  aiBaseUrl: string;
  /** shell for the integrated terminal; empty = $SHELL / PowerShell */
  terminalShell: string;
  recentRepos: string[];
  layout: LayoutState;
  /** keybinding overrides: command id → combo ('' = unbound) */
  keybindings: Record<string, string>;
}

/** An OpenWiki workspace (`openwiki link`) and whether its merged code graph is built. */
export interface WorkspaceSummary { id: string; name: string; repos: string[]; missing: number; indexed: boolean; hasWiki: boolean[] }

/** An AI provider choice for the settings. */
export interface ProviderInfo { id: string; label: string; keyEnv?: string; baseUrlEnv?: string; needsBaseUrl?: boolean; note?: string }

/** Whether the wiki tool is available and how it is run. */
export interface OpenWikiStatus { available: boolean; via?: 'bundled' | 'path' | 'npx'; node?: string; error?: string; configDir: string }

/** Wiki commands the app can run. */
export type WikiAction = 'init' | 'update' | 'link' | 'visualize' | 'integrations' | 'chat';

/** A wiki page reference. */
export interface WikiPageRef { page: string; title: string; summary?: string }

/** AI run modes: plan (read-only, proposes) or auto (edits files). */
export type AiMode = 'plan' | 'auto';
/** A cross-repo link suggested by the assistant. */
export interface AiLink { from: string; to: string; relation: string; evidence: string[]; rationale: string }
/** A file the assistant changed, with its diff. */
export interface AiFileChange { file: string; diff: string; created: boolean; deleted: boolean }
/** Agent events streamed to the renderer (from main/pi.ts plus app-level results: changes, docs and standards checks, and the wiki / behaviour docs citing the changes). */
export type AiEventIpc =
  | { type: 'status'; state: 'starting' | 'running' | 'idle' | 'exited'; detail?: string }
  | { type: 'text'; delta: string }
  | { type: 'thinking'; delta: string }
  | { type: 'tool_start'; id: string; name: string; args: unknown }
  | { type: 'tool_end'; id: string; name: string; isError: boolean; text: string; details?: Record<string, unknown> }
  | { type: 'message_end'; text: string }
  | { type: 'settled'; aborted: boolean }
  | { type: 'error'; message: string }
  | { type: 'stderr'; text: string }
  | { type: 'proposal'; data: unknown; file: string }
  | { type: 'links'; links: AiLink[] }
  | { type: 'changes'; changes: AiFileChange[] }
  | { type: 'docs'; result: DocsCheckIpc; autofix: boolean }
  | { type: 'standards'; result: StandardsIpc; autofix: boolean }
  | { type: 'wiki'; pages: { page: string; title: string }[]; behaviour: { doc: string; files: string[] }[]; files: string[]; autofix: boolean };
/** Verdict of a docs check. */
export type DocsVerdict = 'docs-required' | 'docs-updated' | 'no-logic-change' | 'removed';
/** One symbol's docs check result. */
export interface DocsCheckItemIpc { file: string; symbol: string; kind: string; line: number; verdict: DocsVerdict; reason: string }
/** A docs check result. */
export interface DocsCheckIpc { items: DocsCheckItemIpc[]; files: number; counts: Record<DocsVerdict, number>; base: string; skipped: string[] }
/** A tested query produced from a description. */
export interface QueryResultIpc { kind: 'pattern' | 'rule'; lang?: string; pattern?: string; rule?: string; rewrite?: string; explanation: string; matches: number; files: number }
/** The current query in the editor (pattern or rule). */
export interface QueryDraftIpc { pattern?: string; rule?: string; lang?: string; rewrite?: string }
/** Information about a started AI session. */
export interface AiSessionInfo { id: number; mode: AiMode; cwd: string; workspace?: string; engine?: string; chat?: string }
/** A saved chat as the history lists it. */
export interface ChatSummaryIpc { id: string; title: string; updated: string; created: string; messages: number; engine?: string; mode?: string; model?: string; live?: boolean }
/** One saved line of a chat (including the result of a standards check after an Agent run). */
export interface ChatEntryIpc { t: 'meta' | 'user' | 'assistant' | 'tool' | 'note' | 'error' | 'proposal' | 'changes' | 'standards'; at: string; text?: string; mode?: string; engine?: string; model?: string; title?: string; name?: string; args?: string; ok?: boolean }
/** An AI engine and whether it is installed here. */
export interface EngineInfoIpc { id: 'pi' | 'pi-cli' | 'claude' | 'gemini' | 'opencode'; label: string; installed: boolean; version?: string; detail: string; login: string }

/** App state sent to the renderer at startup. */
export interface AppState {
  version: string;
  platform: string;
  settings: AppSettings;
  startRepo: string | null;
  sampleRepo: string | null;
  /** indexing engine description (ast-grep version, languages) */
  engine: string;
  workspaces: WorkspaceSummary[];
  providers: ProviderInfo[];
  /** an AI token is stored (its value never leaves the main process) */
  aiTokenSet: boolean;
  secureStorage: boolean;
  /** About tab data */
  about: { languages: string[]; unavailable: number; cacheDir: string; dataDir: string };
}

/** Options of an index request. */
export interface IndexRequest { incremental?: boolean; sync?: boolean }
/** What indexing did: whether the stored index changed, how and why, and its metadata. */
export interface IndexResultIpc { changed: boolean; reason: string; why?: string; meta: CodeAtlasIndex['meta'] }
/** A slice of a source file; a whole-file read also carries its SHA-1 `hash` for the editor's save conflict check. */
export interface SourceSlice { text: string | null; from?: number; to?: number; total?: number; tooLarge?: boolean; /** SHA-1 of the whole file (when read whole) */ hash?: string }
/** A test file and the tests it holds. */
export interface TestFileRef { path: string; tests?: string[] }
/** A planned test job. */
export interface PlannedJob { cwd: string; framework: string; display: string; files: string[]; error?: string }

/** A structural search sent from the renderer. */
export interface PatternQueryIpc { pattern?: string; rule?: string; lang?: string; rewrite?: string; paths?: string[]; limit?: number }
/** A search match sent to the renderer. */
export interface PatternMatchIpc { file: string; line: number; endLine: number; column: number; text: string; vars: Record<string, string>; replacement?: string }
/** A search result sent to the renderer. */
export interface PatternResultIpc { matches: PatternMatchIpc[]; files: number; scanned: number; truncated: boolean; errors: string[]; rewrites?: { file: string; diff: string; edits: number }[]; applied?: boolean }

/** An entry of the file explorer. */
export interface DirEntry { name: string; path: string; dir: boolean; size?: number; indexed?: boolean; /** matched by .gitignore (shown because the user did not hide ignored files) */ ignored?: boolean }
/** Information about a terminal session. */
export interface TerminalInfo { id: number; backend: 'pty' | 'python' | 'script' | 'pipe'; shell: string; cwd: string; title?: string }
/** Output of a terminal. */
export interface TerminalData { id: number; data: string }
/** A terminal's exit. */
export interface TerminalExit { id: number; code: number | null }

/** Events of a test run. */
export type TestEvent =
  | { runId: number; type: 'start'; job: number; display: string; cwd: string }
  | { runId: number; type: 'output'; job: number; stream: 'stdout' | 'stderr'; chunk: string }
  | { runId: number; type: 'jobDone'; job: number; exitCode: number | null; durationMs?: number }
  | { runId: number; type: 'done'; results: { index: number; exitCode: number | null }[] };

/** A menu action sent to the renderer. */
export interface MenuEvent { action: string; arg?: string }
/** A progress message during indexing. */
export interface ProgressEvent { repo: string; message: string }
/** The folders-and-files skeleton of a repository being indexed (shown until the full index arrives). `stage`: 'files' or 'graph'. */
export interface PartialIndexEvent { repo: string; index: CodeAtlasIndex; stage: 'files' | 'graph' }
/** An updated index pushed to the renderer. The window reloads the stored parts. */
export interface IndexUpdatedEvent { repo: string; reason: string }

/** The typed API exposed as `window.atlas`: index, files (read, save, delete), proposal edits and verification, standards checks, rules and design config, source control, AI sessions, wiki, terminals and settings. Also the early folders-and-files skeleton while indexing. Index parts are loaded lazily as compressed bytes. Per-folder chunks too. Includes discoverRun / discoverAdopt / discoverSkip. Includes discoverAsk. Includes baselineWrite and findingFeedback. findingFeedback also marks false positives. Includes testsReport. Includes testsDiscover, testsDiscoverAsk and testsSkip. Includes themeList / themeImport / themeDelete. Includes wikiBrief / wikiBriefWrite, behaviourStatus, aiContextStatus / aiContextWrite and docsForChanges. Includes each chat's session state (aiSessions, aiSessionSet, onAiSession). findingFeedback follows a workspace. */
export interface AtlasApi {
  getState(): Promise<AppState>;
  setSettings(patch: Partial<AppSettings>): Promise<AppSettings>;
  /** The imported colour schemes. */
  themeList(): Promise<ColorScheme[]>;
  /** OpenWiki's brief of a repository (openwiki/INSTRUCTIONS.md) and the Code Atlas default. */
  wikiBrief(root: string): Promise<{ exists: boolean; isDefault: boolean; text: string; defaultText: string }>;
  /** Write the default brief: 'create' when there is none, 'reset' to replace it. */
  wikiBriefWrite(root: string, mode: 'create' | 'reset'): Promise<boolean>;
  /** The behaviour docs (openwiki/behaviour) checklist. */
  behaviourStatus(root: string): Promise<{ exists: boolean; dir: string; files: number; items: BehaviourItem[] }>;
  /** The AI instruction files (AGENTS.md, CLAUDE.md, GEMINI.md, Copilot) and the state of the Code Atlas block. */
  aiContextStatus(root: string): Promise<{ file: string; state: 'no-file' | 'missing' | 'outdated' | 'current' }[]>;
  /** Write the Code Atlas block (AGENTS.md created when missing; the others only when present). */
  aiContextWrite(root: string): Promise<{ file: string; action: 'created' | 'updated' | 'unchanged' }[]>;
  /** Wiki pages and behaviour docs citing these files. */
  docsForChanges(root: string, files: string[]): Promise<{ pages: { page: string; title: string }[]; behaviour: { doc: string; files: string[] }[] }>;
  /** Import a colour scheme: from `text` when given, otherwise from a file the user picks (null when cancelled). */
  themeImport(text?: string): Promise<{ ok: true; scheme: ColorScheme } | { ok: false; error: string } | null>;
  /** Remove an imported colour scheme. */
  themeDelete(name: string): Promise<boolean>;
  chooseRepo(): Promise<string | null>;
  chooseFolders(): Promise<string[]>;
  /** Bring a repository's stored index up to date (an open: sync; Re-index: forced, reusing the parse cache). The window then loads the parts with indexPart. */
  indexRepo(repo: string, opts?: IndexRequest): Promise<IndexResultIpc>;
  /** The stored bytes (gzip JSON) of one part of a repository's index: 'outline' (folders, files, file relations), 'chunk:<n>' (the symbols of one folder) or 'extra' (findings and design report); null when none. */
  indexPart(repo: string, part: string): Promise<Uint8Array | null>;
  loadCachedIndex(repo: string): Promise<CodeAtlasIndex | null>;
  openIndexFile(): Promise<{ path: string; index: CodeAtlasIndex } | null>;
  openProposalFiles(): Promise<{ path: string; data?: unknown; error?: string }[]>;
  saveJSON(defaultName: string, data: unknown): Promise<string | null>;
  /** `root` is index.meta.root, or "workspace:<id>" for OpenWiki workspaces */
  readSource(root: string, rel: string, range?: { from: number; to: number }): Promise<SourceSlice>;
  /** Save a file from the editor (explicit user action; inside the opened root). Fails with "CONFLICT:" when the file changed on disk since `expectedHash` (pass '' to overwrite). */
  fileWrite(root: string, rel: string, text: string, expectedHash: string): Promise<{ hash: string }>;
  planTests(root: string, files: TestFileRef[]): Promise<PlannedJob[]>;
  runTests(root: string, files: TestFileRef[]): Promise<{ runId: number; jobs: PlannedJob[] }>;
  cancelTests(runId: number): Promise<boolean>;
  openInEditor(root: string, rel: string, line: number): Promise<string>;
  listWorkspaces(): Promise<WorkspaceSummary[]>;
  openWorkspace(name: string, opts?: { sync?: boolean }): Promise<CodeAtlasIndex>;
  /** Store the AI token encrypted (empty string removes it). */
  setAiToken(token: string): Promise<boolean>;
  openwikiStatus(refresh?: boolean): Promise<OpenWikiStatus>;
  /** Run an OpenWiki command in a terminal tab (interactive), with the AI env. */
  wikiRun(root: string | null, action: WikiAction, arg?: string): Promise<TerminalInfo>;
  /** `openwiki workspace use|current|clear` in the repository (headless). */
  wikiWorkspace(root: string, sub: 'use' | 'current' | 'clear', name?: string): Promise<{ code: number; output: string }>;
  /** Create or replace a wiki workspace of repositories (written to the wiki registry; no CLI). */
  wikiLink(name: string, roots: string[]): Promise<WorkspaceSummary[]>;
  /** Remove a wiki workspace. */
  wikiUnlink(name: string): Promise<WorkspaceSummary[]>;
  /** Repositories near the open one that could join a workspace (and whether their wiki exists). */
  wikiCandidates(root: string | null): Promise<{ root: string; name: string; hasWiki: boolean }[]>;
  /** OpenWiki pages whose sources cite `rel` (file or folder). */
  wikiPages(root: string, rel: string): Promise<WikiPageRef[]>;
  /** Start the pi agent (replacing a running one) in the repository / workspace behind `root`. */
  /** Start the agent for a chat (a new chat when `chat` is omitted); `model` overrides the default. `reason` records who switched the mode (the user, or their plan-then-implement setting). */
  aiStart(root: string, mode: AiMode, chat?: string, model?: string, reason?: 'user' | 'setting'): Promise<AiSessionInfo>;
  /** Send a prompt in a chat; `display` is what the history shows as the user's message. `opts.understood` counts Understand as passed for the round the core starts. */
  aiPrompt(text: string, chat?: string, display?: string, opts?: { understood?: boolean }): Promise<void>;
  /** The session state of every chat (of a repository): stage, mode, waiting, touched files, tools, tests, proposal. */
  aiSessions(root?: string): Promise<SessionState[]>;
  /** Move a chat's session to a stage on a user action (Apply, Ignore findings, Implement…). */
  aiSessionSet(chat: string, stage: Stage, note: string, waiting: boolean): Promise<SessionState | null>;
  aiAbort(chat?: string): Promise<void>;
  /** Stop one chat's agent, or every agent without `chat`. */
  aiStop(chat?: string): Promise<void>;
  aiChanges(chat?: string): Promise<AiFileChange[]>;
  /** The saved chats of a repository, newest first. */
  aiChats(root: string): Promise<ChatSummaryIpc[]>;
  /** Every saved entry of a chat. */
  aiChatLoad(root: string, chat: string): Promise<ChatEntryIpc[]>;
  aiChatDelete(root: string, chat: string): Promise<void>;
  aiChatRename(root: string, chat: string, title: string): Promise<void>;
  /** Models of a chat's running engine, and the current one. */
  aiModels(chat?: string): Promise<{ models: { id: string; label: string }[]; current?: string }>;
  aiSetModel(model: string, chat?: string): Promise<void>;
  /** Models an engine listed the last time (for the Settings default model). */
  aiKnownModels(engine: string): Promise<{ id: string; label: string }[]>;
  /** The AI engines and which are installed (Claude Code, Gemini CLI, OpenCode, built-in). */
  aiEngines(): Promise<EngineInfoIpc[]>;
  /** Plain English → a tested pattern or rule (short read-only assistant session). `current` makes it a follow-up. */
  queryAsk(root: string, description: string, current?: QueryDraftIpc): Promise<QueryResultIpc>;
  /** Plain-English explanation of a pattern or rule. */
  queryExplain(root: string, query: QueryDraftIpc): Promise<string>;
  /** Write the query as codeatlas/rules/<id>.yml (explicit user action); returns the relative path. */
  ruleSave(root: string, query: QueryDraftIpc & { explanation?: string }, id: string): Promise<string>;
  /** Source control (system git, no shell). `project` is the repository folder (default: the open one). Ops: status, stage, stageAll, unstage, unstageAll, discard, commit, branches, checkout, createBranch, fetch, pull, push, show, log, commitFile, lineMarks. */
  gitOp(root: string, project: string | null, op: GitOpName, args?: Record<string, unknown>): Promise<unknown>;
  /** How current the repository's wiki is (pages whose sources changed after them). */
  wikiStatus(root: string): Promise<{ exists: boolean; pages: number; sources: number; stale: { page: string; title: string; changed: string[] }[] }>;
  /** Delete a file created by an applied proposal (undo), only if it still has `expectedHash`. */
  fileDelete(root: string, rel: string, expectedHash: string): Promise<void>;
  /** A proposal's code as file edits, without writing: what applies, what conflicts, what needs the AI. */
  proposalEdits(root: string, changes: CodeChangeIpc[]): Promise<ProposalEditsIpc>;
  /** The rule findings a proposal's code would add (its files after Apply vs now), each with the changes that wrote that file. Nothing is written. */
  proposalVerify(root: string, changes: CodeChangeIpc[]): Promise<StandardsIpc & { outcomes: ProposalEditsIpc['outcomes'] }>;
  /** The rule findings changed files add against the project's standards. base: git HEAD (uncommitted changes) or the shown chat's AI edits. */
  standardsCheck(root: string, base: 'head' | 'ai', chat?: string): Promise<StandardsIpc>;
  /** Every rule of a project (default, project, extra, built-in) with override and disabled state. `project` picks a sub-project root. */
  rulesList(root: string, project?: string): Promise<RulesListIpc>;
  /** Copy a default rule into codeatlas/rules/<id>.yml of the project (explicit user action); returns the relative path. */
  ruleCustomize(root: string, project: string, id: string): Promise<string>;
  /** Create or replace a project rule after checking it (explicit user action); returns the relative path. */
  ruleWrite(root: string, project: string, id: string, yaml: string): Promise<string>;
  /** Delete a project rule (the default rule with that id runs again); returns the relative path. */
  ruleDelete(root: string, project: string, id: string): Promise<string>;
  /** Turn a rule off / on or override its severity (null resets) in codeatlas/rules.yml. */
  ruleConfigSet(root: string, project: string, change: { id: string; disabled?: boolean; severity?: string | null }): Promise<void>;
  /** Discover rules and health limits for the repository (stack profile, calibrated limits, suggestions with evidence). Nothing is written. */
  discoverRun(root: string, project?: string): Promise<DiscoveryResult>;
  /** Adopt suggestions of the last run by id (explicit user action): limits into design.yml, rules into codeatlas/rules/. Returns the rules to baseline. */
  discoverAdopt(root: string, project: string, ids: string[], choices?: Record<string, { severity?: string; newCodeOnly?: boolean }>): Promise<{ written: string[]; adopted: string[]; missing: string[]; baseline: string[] }>;
  /** Ask the assistant (read-only session) to write rules from the docs, the fix history and the stack; each is checked before it joins the suggestions. `focus` narrows it (e.g. one stated rule). */
  discoverAsk(root: string, project: string, focus?: string): Promise<DiscoveryResult>;
  /** Add findings to codeatlas/baseline.json (explicit user action): those of `rules`, or all with null. Baselined findings are hidden; only new ones show. */
  baselineWrite(root: string, project: string, rules: string[] | null): Promise<{ file: string; added: number; total: number }>;
  /** Record what the developer did with findings (dismissed as not useful, marked a false positive with its reason, fixed per rule) and return the repository's feedback; no change reads it. In a workspace it is merged over the repositories, and a change goes to the repository owning its file. */
  findingFeedback(root: string, change?: { dismiss?: { rule: string; fp: string; file?: string }; undismiss?: { rule: string; fp: string; file?: string }; falsePositive?: { rule: string; fp: string; file: string; line: number; reason?: string }; fixed?: Record<string, number> }): Promise<FeedbackIpc>;
  /** The test suite of the open repository: test cases with what they check, and how tests spread over layers and modules. */
  testsReport(root: string): Promise<TestReportIpc>;
  /** Tests the repository is missing, from requirements, docs, complexity, history and entry points (plus the assistant's). */
  testsDiscover(root: string): Promise<TestDiscoveryIpc>;
  /** Ask the assistant for test scenarios (optionally on a topic the developer describes); each is checked before it is listed. */
  testsDiscoverAsk(root: string, focus?: string): Promise<TestDiscoveryIpc>;
  /** Skip test candidates (remembered in user data), or bring them all back with reset. */
  testsSkip(root: string, ids: string[], reset?: boolean): Promise<number>;
  /** Skip suggestions (remembered per repository in user data, not in the repository); `reset` shows every skipped one again. */
  discoverSkip(root: string, project: string, ids: string[], reset?: boolean): Promise<number>;
  /** The project's design.yml text (null when absent), the defaults written out, and the projects to pick from. */
  designConfigGet(root: string, project?: string): Promise<DesignConfigIpc>;
  /** Create or replace codeatlas/design.yml after validating it (explicit user action); returns the relative path. */
  designConfigWrite(root: string, project: string, text: string): Promise<string>;
  /** Draft a design.yml with the AI engine (read-only session; validated). Nothing is written. */
  designGenerate(root: string, project: string, request?: string): Promise<{ yaml: string; explanation: string }>;
  /** Write codeatlas/design.yml (explicit user action; never overwrites); returns the relative path. */
  designConfigSave(root: string, text: string): Promise<string>;
  /** Did the docs of every changed symbol change too? base: git HEAD (uncommitted changes) or the AI edits. */
  docsCheck(root: string, base: 'head' | 'ai'): Promise<DocsCheckIpc>;
  aiRevert(file?: string, chat?: string): Promise<string[]>;
  /** Accepted AI cross-repo links of a workspace (persisted, applied when it opens). */
  aiLinksSave(workspace: string, links: AiLink[]): Promise<number>;
  aiLinksGet(workspace: string): Promise<AiLink[]>;
  onAiEvent(cb: (e: { session: number; chat?: string; event: AiEventIpc }) => void): () => void;
  /** A chat's session state changed. */
  onAiSession(cb: (s: SessionState) => void): () => void;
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
  /** The folders-and-files skeleton of a repository, right after its files are listed. */
  onIndexPartial(cb: (e: PartialIndexEvent) => void): () => void;
  onTestEvent(cb: (e: TestEvent) => void): () => void;
  onMenu(cb: (e: MenuEvent) => void): () => void;
  onIndexUpdated(cb: (e: IndexUpdatedEvent) => void): () => void;
}

/** IPC channel names (invoke), in the same order as AtlasApi. */
/** A proposal change as the code applier gets it (see src/shared/applycode.ts). */
export interface CodeChangeIpc { id: string; op: string; seq?: number; title?: string; code?: { language?: string; before?: string; after?: string; diff?: string }; site?: { file?: string; line?: number; endLine?: number; parent?: { kind: string; line: number; endLine: number } } }
/** File edits of a proposal (with the hash to check before writing) and what happened to each change. */
export interface ProposalEditsIpc {
  edits: { path: string; original: string | null; updated: string; changes: string[]; hash: string; writtenHash: string; added: number; removed: number }[];
  outcomes: { id: string; status: 'applied' | 'already' | 'conflict' | 'needs-ai' | 'no-code'; reason?: string; files: string[] }[];
}
/** The findings a change adds against the project's standards (ast-grep rules; design.yml is checked in the renderer), with the files and rules checked. `changes`: the proposal changes that wrote the finding's file. */
export interface StandardsIpc { findings: (Finding & { changes?: string[] })[]; files: number; rules: number; errors: string[] }
/** Source-control operations (see src/main/git.ts). */
export type GitOpName = 'status' | 'stage' | 'stageAll' | 'unstage' | 'unstageAll' | 'discard' | 'commit' | 'branches' | 'checkout' | 'createBranch' | 'fetch' | 'pull' | 'push' | 'show' | 'log' | 'commitFile' | 'lineMarks';
/** Git status as the Source Control view gets it. */
export interface GitStatusIpc { repo: boolean; branch: string; detached: boolean; upstream?: string; ahead: number; behind: number; hasCommits: boolean; root: string;
  files: { path: string; index: string; work: string; staged: boolean; unstaged: boolean; untracked: boolean; conflict: boolean; from?: string }[] }
/** A project's design config: its file text (null: defaults apply), the defaults written out, and the projects. */
export interface DesignConfigIpc { project: string; projects: { path: string; root: string }[]; file: string; text: string | null; defaults: string; errors: string[] }
/** One test case (or suite): its name, where it is, what it checks (doc) and how many assertions it makes. */
export interface TestCaseIpc { name: string; line: number; suite?: boolean; doc?: string; assertions: number }
/** A test file: its cases and the source files it tests. */
export interface TestFileIpc { file: string; language?: string; loc: number; cases: TestCaseIpc[]; covers: string[] }
/** How tests are spread over one layer or module: its source files, how many are tested, test cases, coverage. */
export interface TestGroupIpc { name: string; sourceFiles: number; tested: number; cases: number; coverage: number | null; untested: string[] }
/** The test suite of a repository: test files with their cases, totals, the spread over layers and modules, and source file → test files. */
export interface TestReportIpc {
  files: TestFileIpc[];
  totals: { testFiles: number; cases: number; documented: number; noAssert: number; sourceFiles: number; testedFiles: number; testLoc: number; codeLoc: number; coverage: number | null; coverageFiles: number };
  layers: TestGroupIpc[];
  modules: TestGroupIpc[];
  testedBy: Record<string, string[]>;
}
/** A test the repository is missing: where it comes from, the behaviour (title, given / when / then), the code it tests, why, and how important. */
export interface TestCandidateIpc {
  id: string;
  source: 'requirements' | 'docs' | 'complexity' | 'history' | 'entry' | 'ai';
  title: string;
  scenario?: { given?: string; when?: string; then?: string };
  target: { file: string; symbol?: string };
  why: string;
  cites?: { file: string; line?: number; text: string }[];
  priority: 'high' | 'medium' | 'low';
}
/** Discovered tests: the candidates not skipped, and how many are skipped. */
export interface TestDiscoveryIpc { candidates: TestCandidateIpc[]; skipped: number }
/** A finding marked as a false positive: the rule, where, the code it flagged and why. */
export interface FalsePositiveIpc { rule: string; fp: string; file: string; line: number; code: string; reason: string; at: string }
/** Feedback on the findings of a repository: per rule fixed / dismissed / false positives, the hidden fingerprints and the false positives. */
export interface FeedbackIpc { rules: Record<string, { fixed: number; dismissed: number; falsePositive?: number }>; dismissed: string[]; falsePositives: FalsePositiveIpc[] }
/** One rule as the Rules view shows it (see src/main/ruleset.ts RuleEntry). */
export interface RuleEntryIpc {
  id: string; kind: string; category?: string; severity: string; effectiveSeverity: string; message: string; note?: string; languages: string[];
  origin: 'default' | 'project' | 'extra' | 'builtin'; file: string; yaml: string; overrides?: boolean; overridden?: boolean; disabled: boolean; editable: boolean; setting?: string;
  examples?: { bad?: string; good?: string };
}
/** The rule set of one project, and the projects that can be picked. `commitMessage` is the commit convention. */
export interface RulesListIpc { project: string; projects: { path: string; root: string }[]; rules: RuleEntryIpc[]; configFile: string; errors: string[]; /** the commit-message convention of codeatlas/rules.yml */ commitMessage?: { pattern: string; example?: string; name?: string } }

export const CHANNELS = {
  getState: 'app:getState',
  setSettings: 'settings:set',
  themeList: 'theme:list',
  themeImport: 'theme:import',
  themeDelete: 'theme:delete',
  wikiBrief: 'wiki:brief',
  wikiBriefWrite: 'wiki:briefWrite',
  behaviourStatus: 'wiki:behaviour',
  aiContextStatus: 'ai:contextStatus',
  aiContextWrite: 'ai:contextWrite',
  docsForChanges: 'wiki:docsForChanges',
  chooseRepo: 'repo:choose',
  chooseFolders: 'repo:chooseFolders',
  indexRepo: 'repo:index',
  loadCachedIndex: 'repo:cached',
  indexPart: 'repo:indexPart',
  openIndexFile: 'index:open',
  openProposalFiles: 'proposal:open',
  saveJSON: 'file:saveJSON',
  readSource: 'source:read',
  fileWrite: 'file:write',
  planTests: 'tests:plan',
  runTests: 'tests:run',
  cancelTests: 'tests:cancel',
  openInEditor: 'editor:open',
  listWorkspaces: 'workspace:list',
  openWorkspace: 'workspace:open',
  setAiToken: 'secrets:aiToken',
  openwikiStatus: 'openwiki:status',
  wikiRun: 'openwiki:run',
  wikiWorkspace: 'openwiki:workspace',
  wikiLink: 'openwiki:link',
  wikiUnlink: 'openwiki:unlink',
  wikiCandidates: 'openwiki:candidates',
  wikiPages: 'openwiki:pages',
  aiStart: 'ai:start',
  aiPrompt: 'ai:prompt',
  aiAbort: 'ai:abort',
  aiStop: 'ai:stop',
  aiChanges: 'ai:changes',
  aiSessions: 'ai:sessions',
  aiSessionSet: 'ai:sessionSet',
  aiChats: 'ai:chats',
  aiChatLoad: 'ai:chatLoad',
  aiChatDelete: 'ai:chatDelete',
  aiChatRename: 'ai:chatRename',
  aiModels: 'ai:models',
  aiSetModel: 'ai:setModel',
  aiKnownModels: 'ai:knownModels',
  aiEngines: 'ai:engines',
  docsCheck: 'docs:check',
  designConfigSave: 'design:configSave',
  designConfigGet: 'design:configGet',
  designConfigWrite: 'design:configWrite',
  designGenerate: 'design:generate',
  queryAsk: 'query:ask',
  queryExplain: 'query:explain',
  ruleSave: 'rule:save',
  rulesList: 'rules:list',
  gitOp: 'git:op',
  fileDelete: 'file:delete',
  proposalEdits: 'proposal:edits',
  proposalVerify: 'proposal:verify',
  standardsCheck: 'standards:check',
  wikiStatus: 'wiki:status',
  ruleCustomize: 'rule:customize',
  ruleWrite: 'rule:write',
  ruleDelete: 'rule:delete',
  ruleConfigSet: 'rule:configSet',
  discoverRun: 'discover:run',
  discoverAdopt: 'discover:adopt',
  discoverSkip: 'discover:skip',
  discoverAsk: 'discover:ask',
  baselineWrite: 'baseline:write',
  findingFeedback: 'finding:feedback',
  testsReport: 'tests:report',
  testsDiscover: 'tests:discover',
  testsDiscoverAsk: 'tests:discoverAsk',
  testsSkip: 'tests:skip',
  aiRevert: 'ai:revert',
  aiLinksSave: 'ai:linksSave',
  aiLinksGet: 'ai:linksGet',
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
  indexPartial: 'index:partial',
  testEvent: 'tests:event',
  menu: 'menu:action',
  indexUpdated: 'index:updated',
  termData: 'term:data',
  termExit: 'term:exit',
  aiEvent: 'ai:event',
  aiSession: 'ai:session',
} as const;
