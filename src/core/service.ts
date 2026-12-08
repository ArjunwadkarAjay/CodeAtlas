/*
 * Code Atlas core service: every channel of the app as a host-neutral table.
 * The Electron main process (src/main/ipc.ts), the Code OSS extension
 * (ide/extensions/codeatlas) and `codeatlas serve` all call the same handlers
 * through invoke(channel, ...args); events go to the host's emit. Each channel
 * validates its input; file access is limited to repositories the user opened,
 * and test commands are planned here (from test file paths) rather than
 * accepted from a client.
 */
import * as themes from '../main/themes.js';
import { SCHEME_MAX_BYTES } from '../shared/theme.js';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as crypto from 'crypto';
import { execFile } from 'child_process';
import { languageStatus } from '../main/indexer/langs.js';
import { ignoredPaths, isHiddenName, OtherIgnores, DEFAULT_IGNORE_FILES } from '../main/indexer/tree.js';
import { indexFolder } from '../main/indexer/workspace.js';
import { planTests, runJobs, type TestFile } from '../main/tests/runner.js';
import * as store from '../main/store.js';
import * as workspaces from '../main/workspaces.js';
import * as ow from '../main/openwiki.js';
import type { SecretName } from '../main/secrets.js';
import { PiSession, type AgentSession, type AiEvent, type PiMode } from '../main/pi.js';
import { AcpSession, detectEngines, ENGINE_LABELS } from '../main/acp.js';
import { openwikiTools, openwikiEnv, openwikiToolNames } from '../main/openwiki-tools.js';
import { appendChat, loadChat, listChats, deleteChat, newChatId, chatContext, type ChatEntry } from '../main/chats.js';
import type { Settings } from '../main/settings.js';
import { SAMPLE_REPO } from '../main/paths.js';
import { checkChanges, pairs as changedPairs, type Base } from '../main/docscheck.js';
import { checkStandards } from '../main/standards.js';
import * as ruleset from '../main/ruleset.js';
import * as discovery from '../main/discover/index.js';
import { aiCandidates } from '../main/discover/ai.js';
import { writeBaseline } from '../main/baseline.js';
import { loadFeedback, mergeFeedback, recordFeedback, type FeedbackChange } from '../main/feedback.js';
import { testReport } from '../main/testsuite.js';
import { discoverTests, setAiTestCandidates, skipTests, readScenarios } from '../main/discover/tests.js';
import { testScenariosPrompt } from '../shared/prompts.js';
import * as gitSvc from '../main/git.js';
import { computeEdits, changeCounts, type CodeChange } from '../shared/applycode.js';
import { saveDesignConfig, readDesignFile, writeDesignConfig, parseDesignConfig, defaultDesignYaml, DESIGN_FILE } from '../main/design.js';
import { validateQuery, ruleFile, saveRule, type QuerySubmission } from '../main/query.js';
import { createSession, type TerminalSession } from '../main/terminal.js';
import { searchProject, testRule, syntaxTree, type PatternResult } from '../main/patterns.js';
import { syncOptions, visibility as visibilityOf } from './options.js';
import { CHANNELS, EVENTS, type AppState, type DirEntry, type IndexRequest, type PlannedJob, type TestEvent } from '../shared/ipc.js';
import type { CodeAtlasIndex } from '../shared/types.js';
import type { AiEventIpc } from '../shared/ipc.js';
import { newSession, reduce as reduceSession, begin as beginSession, setStage as setSessionStage, switchMode, STAGE_IDS, type SessionState, type Stage } from '../shared/session.js';


/** Absolute path of `rel` inside `root`, or null if it escapes. */
function within(root: string, rel: string): string | null {
  const abs = path.resolve(root, rel);
  const r = path.resolve(root);
  return abs === r || abs.startsWith(r + path.sep) ? abs : null;
}

/**
 * Maps the renderer's `root` key to real folders. A plain index has one
 * root; an OpenWiki workspace ("workspace:<name>") has one root per repo
 * prefix (meta.roots). It also remembers the sub-projects of each key, so per-project
 * rules and design config work in folder workspaces.
 */
class Roots {
  private readonly single = new Set<string>();
  private readonly multi = new Map<string, Record<string, string>>();
  /** Sub-projects of each key (folder with projects), for per-project rules. */
  private readonly projects = new Map<string, { path: string; root: string }[]>();

  /** Store the latest index of a repository (and the sub-projects it lists) and return its key. */
  remember(index: CodeAtlasIndex, key?: string): string | null {
    const ps = ((index.meta.workspace && index.meta.workspace.projects) || []).filter((p) => p.root).map((p) => ({ path: p.path, root: path.resolve(p.root!) }));
    const k = key || (index.meta.root ? path.resolve(index.meta.root) : '');
    if (k) this.projects.set(k, ps);
    if (index.meta.roots && key) { this.multi.set(key, index.meta.roots); return key; }
    const r = index.meta.root;
    if (r && path.isAbsolute(r) && fs.existsSync(r)) { this.single.add(path.resolve(r)); return path.resolve(r); }
    return null;
  }
  /** Sub-projects recorded for a key. */
  projectsOf(key: string): { path: string; root: string }[] { return this.projects.get(key) || this.projects.get(path.resolve(key)) || []; }
  /** Allow a folder as a single repository root. */
  add(root: string): void { this.single.add(path.resolve(root)); }

  /** Resolve to { repoRoot, rel within that repo, abs }. Throws if unknown / outside. */
  resolve(key: string, rel: string): { repoRoot: string; rel: string; abs: string; prefix?: string } {
    const roots = this.multi.get(key);
    if (roots) {
      const pre = Object.keys(roots).sort((a, b) => b.length - a.length).find((p) => rel === p || rel.startsWith(p + '/'));
      if (!pre) throw new Error(`"${rel}" is not inside a workspace repository`);
      const inner = rel.slice(pre.length + 1);
      const abs = within(roots[pre], inner);
      if (!abs) throw new Error('Path outside repository');
      return { repoRoot: roots[pre], rel: inner, abs, prefix: pre };
    }
    const r = key && path.resolve(key);
    if (!r || !this.single.has(r)) throw new Error('Unknown repository root — open or index the repository first.');
    const abs = within(r, String(rel || ''));
    if (!abs) throw new Error('Path outside repository');
    return { repoRoot: r, rel: String(rel || ''), abs };
  }

  /** Group repo-relative paths by their repository. */
  group(key: string, files: TestFile[]): Map<string, TestFile[]> {
    const out = new Map<string, TestFile[]>();
    for (const f of files) {
      if (!f || typeof f.path !== 'string') continue;
      try {
        const r = this.resolve(key, f.path);
        if (!out.has(r.repoRoot)) out.set(r.repoRoot, []);
        out.get(r.repoRoot)!.push({ path: r.rel, tests: Array.isArray(f.tests) ? f.tests.map(String) : [] });
      } catch { /* skip */ }
    }
    return out;
  }

  /** Directory listing; a multi-root workspace lists its repositories at ''. */
  list(key: string, rel: string): DirEntry[] {
    const roots = this.multi.get(key);
    if (roots && !rel) return Object.keys(roots).sort().map((p) => ({ name: p, path: p, dir: true }));
    const { abs } = this.resolve(key, rel || '.');
    const base = rel ? rel.replace(/\/+$/, '') + '/' : '';
    return fs.readdirSync(abs, { withFileTypes: true })
      .filter((e) => e.name !== '.git')
      .map((e) => {
        let size: number | undefined;
        if (e.isFile()) { try { size = fs.statSync(path.join(abs, e.name)).size; } catch { size = undefined; } }
        return { name: e.name, path: base + e.name, dir: e.isDirectory(), size };
      })
      .sort((a, b) => (a.dir === b.dir ? a.name.localeCompare(b.name) : a.dir ? -1 : 1));
  }

  /** Every repository behind a key, with the path prefix its files have in the graph. */
  repos(key: string): { root: string; prefix: string }[] {
    const roots = this.multi.get(key);
    if (roots) return Object.entries(roots).map(([prefix, root]) => ({ root, prefix }));
    return [{ root: this.resolve(key, '.').repoRoot, prefix: '' }];
  }

  /** The repository folder for a key (path or workspace). */
  repoFor(key: string): string {
    const roots = this.multi.get(key);
    if (roots) return Object.values(roots)[0];
    return this.resolve(key, '.').repoRoot;
  }
}

/** SHA-1 of file contents (conflict detection for editor saves). */
const sha1 = (b: Buffer) => crypto.createHash('sha1').update(b).digest('hex');

/** Options of a host file dialog (the Electron dialog option subset the service uses). */
export interface DialogOptions {
  title?: string;
  defaultPath?: string;
  properties?: ('openFile' | 'openDirectory' | 'multiSelections')[];
  filters?: { name: string; extensions: string[] }[];
}

/** The secret store the service reads (the AI token); Electron's Secrets and the IDE's SecretStorage cache both fit. */
export interface SecretStore {
  /** Is encrypted storage available? */
  available(): boolean;
  /** Is a secret stored? */
  has(name: SecretName): boolean;
  /** The decrypted value, never sent to a client. */
  get(name: SecretName): string | null;
  /** Store (or with an empty value, remove) a secret. */
  set(name: SecretName, value: string): void;
}

/** Everything the core service needs from its host (Electron, the Code OSS extension, or the server). */
export interface HostEnv {
  settings: Settings;
  secrets: SecretStore;
  /** Folder for settings-independent user data: chats, AI sessions, themes, state. */
  userDataDir: string;
  /** App version shown in About. */
  version: string;
  /** True in a packaged build (hides the sample repository). */
  packaged: boolean;
  startRepo: string | null;
  /** Send an event to the client(s). */
  emit(channel: string, payload: unknown): void;
  /** Show an open dialog; null when the host has none. */
  showOpenDialog?(o: DialogOptions): Promise<{ canceled: boolean; filePaths: string[] }>;
  /** Show a save dialog; null when the host has none. */
  showSaveDialog?(o: DialogOptions): Promise<{ canceled: boolean; filePath?: string }>;
  /** Open a file with the system's default app; resolves to an error message or ''. */
  openPath?(abs: string): Promise<string>;
  /** Called when settings, recent repositories or workspaces change (menus). */
  changed?(): void;
}

/** A running core service: call a channel, list them, and release processes on quit. */
export interface CoreService {
  /** Call a channel's handler with its arguments. Throws for an unknown channel. */
  invoke(channel: string, ...args: unknown[]): Promise<unknown>;
  /** Every channel name the service handles. */
  channels(): string[];
  /** Stop agent sessions, terminals and the watcher. */
  dispose(): void;
}

/** Create the core service: register every handler (index, files and saves, proposal edits and verification, standards checks, rules, design config, git, AI with its after-run docs and standards checks, wiki, terminals, settings) in a table. Indexing sends a folders-and-files skeleton first (index:partial). Opening is a store sync; the client loads the stored index parts lazily (indexPart). Index parts include per-folder symbol chunks (chunk:<n>). Indexing passes the coverage and SARIF settings. Includes discovery of rules and limits (run, adopt, skip). Saving a rule runs its own examples first. The rules list carries the commit-message convention. Includes asking the assistant for rules (discoverAsk). Discovery previews the standards packs. Includes the baseline and finding feedback. findingFeedback reads the flagged code of a false positive (inside the root). testsReport reads the test suite. testsDiscover / testsDiscoverAsk / testsSkip find missing tests. Includes the colour schemes (themeList, themeImport, themeDelete). Includes the wiki brief, the behaviour docs checklist, the AI context files and the docs citing changed files (and after Agent runs, the wiki / behaviour docs sync). Keeps one session state per chat (src/shared/session.ts: moved by its events, ai:prompt and ai:sessionSet; sent as ai:session); in Plan mode a turn's proposals are sent when it settles. An agent starts only in an opened repository or workspace (never a fallback folder). In a workspace, finding feedback is merged over its repositories and a change goes to the repository owning its file; discovery and the baseline read the index of the project's own repository. */
export function createCore(host: HostEnv): CoreService {
  const { settings, secrets, startRepo } = host;
  const table = new Map<string, (...args: unknown[]) => unknown>();
  const disposers: (() => void)[] = [];
  /** Tell the host that settings, recent repositories or workspaces changed. */
  const refreshMenu = () => { if (host.changed) host.changed(); };
  /** The user data folder of the host. */
  const userData = () => host.userDataDir;
  /** Open dialog through the host, or "cancelled" when it has none. */
  const openDialog = async (o: DialogOptions) => (host.showOpenDialog ? host.showOpenDialog(o) : { canceled: true, filePaths: [] as string[] });
  /** Save dialog through the host, or "cancelled" when it has none. */
  const saveDialog = async (o: DialogOptions) => (host.showSaveDialog ? host.showSaveDialog(o) : { canceled: true, filePath: undefined as string | undefined });
  const roots = new Roots();
  /** Cancel a running test run. */
  const runs = new Map<number, { cancel(): void }>();
  let runSeq = 0;
  let watcher: store.Watcher | null = null;

  /** What the user chose to see (shared with every host, src/core/options.ts). */
  const visibility = () => visibilityOf(settings.get());
  /** The rule and indexing options from Settings (shared with every host). */
  const ruleOpts = () => syncOptions(settings.get());
  /** Describe the parsing engine: languages available and unavailable. */
  const engineDescription = () => {
    const st = languageStatus();
    let v = '?';
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    try { v = (require('@ast-grep/napi/package.json') as { version: string }).version; } catch { v = '?'; }
    void v;
    return `${st.available.length} languages${Object.keys(st.failed).length ? ` (${Object.keys(st.failed).length} unavailable)` : ''}`;
  };
  /** Send an event to the host's clients. */
  const send = (ch: string, payload: unknown) => host.emit(ch, payload);
  /** Register a channel's handler in the table. */
  const handle = <A extends unknown[], R>(ch: string, fn: (...args: A) => R | Promise<R>) => {
    if (table.has(ch)) throw new Error(`Channel registered twice: ${ch}`);
    table.set(ch, (...args: unknown[]) => fn(...(args as A)));
  };



  /** Keep the opened repository in sync while its files change (setting: autoSync). Tells the window to reload the stored parts. */
  const setWatch = (repo: string | null) => {
    if (watcher) { watcher.close(); watcher = null; }
    const s = settings.get();
    if (!repo || !s.autoSync) return;
    try {
      watcher = store.watch(repo, { workspaceMode: s.workspaceMode, ...ruleOpts(), onProgress: (m) => send(EVENTS.progress, { repo, message: m }) },
        (err, res) => {
          if (err) { send(EVENTS.progress, { repo, message: `Auto-sync failed: ${err.message}` }); return; }
          if (res && res.changed && res.index) {
            res.index.meta.openedAs = repo;
            roots.remember(res.index);
            send(EVENTS.indexUpdated, { repo, reason: res.reason }); // the window reloads the stored parts
          }
        });
    } catch (e) {
      send(EVENTS.progress, { repo, message: `Cannot watch ${repo}: ${(e as Error).message}` });
    }
  };

  handle(CHANNELS.getState, (): AppState => ({
    version: host.version,
    platform: process.platform,
    settings: settings.get(),
    startRepo,
    sampleRepo: !host.packaged && fs.existsSync(SAMPLE_REPO) ? SAMPLE_REPO : null,
    engine: engineDescription(),
    workspaces: workspaces.list(),
    providers: ow.PROVIDERS,
    aiTokenSet: secrets.has('aiToken'),
    secureStorage: secrets.available(),
    about: { languages: languageStatus().available, unavailable: Object.keys(languageStatus().failed).length, cacheDir: store.cacheBase(), dataDir: userData() },
  }));

  handle(CHANNELS.setSettings, (patch: unknown) => {
    const s = settings.set((patch && typeof patch === 'object' ? patch : {}) as Record<string, never>);
    refreshMenu();
    return s;
  });

  handle(CHANNELS.themeList, () => themes.listSchemes(userData()));
  handle(CHANNELS.themeImport, async (text: unknown) => {
    if (typeof text === 'string') return themes.importScheme(userData(), text);
        const r = await openDialog({ title: 'Import colour scheme', properties: ['openFile'], filters: [{ name: 'Colour scheme', extensions: ['json'] }] });
    if (!r || r.canceled || !r.filePaths[0]) return null;
    const f = r.filePaths[0];
    if (fs.statSync(f).size > SCHEME_MAX_BYTES) return { ok: false, error: 'The file is larger than 64 KB.' };
    return themes.importScheme(userData(), fs.readFileSync(f, 'utf8'));
  });
  handle(CHANNELS.themeDelete, (name: unknown) => themes.deleteScheme(userData(), String(name || '')));

  handle(CHANNELS.chooseRepo, async () => {
        const r = await openDialog({ title: 'Open repository or folder of projects', properties: ['openDirectory'] });
    return !r || r.canceled || !r.filePaths[0] ? null : r.filePaths[0];
  });

  handle(CHANNELS.chooseFolders, async () => {
        const r = await openDialog({ title: 'Choose repositories to link', properties: ['openDirectory', 'multiSelections'] });
    return !r || r.canceled ? [] : r.filePaths;
  });

  handle(CHANNELS.indexRepo, async (repo: unknown, opts: unknown) => {
    if (typeof repo !== 'string' || !fs.existsSync(repo) || !fs.statSync(repo).isDirectory()) throw new Error(`Not a folder: ${String(repo)}`);
    const o = (opts || {}) as IndexRequest;
    const s = settings.get();
    /** Report indexing progress for this repository. */
    const onProgress = (message: string) => send(EVENTS.progress, { repo, message });
    /** Send an early view of the repository being indexed to the window: folders and files, then the graph before findings. */
    const onPartial = (index: CodeAtlasIndex, stage: 'files' | 'graph') => send(EVENTS.indexPartial, { repo, index, stage });
    // Everything goes through the store: an open is a sync (instant when nothing changed); Re-index is forced but keeps the
    // parse cache. The window then loads the stored parts itself (graph first, findings after), compressed.
    const res = await store.sync(repo, { workspaceMode: s.workspaceMode, ...ruleOpts(), onProgress, onPartial, lazy: true,
      ...(o.incremental && !o.sync ? { force: true, incremental: true } : {}) });
    const meta = res.meta || (res.index && res.index.meta) || ({} as CodeAtlasIndex['meta']);
    meta.openedAs = path.resolve(repo);
    roots.remember({ meta } as CodeAtlasIndex);
    roots.add(repo);
    settings.addRecent(path.resolve(repo));
    refreshMenu();
    setWatch(path.resolve(repo));
    return { changed: res.changed, reason: res.reason, why: res.why, meta };
  });
  handle(CHANNELS.indexPart, (repo: unknown, part: unknown) => {
    if (typeof repo !== 'string') return null;
    const p = String(part);
    const b = store.storedPart(repo, p === 'extra' ? 'extra' : /^chunk:\d{1,5}$/.test(p) ? p as `chunk:${number}` : 'outline');
    return b ? new Uint8Array(b.buffer, b.byteOffset, b.byteLength) : null;
  });

  handle(CHANNELS.loadCachedIndex, (repo: unknown) => {
    if (typeof repo !== 'string') return null;
    const index = store.loadIndex(repo);
    if (index) { roots.remember(index); roots.add(repo); }
    return index;
  });

  handle(CHANNELS.openIndexFile, async () => {
        const r = await openDialog({ title: 'Load index', properties: ['openFile'], filters: [{ name: 'Code Atlas index', extensions: ['json', 'gz'] }] });
    if (!r || r.canceled || !r.filePaths[0]) return null;
    const file = r.filePaths[0];
    const index = store.readIndexFile(file); // plain JSON or gzip (e.g. a prebuilt index from CI)
    if (!index) throw new Error(`Not a Code Atlas index: ${path.basename(file)}`);
    // Relative roots (portable indexes) are resolved against the index file.
    if (index.meta && index.meta.root && !path.isAbsolute(index.meta.root)) index.meta.root = path.resolve(path.dirname(file), index.meta.root);
    roots.remember(index);
    setWatch(null);
    return { path: file, index };
  });

  handle(CHANNELS.openProposalFiles, async () => {
        const r = await openDialog({ title: 'Load proposal', properties: ['openFile', 'multiSelections'], filters: [{ name: 'Proposal', extensions: ['json'] }] });
    if (!r || r.canceled) return [];
    return r.filePaths.map((p) => {
      try { return { path: p, data: JSON.parse(fs.readFileSync(p, 'utf8')) as unknown }; } catch (err) { return { path: p, error: (err as Error).message }; }
    });
  });

  handle(CHANNELS.saveJSON, async (defaultName: unknown, data: unknown) => {
        const r = await saveDialog({ title: 'Save JSON', defaultPath: typeof defaultName === 'string' ? defaultName : 'export.json', filters: [{ name: 'JSON', extensions: ['json'] }] });
    if (!r || r.canceled || !r.filePath) return null;
    fs.writeFileSync(r.filePath, JSON.stringify(data, null, 2));
    return r.filePath;
  });

  handle(CHANNELS.readSource, (root: unknown, rel: unknown, range: unknown) => {
    const { abs } = roots.resolve(String(root), String(rel || ''));
    if (fs.statSync(abs).size > 4 * 1024 * 1024) return { text: null, tooLarge: true };
    const buf = fs.readFileSync(abs);
    const text = buf.toString('utf8');
    const rg = range as { from?: number; to?: number } | undefined;
    if (!rg) return { text, hash: sha1(buf) };
    const lines = text.split(/\r?\n/);
    const a = Math.max(1, Number(rg.from) | 0), b = Math.min(lines.length, (Number(rg.to) | 0) || lines.length);
    return { text: lines.slice(a - 1, b).join('\n'), from: a, to: b, total: lines.length };
  });

  // Save from the editor: only inside the opened root, only text up to 4 MB, and only when the file
  // on disk is still the one the editor loaded (expectedHash) unless the user chose to overwrite.
  handle(CHANNELS.fileWrite, (root: unknown, rel: unknown, text: unknown, expectedHash: unknown) => {
    if (typeof text !== 'string') throw new Error('Nothing to save.');
    if (Buffer.byteLength(text) > 4 * 1024 * 1024) throw new Error('File too large to save from the editor (> 4 MB).');
    const r = String(rel || '');
    if (!r || r.split(/[\\/]/).includes('.git')) throw new Error('This file cannot be saved here.');
    const { abs } = roots.resolve(String(root), r);
    if (fs.existsSync(abs) && fs.statSync(abs).isDirectory()) throw new Error('That is a folder.');
    if (typeof expectedHash === 'string' && expectedHash) {
      const now = fs.existsSync(abs) ? sha1(fs.readFileSync(abs)) : '';
      if (now !== expectedHash) throw new Error('CONFLICT: the file changed on disk since it was opened.');
    }
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, text);
    return { hash: sha1(Buffer.from(text)) };
  });

  // Undo of a created file (applying a proposal): delete it only if it is still what was written.
  handle(CHANNELS.fileDelete, (root: unknown, rel: unknown, expectedHash: unknown) => {
    const r = String(rel || '');
    if (!r || r.split(/[\\/]/).includes('.git')) throw new Error('This file cannot be deleted here.');
    const { abs } = roots.resolve(String(root), r);
    if (!fs.existsSync(abs)) return;
    if (sha1(fs.readFileSync(abs)) !== String(expectedHash || '')) throw new Error('CONFLICT: the file changed since it was written.');
    fs.rmSync(abs);
  });

  // A proposal's code as file edits (nothing is written): diffs, before/after, new symbols.
  handle(CHANNELS.proposalEdits, (root: unknown, changes: unknown) => {
    const list = (Array.isArray(changes) ? changes : []) as CodeChange[];
    /** A file's text (null when missing, not a file or over 4 MB). */
    const read = (rel: string): string | null => {
      try { const { abs } = roots.resolve(String(root), rel); const st = fs.statSync(abs); if (!st.isFile() || st.size > 4 * 1024 * 1024) return null; return fs.readFileSync(abs, 'utf8'); } catch { return null; }
    };
    const { edits, outcomes } = computeEdits(list, read);
    for (const e of edits) roots.resolve(String(root), e.path); // refuses paths outside the repository
    return { outcomes, edits: edits.map((e) => ({ ...e, hash: e.original == null ? '' : sha1(Buffer.from(e.original)), writtenHash: sha1(Buffer.from(e.updated)), ...changeCounts(e.original, e.updated) })) };
  });

  /** The standards check of changed files against a base (git revision or AI snapshots), with the project's rule options. */
  const standardsOf = async (dir: string, base: Base) => {
    const o = ruleOpts();
    const list = await changedPairs(dir, base);
    const withAfter = list.map((p) => { const abs = path.join(dir, p.file); return { ...p, after: fs.existsSync(abs) && fs.statSync(abs).isFile() ? fs.readFileSync(abs, 'utf8') : null }; });
    return checkStandards(dir, withAfter, { extraDirs: o.rulesDirs, docs: o.docs });
  };
  handle(CHANNELS.proposalVerify, async (root: unknown, changes: unknown) => {
    const dir = repoDir(root);
    const list = (Array.isArray(changes) ? changes : []) as CodeChange[];
    /** A file's text inside the repository (null when missing, not a file or over 4 MB). */
    const read = (rel: string): string | null => {
      try { const { abs } = roots.resolve(String(root), rel); const st = fs.statSync(abs); if (!st.isFile() || st.size > 4 * 1024 * 1024) return null; return fs.readFileSync(abs, 'utf8'); } catch { return null; }
    };
    const { edits, outcomes } = computeEdits(list, read);
    for (const e of edits) roots.resolve(String(root), e.path); // refuses paths outside the repository
    const o = ruleOpts();
    const r = await checkStandards(dir, edits.map((e) => ({ file: e.path, before: e.original, after: e.updated })), { extraDirs: o.rulesDirs, docs: o.docs });
    const byFile = new Map(edits.map((e) => [e.path, e.changes]));
    // Several changes in one file: blame the ones whose code has the flagged line (else all of them).
    const flat = (t: string) => t.replace(/\s+/g, ' ').trim();
    const codeOf = new Map(list.map((c) => [c.id, flat([c.code && c.code.diff, c.code && c.code.after, c.code && c.code.before].filter(Boolean).join('\n'))]));
    /** The changes a finding comes from: those of its file whose code has the flagged line, else all of that file's. */
    const blame = (f: { file: string; text?: string }) => {
      const ids = byFile.get(f.file) || [];
      const line = flat((f.text || '').split('\n')[0]);
      const hit = line ? ids.filter((id) => (codeOf.get(id) || '').includes(line)) : [];
      return hit.length ? hit : ids;
    };
    return { ...r, findings: r.findings.map((f) => ({ ...f, changes: blame(f) })), outcomes };
  });
  handle(CHANNELS.standardsCheck, (root: unknown, base: unknown, chat: unknown) => {
    const dir = repoDir(root);
    const l = liveOf(chat || null);
    return standardsOf(dir, base === 'ai' && l ? { snapshots: l.session.outDir } : { git: 'HEAD' });
  });

  /** Plan test jobs for files in every repository behind a root key. */
  const planAll = (root: string, files: TestFile[]) => {
    const jobs: (PlannedJob & { _job: ReturnType<typeof planTests>[number]; _repo: string })[] = [];
    for (const [repoRoot, list] of roots.group(root, files)) {
      for (const j of planTests(repoRoot, list, settings.get())) {
        jobs.push({ cwd: path.relative(repoRoot, j.cwd) || '.', framework: j.framework, display: j.display, files: j.files, error: j.error, _job: j, _repo: repoRoot });
      }
    }
    return jobs;
  };

  handle(CHANNELS.planTests, (root: unknown, files: unknown) =>
    planAll(String(root), Array.isArray(files) ? files as TestFile[] : []).map(({ _job, _repo, ...rest }) => rest));

  handle(CHANNELS.runTests, (root: unknown, files: unknown) => {
    const planned = planAll(String(root), Array.isArray(files) ? files as TestFile[] : []);
    const runId = ++runSeq;
    /** Send a test-run event to the clients. */
    const ev = (e: TestEvent) => send(EVENTS.testEvent, e);
    const ctl = runJobs(planned.map((p) => p._job), {
      onStart: (i, j) => ev({ runId, type: 'start', job: i, display: j.display, cwd: planned[i].cwd }),
      onOutput: (i, stream, chunk) => ev({ runId, type: 'output', job: i, stream, chunk }),
      onJobDone: (i, res) => ev({ runId, type: 'jobDone', job: i, exitCode: res.exitCode, durationMs: res.durationMs }),
    });
    runs.set(runId, ctl);
    void ctl.done.then((results) => {
      runs.delete(runId);
      ev({ runId, type: 'done', results: results.map((r) => ({ index: r.index, exitCode: r.exitCode })) });
    });
    return { runId, jobs: planned.map(({ _job, _repo, ...rest }) => rest) };
  });

  handle(CHANNELS.cancelTests, (runId: unknown) => {
    const ctl = runs.get(Number(runId));
    if (ctl) ctl.cancel();
    return !!ctl;
  });

  handle(CHANNELS.openInEditor, async (root: unknown, rel: unknown, line: unknown) => {
    const { abs } = roots.resolve(String(root), String(rel || ''));
    const editor = (settings.get().editorCommand || '').trim();
    if (editor) {
      const ok = await new Promise<boolean>((resolve) => {
        execFile(editor, ['-g', `${abs}:${Number(line) || 1}`], { windowsHide: true }, (err) => resolve(!err));
      });
      if (ok) return 'editor';
    }
    const err = (host.openPath ? await host.openPath(abs) : 'Opening files is not available here.');
    if (err) throw new Error(err);
    return 'system';
  });

  handle(CHANNELS.listWorkspaces, () => workspaces.list());

  handle(CHANNELS.openWorkspace, async (name: unknown, opts: unknown) => {
    const n = String(name);
    const o = (opts || {}) as { sync?: boolean };
    let index = o.sync ? null : workspaces.loadWorkspaceIndex(n);
    if (!index) {
      const res = await workspaces.buildWorkspace(n, { sync: !!o.sync, ...ruleOpts(), onProgress: (m) => send(EVENTS.progress, { repo: n, message: m }) });
      index = res.index;
    }
    const key = `workspace:${n}`;
    index.meta.root = index.meta.roots ? key : index.meta.root;
    roots.remember(index, key);
    setWatch(null);
    return index;
  });

  const terms = new Map<number, TerminalSession>();

  // ---- AI provider token + OpenWiki CLI
  /** The environment for AI child processes (provider, model, token); the token goes only into env. */
  const aiEnv = () => { const s = settings.get(); return ow.aiEnv({ provider: s.aiProvider, model: s.aiModel, baseUrl: s.aiBaseUrl }, secrets.get('aiToken')); };
  /** Remove the AI token from text before it reaches a client. */
  const redact = (t: string) => ow.redact(t, [secrets.get('aiToken')]);

  handle(CHANNELS.setAiToken, (token: unknown) => {
    secrets.set('aiToken', typeof token === 'string' ? token.trim() : '');
    return secrets.has('aiToken');
  });

  handle(CHANNELS.openwikiStatus, async (refresh: unknown) => {
    const c = await ow.resolveCommand(!!refresh);
    return c ? { available: true, via: c.via, node: c.node, configDir: ow.configDir() } : { available: false, error: ow.MISSING, configDir: ow.configDir() };
  });

  /** Directory an OpenWiki command runs in: the repository owning `root` (workspace → first repo). */
  const repoDir = (root: unknown): string => {
    if (typeof root === 'string' && root) { try { return roots.repoFor(root); } catch { /* fall through */ } }
    return os.homedir();
  };

  handle(CHANNELS.wikiRun, async (root: unknown, action: unknown, arg: unknown) => {
    const act = String(action);
    // Only browsing the wiki as a site uses the OpenWiki program; generate / update / ask run on the
    // AI engine with OpenWiki's tools, and workspaces are written by the app.
    if (act !== 'visualize') throw new Error(`"${act}" runs on the AI assistant now, not the wiki program.`);
    void arg;
    const cmd = await ow.command(['visualize']);
    const t = createSession({
      cwd: repoDir(root), cols: 110, rows: 28, command: cmd, env: aiEnv(), title: 'wiki site',
      onData: (data) => send(EVENTS.termData, { id: t.id, data: redact(data) }),
      onExit: (code) => { terms.delete(t.id); send(EVENTS.termExit, { id: t.id, code }); },
    });
    terms.set(t.id, t);
    return { id: t.id, backend: t.backend, shell: path.basename(cmd.file), cwd: t.cwd, title: t.title };
  });

  // Workspaces are kept in the wiki registry by the app itself (same format and rules as `openwiki link`).
  handle(CHANNELS.wikiWorkspace, async (root: unknown, sub: unknown, name: unknown) => {
    const sc = String(sub);
    if (!['use', 'current', 'clear'].includes(sc)) throw new Error(`Unknown workspace command ${sc}`);
    try {
      if (sc === 'current') {
        const reg = ow.readRegistry();
        const w = ow.wikiFor(reg, repoDir(root));
        const a = w && reg.active.find((x) => x.wiki === w.id);
        const ws = a && reg.workspaces.find((x) => x.id === a.workspace);
        return { code: 0, output: ws ? `Active workspace: ${ws.name}` : 'No active workspace' };
      }
      const out = ow.setActiveWorkspace(repoDir(root), sc === 'use' && typeof name === 'string' ? name : null);
      refreshMenu();
      return { code: 0, output: out };
    } catch (e) { return { code: 1, output: (e as Error).message }; }
  });
  handle(CHANNELS.wikiLink, (name: unknown, roots: unknown) => {
    ow.linkWorkspace(String(name || ''), Array.isArray(roots) ? roots.map(String) : []);
    refreshMenu();
    return workspaces.list();
  });
  handle(CHANNELS.wikiUnlink, (name: unknown) => { ow.unlinkWorkspace(String(name || '')); refreshMenu(); return workspaces.list(); });
  handle(CHANNELS.wikiCandidates, (root: unknown) => ow.candidateRepositories(typeof root === 'string' && root && !root.startsWith('workspace:') ? repoDir(root) : ''));

  /** A repository folder for the wiki and docs channels (no workspaces). */
  const repoOnly = (root: unknown): string => { if (typeof root !== 'string' || !root || root.startsWith('workspace:')) throw new Error('Open a repository first.'); return repoDir(root); };
  handle(CHANNELS.wikiBrief, (root: unknown) => ow.readBrief(repoOnly(root)));
  handle(CHANNELS.wikiBriefWrite, (root: unknown, mode: unknown) => ow.writeBrief(repoOnly(root), mode === 'reset' ? 'reset' : 'create'));
  handle(CHANNELS.behaviourStatus, (root: unknown) => ow.behaviourStatus(repoOnly(root)));
  handle(CHANNELS.aiContextStatus, (root: unknown) => ow.aiContextStatus(repoOnly(root)));
  handle(CHANNELS.aiContextWrite, (root: unknown) => ow.writeAiContext(repoOnly(root)));
  handle(CHANNELS.docsForChanges, (root: unknown, files: unknown) => ow.docsForChanges(repoOnly(root), Array.isArray(files) ? files.map(String).slice(0, 500) : []));
  handle(CHANNELS.wikiStatus, (root: unknown) => (typeof root === 'string' && root && !root.startsWith('workspace:') ? ow.wikiStatus(repoDir(root)) : { exists: false, pages: 0, stale: [], sources: 0 }));
  handle(CHANNELS.wikiPages, (root: unknown, rel: unknown) => {
    const r = roots.resolve(String(root), typeof rel === 'string' && rel ? rel : '.');
    // Nearest folder with an openwiki/ (sub-projects of a folder workspace have their own).
    let base = r.abs;
    try { if (!fs.statSync(base).isDirectory()) base = path.dirname(base); } catch { base = path.dirname(base); }
    while (!ow.hasWiki(base) && base !== r.repoRoot && base.startsWith(r.repoRoot)) base = path.dirname(base);
    if (!ow.hasWiki(base)) return [];
    const inner = path.relative(base, r.abs).split(path.sep).join('/');
    const pages = ow.wikiPages(base);
    const prefix = [r.prefix, path.relative(r.repoRoot, base).split(path.sep).join('/')].filter(Boolean).join('/');
    return (inner ? ow.pagesFor(pages, inner) : pages).slice(0, 50).map((p) => ({ page: (prefix ? prefix + '/' : '') + p.page, title: p.title, summary: p.summary }));
  });

  handle(CHANNELS.listDir, async (root: unknown, rel: unknown) => {
    const all = roots.list(String(root), typeof rel === 'string' ? rel : '');
    const v = visibility();
    const entries = v.showHidden ? all : all.filter((e) => !isHiddenName(e.name));
    // Hide (or mark) what .gitignore and the other ignore files list, resolved in the repository that owns `rel`.
    try {
      const r = roots.resolve(String(root), (typeof rel === 'string' && rel) || '.');
      /** The path of a listed entry relative to the repository. */
      const inner = (e: DirEntry) => (r.rel && r.rel !== '.' ? `${r.rel.replace(/\/+$/, '')}/${e.name}` : e.name);
      const ignored = await ignoredPaths(r.repoRoot, entries.map((e) => ({ rel: inner(e), dir: e.dir })));
      const other = v.hideOtherIgnored ? new OtherIgnores(r.repoRoot, v.ignoreFiles.length ? v.ignoreFiles : DEFAULT_IGNORE_FILES) : null;
      return entries
        .filter((e) => !(other && other.ignores(inner(e), e.dir)))
        .filter((e) => !(v.hideGitIgnored && ignored.has(inner(e))))
        .map((e) => (ignored.has(inner(e)) ? { ...e, ignored: true } : e));
    } catch { return entries; }
  });

  // ---- AI agent (one session at a time): the built-in agent, or a local CLI over ACP
  let aiSeq = 0;
  /** A session on the engine chosen in Settings (Claude Code / Gemini CLI / OpenCode use their own login). */
  const makeSession = async (o: { cwd: string; mode: PiMode; workspace?: string; outDir: string; model?: string; onEvent: (e: AiEvent) => void }): Promise<AgentSession> => {
    const s = settings.get();
    const base = path.join(userData(), 'ai');
    // OpenWiki's own tools (wiki search / read, page-job lifecycle) for every engine; no OpenWiki model needed.
    const ow = await openwikiTools(base).catch(() => null);
    const extraEnv = openwikiEnv(ow), extraTools = openwikiToolNames(ow, o.mode);
    if (s.aiEngine === 'claude' || s.aiEngine === 'gemini' || s.aiEngine === 'opencode') return new AcpSession({ engine: s.aiEngine, cwd: o.cwd, mode: o.mode, workspace: o.workspace, outDir: o.outDir, model: o.model || s.aiModel || undefined, onEvent: o.onEvent, redact, extraEnv });
    // pi CLI: pi's own login and models (~/.pi), nothing from Code Atlas.
    if (s.aiEngine === 'pi-cli') return new PiSession({ cwd: o.cwd, mode: o.mode, workspace: o.workspace, outDir: o.outDir, agentDir: path.join(base, 'pi-agent'), ai: {}, token: null, redact, onEvent: o.onEvent, extraEnv, extraTools });
    return new PiSession({ cwd: o.cwd, mode: o.mode, workspace: o.workspace, outDir: o.outDir, agentDir: path.join(base, 'pi-agent'),
      ai: { provider: s.aiProvider, model: s.aiModel, baseUrl: s.aiBaseUrl }, token: secrets.get('aiToken'), redact, onEvent: o.onEvent, extraEnv, extraTools });
  };
  handle(CHANNELS.aiEngines, () => detectEngines());
  // One live agent session per chat; every chat is recorded to disk (chats.ts) as it happens.
  interface LiveChat { session: AgentSession; id: number; root: string; primed: boolean; history: ChatEntry[]; text: string; tools: Map<string, { name: string; args: string }> }
  const live = new Map<string, LiveChat>();
  let lastChat: string | null = null;
  /** Where each chat is in the loop (src/shared/session.ts), moved by its events and by explicit user actions. */
  const sessionStates = new Map<string, SessionState>();
  /** Store a chat's new state and tell the clients. */
  const putSession = (s: SessionState) => { sessionStates.set(s.chat, s); send(EVENTS.aiSession, s); };
  /** The folder for chats, sessions and model lists. */
  const aiBase = () => path.join(userData(), 'ai');
  /** Append entries to a saved chat; a failed write never breaks the chat. */
  const record = (root: string, chat: string, entries: Omit<ChatEntry, 'at'>[]) => { try { appendChat(aiBase(), root, chat, entries); } catch { /* history is best effort */ } };
  /** The chat an AI call targets: the given one, else the last started. */
  const chatOf = (chat: unknown): string | null => (typeof chat === 'string' && chat ? chat : lastChat);
  /** The live session of a chat. */
  const liveOf = (chat: unknown): LiveChat | undefined => { const c = chatOf(chat); return c ? live.get(c) : undefined; };
  handle(CHANNELS.aiStart, async (root: unknown, mode: unknown, chat: unknown, model: unknown, reason: unknown) => {
    const key = String(root || '');
    const chatId = typeof chat === 'string' && /^[a-z0-9-]{6,64}$/i.test(chat) ? chat : newChatId();
    const prev = live.get(chatId);
    if (prev) { prev.session.stop(); live.delete(chatId); }
    const m = mode === 'auto' ? 'auto' : 'plan';
    const workspace = key.startsWith('workspace:') ? key.slice('workspace:'.length) : undefined;
    // An agent runs only in an opened (indexed) repository or workspace, never in a fallback folder.
    const cwd = roots.repoFor(key);
    const id = ++aiSeq;
    const s = settings.get();
    const base = aiBase();
    fs.mkdirSync(base, { recursive: true });
    const outDir = fs.mkdtempSync(path.join(base, `session-${id}-`));
    /** Send an AI event for this session and chat to the clients, and move the chat's session state on it. */
    const emit = (event: unknown) => {
      send(EVENTS.aiEvent, { session: id, chat: chatId, event });
      const cur = sessionStates.get(chatId);
      if (cur) { const next = reduceSession(cur, event as AiEventIpc); if (next !== cur) putSession(next); }
    };
    // The chat's session state: new, or the same chat in the mode the user (or their setting) chose.
    { const cur = sessionStates.get(chatId); putSession(cur ? { ...switchMode(cur, m, reason === 'setting' ? 'setting' : 'user'), busy: false } : newSession(chatId, key, m)); }
    const shown = new Set<string>();
    const engineLabel = s.aiEngine && s.aiEngine !== 'pi' && ENGINE_LABELS[s.aiEngine] ? ENGINE_LABELS[s.aiEngine] : undefined;
    const wantModel = typeof model === 'string' && model ? model : s.aiModel || undefined;
    const entry: LiveChat = { session: null as unknown as AgentSession, id, root: key, primed: false, history: loadChat(base, key, chatId), text: '', tools: new Map() };
    const session: AgentSession = await makeSession({
      cwd, mode: m, workspace, outDir, model: wantModel,
      onEvent: (e: AiEvent) => {
        // a settled turn is sent after the proposals it produced (in Plan mode they wait for it)
        if (e.type !== 'settled') emit(e);
        // History: final assistant text, tool calls, errors.
        if (e.type === 'text') entry.text += e.delta;
        if (e.type === 'message_end') { const t = (e.text || entry.text).trim(); entry.text = ''; if (t) record(key, chatId, [{ t: 'assistant', text: t }]); }
        if (e.type === 'tool_start') entry.tools.set(e.id, { name: e.name, args: JSON.stringify(e.args ?? {}).slice(0, 400) });
        if (e.type === 'tool_end') { const t = entry.tools.get(e.id); record(key, chatId, [{ t: 'tool', name: e.name, args: t ? t.args : '', ok: !e.isError, text: e.text.slice(0, 600) }]); }
        if (e.type === 'error') record(key, chatId, [{ t: 'error', text: e.message }]);
        // New proposals (any engine: the tool writes them to the session folder).
        // New proposals (any engine: the tool writes them to the session folder). In Plan mode they are shown once the planning turn settles.
        if ((e.type === 'tool_end' && !e.isError && e.name === 'atlas_propose' && session.mode !== 'plan') || e.type === 'settled') {
          for (const hit of session.proposals()) if (hit.data && !shown.has(hit.file)) {
            shown.add(hit.file);
            emit({ type: 'proposal', data: hit.data, file: hit.file });
            record(key, chatId, [{ t: 'proposal', text: String((hit.data as { title?: string }).title || 'proposal') }]);
          }
        }
        if (e.type === 'settled') emit(e);
        if (e.type === 'tool_end' && !e.isError && e.name === 'atlas_propose_links') emit({ type: 'links', links: session.links() });
        if (e.type === 'settled' && session.mode === 'auto') {
          const changes = session.changes();
          emit({ type: 'changes', changes });
          if (changes.length) record(key, chatId, [{ t: 'changes', text: changes.map((c) => c.file).join(', ') }]);
          const sync = settings.get().docsSync;
          if (sync !== 'off' && !e.aborted) {
            void checkChanges(cwd, { snapshots: outDir }).then((result) => { if (result.items.length) emit({ type: 'docs', result, autofix: sync === 'autofix' }); }).catch(() => undefined);
          }
          // Wiki pages and behaviour docs that cite the changed files.
          const wsync = settings.get().wikiSync;
          if (wsync !== 'off' && !e.aborted && changes.length && !workspace) {
            try {
              const files = changes.map((c) => c.file).filter((f) => !f.startsWith('openwiki/'));
              const d = ow.docsForChanges(cwd, files);
              if (d.pages.length || d.behaviour.length) {
                emit({ type: 'wiki', ...d, files, autofix: wsync === 'autofix' });
                record(key, chatId, [{ t: 'standards', text: `Docs citing the changes: ${[...d.behaviour.map((x) => x.doc), ...d.pages.map((x) => x.page)].slice(0, 8).join(', ')}` }]);
              }
            } catch { /* no wiki */ }
          }
          // Standards: the rule findings this session's edits added (vs the files before the session).
          const std = settings.get().standardsAfterAi;
          if (std !== 'off' && !e.aborted && changes.length) {
            void standardsOf(cwd, { snapshots: outDir }).then((result) => {
              emit({ type: 'standards', result, autofix: std === 'autofix' });
              record(key, chatId, [{ t: 'standards', text: result.findings.length ? `${result.findings.length} new finding(s) against the standards: ${[...new Set(result.findings.map((f) => f.rule))].join(', ')}` : `Standards check passed (${result.files} file(s))` }]);
            }).catch(() => undefined);
          }
        }
        if (e.type === 'status' && e.state === 'exited' && live.get(chatId) === entry) live.delete(chatId);
      },
    });
    entry.session = session;
    live.set(chatId, entry);
    lastChat = chatId;
    await session.start();
    if (wantModel) { try { const ml = await session.models(); if (ml.current !== wantModel && ml.models.some((x) => x.id === wantModel)) await session.setModel(wantModel); } catch { /* optional */ } }
    record(key, chatId, [{ t: 'meta', mode: m, engine: engineLabel || 'Built-in assistant', model: wantModel, root: key }]);
    return { id, mode: m, cwd, workspace, engine: engineLabel, chat: chatId };
  });
  /** The running session of a chat, or an error asking to start the agent. */
  const needAi = (chat?: unknown): LiveChat => { const l = liveOf(chat); if (!l || !l.session.running) throw new Error('Start the agent first.'); return l; };
  handle(CHANNELS.aiPrompt, (text: unknown, chat: unknown, display: unknown, opts: unknown) => {
    const l = needAi(chat);
    const c = chatOf(chat)!;
    const st = sessionStates.get(c);
    if (st) putSession(beginSession(st, { understood: !!(opts && (opts as { understood?: boolean }).understood) }));
    record(l.root, c, [{ t: 'user', text: String(display || text || '').slice(0, 4000) }]);
    // An agent that starts on an older chat gets the earlier conversation once.
    const prefix = !l.primed ? chatContext(l.history) : '';
    l.primed = true;
    l.session.prompt(prefix + String(text || ''));
  });
  handle(CHANNELS.aiSessions, (root: unknown) => [...sessionStates.values()].filter((s) => !root || s.root === String(root)));
  handle(CHANNELS.aiSessionSet, (chat: unknown, stage: unknown, note: unknown, waiting: unknown) => {
    const c = String(chat || '');
    const cur = sessionStates.get(c);
    if (!cur || !(STAGE_IDS as readonly string[]).includes(String(stage))) return null;
    const next = setSessionStage(cur, stage as Stage, String(note || ''), !!waiting);
    putSession(next);
    return next;
  });
  handle(CHANNELS.aiAbort, (chat: unknown) => { const l = liveOf(chat); if (l) l.session.abort(); });
  handle(CHANNELS.aiStop, (chat: unknown) => {
    if (typeof chat === 'string' && chat) { const l = live.get(chat); if (l) { l.session.stop(); live.delete(chat); } return; }
    for (const l of live.values()) l.session.stop();
    live.clear();
  });
  handle(CHANNELS.aiChanges, (chat: unknown) => { const l = liveOf(chat); return l ? l.session.changes() : []; });
  handle(CHANNELS.aiChats, (root: unknown) => listChats(aiBase(), String(root || '')).map((c) => ({ ...c, live: live.has(c.id), busy: false })));
  handle(CHANNELS.aiChatLoad, (root: unknown, chat: unknown) => loadChat(aiBase(), String(root || ''), String(chat || '')));
  handle(CHANNELS.aiChatDelete, (root: unknown, chat: unknown) => { const c = String(chat || ''); const l = live.get(c); if (l) { l.session.stop(); live.delete(c); } deleteChat(aiBase(), String(root || ''), c); });
  handle(CHANNELS.aiChatRename, (root: unknown, chat: unknown, title: unknown) => { record(String(root || ''), String(chat || ''), [{ t: 'meta', title: String(title || '').slice(0, 120) }]); });
  handle(CHANNELS.aiModels, async (chat: unknown) => {
    const l = liveOf(chat);
    if (!l) return { models: [], current: settings.get().aiModel || undefined };
    const ml = await l.session.models().catch(() => ({ models: [] as { id: string; label: string }[], current: undefined as string | undefined }));
    if (ml.models.length) { try { fs.writeFileSync(path.join(aiBase(), `models-${settings.get().aiEngine || 'pi'}.json`), JSON.stringify(ml.models)); } catch { /* cache only */ } }
    return ml;
  });
  handle(CHANNELS.aiSetModel, async (model: unknown, chat: unknown) => {
    const l = needAi(chat);
    await l.session.setModel(String(model || ''));
    record(l.root, chatOf(chat)!, [{ t: 'meta', model: String(model || '') }]);
  });
  handle(CHANNELS.aiKnownModels, (engine: unknown) => { try { return JSON.parse(fs.readFileSync(path.join(aiBase(), `models-${String(engine || 'pi').replace(/[^a-z-]/g, '')}.json`), 'utf8')); } catch { return []; } });
  /** One short, read-only assistant session (in `dir`, default the repository); resolves with its text and output folder when the model settles (or fails after 3 minutes). `timeoutMs` (default 3 minutes) bounds the session. */
  const querySession = (root: unknown, prompt: string, dir?: string, timeoutMs = 180000): Promise<{ text: string; outDir: string }> => new Promise((resolve, reject) => {
    const cwd = dir || repoDir(root);
    const base = path.join(userData(), 'ai');
    fs.mkdirSync(base, { recursive: true });
    const outDir = fs.mkdtempSync(path.join(base, 'query-'));
    let text = '';
    let done = false;
    let session: AgentSession | null = null;
    /** End the query session once, with or without an error. */
    const finish = (err?: Error) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (session) session.stop();
      if (err) reject(err); else resolve({ text, outDir });
    };
    const timer = setTimeout(() => finish(new Error('The assistant took too long. Try a shorter description.')), timeoutMs);
    makeSession({
      cwd, mode: 'query', outDir,
      onEvent: (e: AiEvent) => {
        if (e.type === 'text') text += e.delta;
        if (e.type === 'error') finish(new Error(e.message));
        if (e.type === 'settled') finish();
        if (e.type === 'status' && e.state === 'exited') finish(new Error('The assistant stopped before answering.'));
      },
    }).then((made) => { session = made; if (done) { made.stop(); return; } return made.start().then(() => made.prompt(prompt)); }).catch((e: Error) => finish(e));
  });
  /** The draft text of a query submission. */
  const draftText = (q: unknown): string => {
    const d = (q || {}) as Record<string, string | undefined>;
    return d.rule ? `Rule (YAML):\n${d.rule}` : `Pattern${d.lang ? ` (${d.lang})` : ''}: ${d.pattern || ''}${d.rewrite ? `\nRewrite: ${d.rewrite}` : ''}`;
  };
  handle(CHANNELS.queryAsk, async (root: unknown, description: unknown, current: unknown) => {
    const follow = current && (((current as Record<string, unknown>).pattern as string) || ((current as Record<string, unknown>).rule as string)) ? `\n\nThe user is refining this existing query:\n${draftText(current)}\nApply their follow-up to it.` : '';
    const prompt = `Write a structural code query for this request, then submit it with atlas_submit_query.\n\nRequest: ${String(description || '').slice(0, 2000)}${follow}\n\nUse an ast-grep pattern (kind "pattern", with lang) for simple shapes, a YAML rule (kind "rule", with id, language, severity, message, rule, optional fix) for anything needing context (inside / has / not / all / any), a rule for "warn" or "flag" style requests, and a rewrite for "replace / change" requests. Check it with atlas_test_rule on a small snippet or atlas_grep on the repository first. Submit once; the explanation is 1-2 plain sentences. Do not edit files.`;
    const { outDir } = await querySession(root, prompt);
    try {
      return JSON.parse(fs.readFileSync(path.join(outDir, 'query.json'), 'utf8'));
    } catch { throw new Error('The assistant did not produce a working query. Try describing it with an example of the code you mean.'); }
  });
  handle(CHANNELS.queryExplain, async (root: unknown, query: unknown) => {
    const { text } = await querySession(root, `Explain in 2-4 plain sentences, for a developer who does not know the pattern syntax, what this structural query matches and what it would change. Do not call atlas_submit_query and do not edit anything.\n\n${draftText(query)}`);
    return text.trim() || 'No explanation was produced.';
  });
  handle(CHANNELS.ruleSave, (root: unknown, query: unknown, id: unknown) => {
    const q = (query || {}) as Record<string, string | undefined>;
    const rf = ruleFile({ kind: q.rule ? 'rule' : 'pattern', lang: q.lang, pattern: q.pattern, rule: q.rule, rewrite: q.rewrite, explanation: q.explanation } as QuerySubmission, String(id || ''));
    return saveRule(repoDir(root), rf.id, rf.yaml);
  });
  // ---- rule set of a project (default / project / built-in rules, overrides, disables)
  /** The project folder a rules call works on: `project` when it is the repository or inside it, else the repository. */
  const projectDir = (root: unknown, project: unknown): string => {
    const repos = roots.repos(String(root)).map((r) => path.resolve(r.root));
    const want = typeof project === 'string' && project ? path.resolve(project) : repos[0];
    if (!repos.some((r) => want === r || want.startsWith(r + path.sep))) throw new Error('That folder is not part of the open repository.');
    if (!fs.existsSync(want) || !fs.statSync(want).isDirectory()) throw new Error(`Not a folder: ${want}`);
    return want;
  };
  /** The projects of a key as { path, root }: the repositories plus the sub-projects of a folder workspace. */
  const projectsOf = (root: unknown): { path: string; root: string }[] => {
    const out = roots.repos(String(root)).map((r) => ({ path: r.prefix || '.', root: path.resolve(r.root) }));
    for (const p of roots.projectsOf(String(root))) if (!out.some((o) => o.root === p.root)) out.push(p);
    return out;
  };
  // ---- source control (system git; every op validates its paths and runs without a shell)
  handle(CHANNELS.gitOp, async (root: unknown, project: unknown, op: unknown, args: unknown) => {
    const dir = projectDir(root, project);
    const a = (args || {}) as Record<string, unknown>;
    /** A string argument of the git operation ('' when absent). */
    const str = (k: string) => String(a[k] ?? '');
    switch (op) {
      case 'status': return gitSvc.status(dir);
      case 'stage': return gitSvc.stage(dir, a.paths);
      case 'stageAll': return gitSvc.stageAll(dir);
      case 'unstage': return gitSvc.unstage(dir, a.paths);
      case 'unstageAll': return gitSvc.unstageAll(dir);
      case 'discard': return gitSvc.discard(dir, a.paths);
      case 'commit': return gitSvc.commit(dir, str('message'), { all: !!a.all });
      case 'branches': return gitSvc.branches(dir);
      case 'checkout': return gitSvc.checkout(dir, str('name'));
      case 'createBranch': return gitSvc.createBranch(dir, str('name'));
      case 'fetch': return gitSvc.fetchAll(dir);
      case 'pull': return gitSvc.pull(dir);
      case 'push': return gitSvc.push(dir);
      case 'show': return gitSvc.show(dir, str('path'), a.rev ? str('rev') : 'HEAD');
      case 'log': return gitSvc.log(dir, { file: a.path ? str('path') : undefined, limit: Number(a.limit) || 50 });
      case 'commitFile': return gitSvc.commitFile(dir, str('sha'), str('path'));
      case 'lineMarks': return gitSvc.lineMarks(dir, str('path'));
      default: throw new Error(`Unknown git operation: ${String(op)}`);
    }
  });
  handle(CHANNELS.rulesList, (root: unknown, project: unknown) => {
    const dir = projectDir(root, project);
    const o = ruleOpts();
    const cfg = ruleset.loadRuleConfig(dir);
    return { project: dir, projects: projectsOf(root), rules: ruleset.listRules(dir, o.rulesDirs, o.docs), configFile: ruleset.RULES_CONFIG, errors: cfg.errors || [], commitMessage: cfg.commitMessage };
  });
  handle(CHANNELS.ruleCustomize, (root: unknown, project: unknown, id: unknown) => { const o = ruleOpts(); return ruleset.customizeRule(projectDir(root, project), String(id), o.rulesDirs, o.docs); });
  handle(CHANNELS.ruleWrite, async (root: unknown, project: unknown, id: unknown, yaml: unknown) => {
    const dir = projectDir(root, project);
    const text = String(yaml || '');
    ruleset.checkRuleYaml(text);
    const own = ruleset.selfTest(text);
    if (own.length) throw new Error(`The rule fails its own examples: ${own.join(' ')}`);
    const check = await validateQuery(dir, { kind: 'rule', rule: text, explanation: 'rule edit' });
    if (!check.ok) throw new Error(`The rule does not run: ${check.error}`);
    return ruleset.writeProjectRule(dir, String(id), text);
  });
  handle(CHANNELS.ruleDelete, (root: unknown, project: unknown, id: unknown) => ruleset.deleteProjectRule(projectDir(root, project), String(id)));
  handle(CHANNELS.ruleConfigSet, (root: unknown, project: unknown, change: unknown) => {
    const c = (change || {}) as { id?: unknown; disabled?: unknown; severity?: unknown };
    if (typeof c.id !== 'string' || !c.id) throw new Error('rule id required');
    ruleset.setRuleConfig(projectDir(root, project), { id: c.id, disabled: typeof c.disabled === 'boolean' ? c.disabled : undefined,
      severity: c.severity === null ? null : typeof c.severity === 'string' ? c.severity as ruleset.Severity : undefined });
  });
  // ---- discovery of rules and limits (suggestions; writes only on adopt)
  /** Where discovery remembers skipped suggestions (user data, never the repository). */
  const discoverState = () => path.join(userData(), 'state');
  /** The stored index of the repository that holds a project folder (in a workspace, that project's own repository). */
  const indexFor = (root: unknown, dir: string) => {
    const own = roots.repos(String(root)).map((r) => path.resolve(r.root)).sort((a, b) => b.length - a.length).find((r) => dir === r || dir.startsWith(r + path.sep));
    return store.loadIndex(own || repoDir(root));
  };
  handle(CHANNELS.discoverRun, (root: unknown, project: unknown) => {
    const dir = projectDir(root, project);
    const index = indexFor(root, dir);
    if (!index) throw new Error('Index the repository first.');
    return discovery.discoverAll(dir, index, { stateDir: discoverState() });
  });
  handle(CHANNELS.discoverAdopt, (root: unknown, project: unknown, ids: unknown, choices: unknown) => {
    if (!Array.isArray(ids)) throw new Error('ids must be a list');
    return discovery.adopt(projectDir(root, project), ids.map(String), (choices && typeof choices === 'object' ? choices : {}) as Record<string, { severity?: string; newCodeOnly?: boolean }>);
  });
  handle(CHANNELS.discoverAsk, async (root: unknown, project: unknown, focus: unknown) => {
    const dir = projectDir(root, project);
    const index = indexFor(root, dir);
    if (!index) throw new Error('Index the repository first.');
    const f = typeof focus === 'string' && focus.trim() ? focus.trim().slice(0, 1500) : '';
    const prompt = 'Find rules this codebase should be checked by, write them as ast-grep rules, and submit them with atlas_submit_rules. Do not edit files.\n\n' +
      '1. Call atlas_discover: the stack, conventions, and the rules the docs state that nothing checks yet ("statement" entries, with file and line).\n' +
      '2. For each stated rule that code can check, write a rule. Put the doc file and line in cites and say in note where it comes from.\n' +
      '3. Call atlas_history: when the same kind of mistake was fixed more than once, write a rule that flags it (examples.bad from the removed code, examples.good from the added code).\n' +
      '4. For the frameworks in the stack, add at most 3 well-known best-practice rules that no existing rule (atlas_rules) covers.\n\n' +
      'Every rule: id starting with "project-", language, severity, message, note (why, and where it comes from), rule, metadata: { codeatlas: { kind: finding, category: project } }, examples.bad and examples.good (small, realistic). Test each with atlas_test_rule before submitting. Prefer few precise rules over many noisy ones; mark newCodeOnly: true when the codebase already breaks a rule in many places. Submit them together; fix and resubmit the rejected ones.' +
      (f ? `\n\nFocus on this: ${f}` : '');
    const { outDir } = await querySession(root, prompt, dir, 600000);
    const cands = aiCandidates(outDir);
    discovery.setAiCandidates(dir, cands);
    return discovery.discoverAll(dir, index, { stateDir: discoverState() });
  });
  handle(CHANNELS.baselineWrite, (root: unknown, project: unknown, rules: unknown) => {
    const dir = projectDir(root, project);
    const index = indexFor(root, dir);
    if (!index) throw new Error('Index the repository first.');
    return writeBaseline(dir, index, Array.isArray(rules) ? rules.map(String) : null);
  });
  handle(CHANNELS.testsReport, (root: unknown) => {
    const dir = repoDir(root);
    const index = store.loadIndex(dir);
    if (!index) throw new Error('Index the repository first.');
    return testReport(dir, index);
  });
  handle(CHANNELS.testsDiscover, (root: unknown) => {
    const dir = repoDir(root);
    const index = store.loadIndex(dir);
    if (!index) throw new Error('Index the repository first.');
    return discoverTests(dir, index, testReport(dir, index), discoverState());
  });
  handle(CHANNELS.testsDiscoverAsk, async (root: unknown, focus: unknown) => {
    const dir = repoDir(root);
    const index = store.loadIndex(dir);
    if (!index) throw new Error('Index the repository first.');
    const f = typeof focus === 'string' && focus.trim() ? focus.trim().slice(0, 1500) : '';
    const { outDir } = await querySession(root, testScenariosPrompt(f), undefined, 600000);
    setAiTestCandidates(dir, readScenarios(outDir));
    return discoverTests(dir, index, testReport(dir, index), discoverState());
  });
  handle(CHANNELS.testsSkip, (root: unknown, ids: unknown, reset: unknown) => skipTests(discoverState(), repoDir(root), Array.isArray(ids) ? ids.map(String) : [], !!reset));
  handle(CHANNELS.findingFeedback, (root: unknown, change: unknown) => {
    // a workspace: every repository's feedback merged; a change goes to the repository owning its file
    const many = typeof root === 'string' && root.startsWith('workspace:') ? safeRepos(root) : [];
    if (many.length > 1) {
      if (!change || typeof change !== 'object') return mergeFeedback(many.map((r) => loadFeedback(discoverState(), r.root)));
      const c = change as { dismiss?: { file?: unknown }; undismiss?: { file?: unknown }; falsePositive?: { file?: unknown } };
      const file = [c.falsePositive, c.dismiss, c.undismiss].map((x) => x && x.file).find((f): f is string => typeof f === 'string' && !!f);
      let owner = many[0].root; let inner = change as Record<string, unknown>;
      // taking a dismissal back without a file: the repository that holds it
      const back = (change as { undismiss?: { fp?: unknown } }).undismiss;
      if (!file && back && typeof back.fp === 'string') owner = (many.find((r) => loadFeedback(discoverState(), r.root).dismissed.includes(back.fp as string)) || many[0]).root;
      if (file) {
        const r = roots.resolve(String(root), file);
        owner = r.repoRoot;
        const fp = (change as { falsePositive?: Record<string, unknown> }).falsePositive;
        if (fp) inner = { ...inner, falsePositive: { ...fp, file: r.rel } };
      }
      feedbackFor(owner, inner);
      return mergeFeedback(many.map((r) => loadFeedback(discoverState(), r.root)));
    }
    return feedbackFor(repoDir(root), change);
  });
  /** The repositories behind a key ([] when it is unknown). */
  const safeRepos = (root: string): { root: string; prefix: string }[] => { try { return roots.repos(root); } catch { return []; } };
  /** Load a repository's finding feedback, or apply a change to it (dismiss, undismiss, false positive, fixed counts) and return it. */
  const feedbackFor = (dir: string, change: unknown) => {
    if (!change || typeof change !== 'object') return loadFeedback(discoverState(), dir);
    const c = change as { dismiss?: { rule?: unknown; fp?: unknown }; undismiss?: { rule?: unknown; fp?: unknown }; falsePositive?: { rule?: unknown; fp?: unknown; file?: unknown; line?: unknown; reason?: unknown }; fixed?: Record<string, unknown> };
    /** A rule and fingerprint pair from the renderer, or undefined. */
    const pair = (x?: { rule?: unknown; fp?: unknown }) => (x && typeof x.rule === 'string' && typeof x.fp === 'string' ? { rule: x.rule, fp: x.fp } : undefined);
    const fixed: Record<string, number> = {};
    for (const [k, v] of Object.entries(c.fixed || {})) if (typeof v === 'number' && v > 0) fixed[k] = v;
    // a false positive keeps the code it flagged (read here, inside the root) so the rule can be improved later
    let falsePositive: FeedbackChange['falsePositive'];
    const x = c.falsePositive;
    if (x && pair(x) && typeof x.file === 'string' && typeof x.line === 'number') {
      const abs = path.resolve(dir, x.file);
      let code = '';
      if (abs.startsWith(path.resolve(dir) + path.sep)) {
        try { const lines = fs.readFileSync(abs, 'utf8').split('\n'); code = lines.slice(Math.max(0, x.line - 3), x.line + 2).join('\n'); } catch { /* file gone */ }
      }
      falsePositive = { ...pair(x)!, file: x.file, line: Math.max(1, Math.round(x.line)), code, reason: typeof x.reason === 'string' ? x.reason : '' };
    }
    return recordFeedback(discoverState(), dir, { dismiss: pair(c.dismiss), undismiss: pair(c.undismiss), falsePositive, fixed });
  };
  handle(CHANNELS.discoverSkip, (root: unknown, project: unknown, ids: unknown, reset: unknown) => discovery.skip(discoverState(), projectDir(root, project), Array.isArray(ids) ? ids.map(String) : [], !!reset));
  handle(CHANNELS.designConfigGet, (root: unknown, project: unknown) => {
    const dir = projectDir(root, project);
    const text = readDesignFile(dir);
    return { project: dir, projects: projectsOf(root), file: DESIGN_FILE, text, defaults: defaultDesignYaml(), errors: text == null ? [] : parseDesignConfig(text).errors || [] };
  });
  handle(CHANNELS.designConfigWrite, (root: unknown, project: unknown, text: unknown) => writeDesignConfig(projectDir(root, project), String(text || '')));
  handle(CHANNELS.designGenerate, async (root: unknown, project: unknown, request: unknown) => {
    const dir = projectDir(root, project);
    const current = readDesignFile(dir);
    const prompt = `Write codeatlas/design.yml for this repository${dir !== repoDir(root) ? ` (project ${dir})` : ''}, then submit it with atlas_submit_design.\n\n` +
      'Start with atlas_design (coupling, cycles, current layers) and atlas_search / read of the top folders and entry points. Then write: a one-paragraph `description` of the intended architecture; `layers` ordered from the top (depends on others) to the bottom (depended on), each with `name`, `paths` (globs) and a one-line `description` of what belongs there and what it may use; `allow` only when the order alone is wrong; `thresholds` (functionLines, params, classMembers, fileSymbols, fanOut) with a short `reasons` entry for every value you change from the defaults; `ignore` for generated or vendored code. Describe the architecture the code actually has; where it breaks its own layering, keep the layers and let the violations show. Submit once. Do not edit files.' +
      (current ? `\n\nThe current design.yml (improve it, keep what is deliberate):\n${current}` : `\n\nDefaults for reference:\n${defaultDesignYaml()}`) +
      (request ? `\n\nThe user asks: ${String(request).slice(0, 2000)}` : '');
    const { text, outDir } = await querySession(root, prompt, dir);
    try {
      const yaml = fs.readFileSync(path.join(outDir, 'design.yml'), 'utf8');
      return { yaml, explanation: text.trim().split('\n').slice(-6).join('\n') };
    } catch { throw new Error('The assistant did not produce a design.yml. Try again, or start from "Suggest from structure".'); }
  });
  handle(CHANNELS.designConfigSave, (root: unknown, text: unknown) => saveDesignConfig(repoDir(root), String(text || '')));
  handle(CHANNELS.docsCheck, (root: unknown, base: unknown) => {
    const dir = repoDir(root);
    const l = liveOf(null);
    return checkChanges(dir, base === 'ai' && l ? { snapshots: l.session.outDir } : { git: 'HEAD' });
  });
  handle(CHANNELS.aiRevert, (file: unknown, chat: unknown) => { const l = liveOf(chat); return l ? l.session.revert(typeof file === 'string' && file ? file : undefined) : []; });
  handle(CHANNELS.aiLinksSave, (ws: unknown, links: unknown) => workspaces.saveAiLinks(String(ws), Array.isArray(links) ? links as workspaces.AiLink[] : []).length);
  handle(CHANNELS.aiLinksGet, (ws: unknown) => workspaces.readAiLinks(String(ws)));
  disposers.push(() => { for (const l of live.values()) l.session.stop(); });

  // ---- ast-grep patterns
  handle(CHANNELS.patternSearch, async (root: unknown, query: unknown, opts: unknown) => {
    const q = (query || {}) as Record<string, unknown>;
    const apply = !!(opts && (opts as { apply?: boolean }).apply);
    const merged: PatternResult = { matches: [], files: 0, scanned: 0, truncated: false, errors: [], rewrites: undefined };
    for (const { root: repoRoot, prefix } of roots.repos(String(root))) {
      const paths = Array.isArray(q.paths) ? (q.paths as string[]).filter((p) => !prefix || p.startsWith(prefix + '/')).map((p) => (prefix ? p.slice(prefix.length + 1) : p)) : undefined;
      if (prefix && Array.isArray(q.paths) && q.paths.length && !(paths || []).length) continue;
      const r = await searchProject(repoRoot, {
        pattern: typeof q.pattern === 'string' ? q.pattern : undefined, rule: typeof q.rule === 'string' ? q.rule : undefined,
        lang: typeof q.lang === 'string' && q.lang ? q.lang : undefined, rewrite: typeof q.rewrite === 'string' ? q.rewrite : undefined,
        paths, limit: Number(q.limit) || 500,
      }, { apply });
      /** Prefix a repository-relative path with its workspace repository. */
      const P = (f: string) => (prefix ? `${prefix}/${f}` : f);
      merged.matches.push(...r.matches.map((m) => ({ ...m, file: P(m.file) })));
      merged.files += r.files; merged.scanned += r.scanned; merged.truncated = merged.truncated || r.truncated;
      merged.errors.push(...r.errors);
      if (r.rewrites) merged.rewrites = (merged.rewrites || []).concat(r.rewrites.map((w) => ({ ...w, file: P(w.file) })));
    }
    return {
      ...merged,
      rewrites: merged.rewrites && merged.rewrites.map((w) => ({ file: w.file, diff: w.diff, edits: w.edits })),
      applied: apply,
    };
  });
  handle(CHANNELS.patternTest, (lang: unknown, snippet: unknown, query: unknown) => {
    const q = (query || {}) as { pattern?: string; rule?: string; rewrite?: string };
    return testRule(String(lang), String(snippet || ''), q);
  });
  handle(CHANNELS.syntaxTree, (lang: unknown, snippet: unknown) => syntaxTree(String(lang), String(snippet || '')));
  handle(CHANNELS.languages, () => languageStatus().available);

  // ---- integrated terminal
  handle(CHANNELS.termCreate, (root: unknown, opts: unknown) => {
    const o = (opts || {}) as { cols?: number; rows?: number; rel?: string };
    let cwd: string | undefined;
    if (typeof root === 'string' && root) {
      try {
        const r = o.rel ? roots.resolve(root, o.rel) : null;
        cwd = r ? (fs.statSync(r.abs).isDirectory() ? r.abs : path.dirname(r.abs)) : roots.repoFor(root);
      } catch { cwd = undefined; }
    }
    const t = createSession({
      cwd, cols: Number(o.cols) || 100, rows: Number(o.rows) || 24, shell: settings.get().terminalShell || undefined,
      onData: (data) => send(EVENTS.termData, { id: t.id, data }),
      onExit: (code) => { terms.delete(t.id); send(EVENTS.termExit, { id: t.id, code }); },
    });
    terms.set(t.id, t);
    return { id: t.id, backend: t.backend, shell: t.shell, cwd: t.cwd };
  });
  handle(CHANNELS.termWrite, (id: unknown, data: unknown) => { const t = terms.get(Number(id)); if (t && typeof data === 'string') t.write(data); });
  handle(CHANNELS.termResize, (id: unknown, cols: unknown, rows: unknown) => { const t = terms.get(Number(id)); if (t) t.resize(Number(cols), Number(rows)); });
  handle(CHANNELS.termKill, (id: unknown) => { const t = terms.get(Number(id)); if (t) { t.kill(); terms.delete(t.id); } });
  disposers.push(() => { for (const t of terms.values()) t.kill(); });
  disposers.push(() => setWatch(null));

  return {
    /** Call a channel's handler with its arguments; an unknown channel is refused. */
    async invoke(channel: string, ...args: unknown[]): Promise<unknown> {
      const fn = table.get(channel);
      if (!fn) throw new Error(`Unknown channel: ${channel}`);
      return fn(...args);
    },
    channels: () => [...table.keys()],
    /** Stop agent sessions, terminals and the watcher; each disposer runs once. */
    dispose(): void { for (const d of disposers.splice(0)) { try { d(); } catch { /* keep going */ } } },
  };
}
