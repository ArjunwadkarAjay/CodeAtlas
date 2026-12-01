/*
 * OpenWiki (LangChain's `openwiki` CLI) integration.
 *
 * Code Atlas does not generate wikis or keep its own workspace registry: it
 * runs the real CLI and reads what it writes.
 *
 *   runner     system Node >= 22.22 + the bundled `openwiki` package, else an
 *              `openwiki` on PATH, else `npx -y openwiki@<version>`
 *   env        provider / model / base URL / token from Settings, injected
 *              only into the child's environment; telemetry off
 *   registry   $OPENWIKI_CONFIG_DIR or ~/.openwiki/wiki-workspaces.json
 *              (written by `openwiki link`): wikis, workspaces, active
 *   pages      <repo>/openwiki/**.md; front matter `sources` cites the
 *              files a page documents (repo://path) → page lookup per file
 */
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { execFile, spawn } from 'child_process';
import YAML from 'yaml';
import { APP_ROOT } from './paths.js';
import { AI_CONTEXT_FILES, BEHAVIOUR_DIR, BRIEF_FILE, agentsBlock, blockState, checkBehaviour, defaultBrief, docsCiting, isDefaultBrief, upsertBlock, type BehaviourItem } from '../shared/behaviour.js';

export const OPENWIKI_VERSION = '0.9.0';
const MIN_NODE: [number, number] = [22, 22];

// ------------------------------------------------------------ providers

export interface ProviderInfo { id: string; label: string; keyEnv?: string; baseUrlEnv?: string; needsBaseUrl?: boolean; note?: string }

/** OpenWiki providers (openwiki/dist/config/constants.js) and their env keys. */
export const PROVIDERS: ProviderInfo[] = [
  { id: 'openai', label: 'OpenAI', keyEnv: 'OPENAI_API_KEY', baseUrlEnv: 'OPENAI_BASE_URL' },
  { id: 'anthropic', label: 'Anthropic', keyEnv: 'ANTHROPIC_API_KEY', baseUrlEnv: 'ANTHROPIC_BASE_URL' },
  { id: 'gemini', label: 'Gemini (AI Studio)', keyEnv: 'GEMINI_API_KEY' },
  { id: 'openrouter', label: 'OpenRouter', keyEnv: 'OPENROUTER_API_KEY' },
  { id: 'openai-compatible', label: 'OpenAI-compatible (LiteLLM, Ollama, LM Studio, gateways)', keyEnv: 'OPENAI_COMPATIBLE_API_KEY', baseUrlEnv: 'OPENAI_COMPATIBLE_BASE_URL', needsBaseUrl: true },
  { id: 'mistral', label: 'Mistral', keyEnv: 'MISTRAL_API_KEY', baseUrlEnv: 'MISTRAL_BASE_URL' },
  { id: 'fireworks', label: 'Fireworks', keyEnv: 'FIREWORKS_API_KEY', baseUrlEnv: 'FIREWORKS_BASE_URL' },
  { id: 'baseten', label: 'Baseten', keyEnv: 'BASETEN_API_KEY', baseUrlEnv: 'BASETEN_BASE_URL' },
  { id: 'nebius', label: 'Nebius', keyEnv: 'NEBIUS_API_KEY' },
  { id: 'nvidia', label: 'NVIDIA NIM', keyEnv: 'NVIDIA_API_KEY', baseUrlEnv: 'NVIDIA_BASE_URL' },
  { id: 'bob', label: 'IBM Bob', keyEnv: 'BOB_API_KEY', baseUrlEnv: 'BOB_BASE_URL' },
  { id: 'copilot', label: 'GitHub Copilot (OAuth token)', keyEnv: 'COPILOT_API_KEY', baseUrlEnv: 'COPILOT_BASE_URL' },
  { id: 'gemini-enterprise', label: 'Gemini Enterprise (Google ADC, no token)', note: 'uses Application Default Credentials' },
  { id: 'bedrock', label: 'AWS Bedrock (IAM credentials, no token)', note: 'uses the AWS credential chain' },
  { id: 'openai-chatgpt', label: 'OpenAI (ChatGPT login, no token)', note: 'sign in from `openwiki --init`' },
];

/** The AI provider, model and base URL passed to child tools. */
export interface AiConfig { provider: string; model: string; baseUrl: string }

/**
 * Environment for an OpenWiki (or pi) child process. The token goes only
 * here. Empty settings leave OpenWiki's own ~/.openwiki/.env in charge.
 */
export function aiEnv(ai: Partial<AiConfig>, token: string | null): Record<string, string> {
  const env: Record<string, string> = { OPENWIKI_TELEMETRY_DISABLED: '1', DO_NOT_TRACK: '1' };
  const p = PROVIDERS.find((x) => x.id === ai.provider);
  if (!p) return env;
  env.OPENWIKI_PROVIDER = p.id;
  if (ai.model) env.OPENWIKI_MODEL_ID = ai.model;
  if (ai.baseUrl && p.baseUrlEnv) env[p.baseUrlEnv] = ai.baseUrl;
  if (token && p.keyEnv) env[p.keyEnv] = token;
  return env;
}

/** Remove secret values from text before it is shown or logged. */
export function redact(text: string, secrets: (string | null | undefined)[]): string {
  let out = text;
  for (const s of secrets) if (s && s.length >= 6) out = out.split(s).join('•••');
  return out;
}

// ------------------------------------------------------------ runner

export interface Command { file: string; args: string[]; via: 'bundled' | 'path' | 'npx'; node?: string }

/** Run a command and capture its output, with a timeout. */
function run(file: string, args: string[], opts: { cwd?: string; env?: NodeJS.ProcessEnv; timeout?: number } = {}): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    execFile(file, args, { cwd: opts.cwd, env: opts.env, timeout: opts.timeout || 0, maxBuffer: 32 * 1024 * 1024, windowsHide: true }, (err, stdout, stderr) => {
      const code = err ? (typeof (err as NodeJS.ErrnoException & { code?: unknown }).code === 'number' ? Number((err as { code: number }).code) : 1) : 0;
      resolve({ code, stdout: String(stdout || ''), stderr: String(stderr || (err && !stdout ? err.message : '')) });
    });
  });
}

/** Is a CLI version string at least the supported minimum? */
const versionOk = (v: string) => {
  const m = /v?(\d+)\.(\d+)/.exec(v);
  return !!m && (Number(m[1]) > MIN_NODE[0] || (Number(m[1]) === MIN_NODE[0] && Number(m[2]) >= MIN_NODE[1]));
};

/** System Node new enough for OpenWiki (Electron's embedded Node is not used). */
export async function findNode(): Promise<{ path: string; version: string } | null> {
  const candidates = [process.env.CODEATLAS_NODE, 'node', ...(process.platform === 'win32' ? [] : ['/usr/local/bin/node', '/opt/homebrew/bin/node'])].filter(Boolean) as string[];
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  for (const c of candidates) {
    const r = await run(c, ['--version'], { env, timeout: 10000 });
    if (r.code === 0 && versionOk(r.stdout.trim())) return { path: c, version: r.stdout.trim() };
  }
  return null;
}

/** Path of the bundled wiki CLI, or null. */
function bundledCli(): string | null {
  for (let d = APP_ROOT; ; d = path.dirname(d)) {
    const f = path.join(d.replace(/app\.asar$/, 'app.asar.unpacked'), 'node_modules', 'openwiki', 'dist', 'cli', 'cli.js');
    if (fs.existsSync(f)) return f;
    if (path.dirname(d) === d) return null;
  }
}

let cached: Promise<Command | null> | null = null;

/** How to start the CLI here (cached). */
export function resolveCommand(refresh = false): Promise<Command | null> {
  if (!cached || refresh) {
    cached = (async () => {
      const node = await findNode();
      const cli = bundledCli();
      if (node && cli) return { file: node.path, args: [cli], via: 'bundled', node: node.version };
      const which = await run(process.platform === 'win32' ? 'where' : 'which', ['openwiki'], { timeout: 5000 });
      if (which.code === 0 && which.stdout.trim()) return { file: which.stdout.trim().split(/\r?\n/)[0], args: [], via: 'path', node: node ? node.version : undefined };
      if (node) return { file: process.platform === 'win32' ? 'npx.cmd' : 'npx', args: ['-y', `openwiki@${OPENWIKI_VERSION}`], via: 'npx', node: node.version };
      return null;
    })();
  }
  return cached;
}

export const MISSING = `The docs wiki needs Node.js ${MIN_NODE.join('.')}+ on PATH (or CODEATLAS_NODE=/path/to/node). Install Node from https://nodejs.org and reopen Code Atlas.`;

/** Full argv for an OpenWiki command, e.g. ['--update'] or ['workspace', 'current']. */
export async function command(args: string[]): Promise<{ file: string; args: string[] }> {
  const c = await resolveCommand();
  if (!c) throw new Error(MISSING);
  return { file: c.file, args: [...c.args, ...args] };
}

/** Child environment: inherited env minus Electron's node flag, plus the AI env. */
export function childEnv(extra: Record<string, string>): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env, ...extra };
  delete env.ELECTRON_RUN_AS_NODE;
  return env;
}

/** Run a non-interactive OpenWiki command (workspace use/current/clear, integrations list…). */
export async function runHeadless(args: string[], opts: { cwd: string; env?: Record<string, string>; timeout?: number }): Promise<{ code: number; stdout: string; stderr: string }> {
  const c = await command(args);
  return run(c.file, c.args, { cwd: opts.cwd, env: childEnv(opts.env || {}), timeout: opts.timeout || 120000 });
}

/** Start a detached long-running command (e.g. `visualize`), returning its pid. */
export async function startDetached(args: string[], opts: { cwd: string; env?: Record<string, string> }): Promise<number | undefined> {
  const c = await command(args);
  const child = spawn(c.file, c.args, { cwd: opts.cwd, env: childEnv(opts.env || {}), detached: true, stdio: 'ignore', windowsHide: true });
  child.unref();
  return child.pid;
}

// ------------------------------------------------------------ registry

export function configDir(): string {
  return process.env.OPENWIKI_CONFIG_DIR ? path.resolve(process.env.OPENWIKI_CONFIG_DIR) : path.join(os.homedir(), '.openwiki');
}

/** A wiki registered with the wiki tool. */
export interface OwWiki { id: string; name: string; root: string }
/** A named workspace of wikis. */
export interface OwWorkspace { id: string; name: string; wikis: OwWiki[]; missing: string[] }
/** The wiki registry: wikis, workspaces and the active selection. */
export interface OwRegistry { file: string; wikis: OwWiki[]; workspaces: OwWorkspace[]; active: { wiki: string; workspace: string }[] }

/** Read OpenWiki's workspace registry (`openwiki link`). Missing or unknown formats read as empty. */
export function readRegistry(dir = configDir()): OwRegistry {
  const file = path.join(dir, 'wiki-workspaces.json');
  const empty: OwRegistry = { file, wikis: [], workspaces: [], active: [] };
  let raw: { version?: number; wikis?: unknown; workspaces?: unknown; active?: unknown };
  try { raw = JSON.parse(fs.readFileSync(file, 'utf8')) as typeof raw; } catch { return empty; }
  if (!raw || raw.version !== 1 || !Array.isArray(raw.wikis) || !Array.isArray(raw.workspaces)) return empty;
  const wikis = (raw.wikis as OwWiki[]).filter((w) => w && typeof w.id === 'string' && typeof w.root === 'string')
    .map((w) => ({ id: w.id, name: String(w.name || path.basename(w.root)), root: w.root }));
  const byId = new Map(wikis.map((w) => [w.id, w]));
  const workspaces = (raw.workspaces as { id?: string; name?: string; wikis?: string[] }[]).filter((w) => w && typeof w.id === 'string')
    .map((w) => {
      const ids = Array.isArray(w.wikis) ? w.wikis : [];
      return { id: w.id!, name: String(w.name || w.id), wikis: ids.map((i) => byId.get(i)).filter(Boolean) as OwWiki[], missing: ids.filter((i) => !byId.has(i)) };
    });
  const active = Array.isArray(raw.active) ? (raw.active as { wiki: string; workspace: string }[]).filter((a) => a && a.wiki && a.workspace) : [];
  return { file, wikis, workspaces, active };
}

/** Find a workspace by id or (case-insensitive) name. */
export function findWorkspace(reg: OwRegistry, key: string): OwWorkspace | undefined {
  const k = key.toLowerCase();
  return reg.workspaces.find((w) => w.id === key) || reg.workspaces.find((w) => w.name.toLowerCase() === k);
}

/** Nearest registered wiki (repository root) containing `dir`. */
export function wikiFor(reg: OwRegistry, dir: string): OwWiki | undefined {
  const d = path.resolve(dir);
  let best: OwWiki | undefined;
  for (const w of reg.wikis) {
    const r = path.resolve(w.root);
    if ((d === r || d.startsWith(r + path.sep)) && (!best || r.length > best.root.length)) best = w;
  }
  return best;
}

/** Where a wiki command looks: a repository, a workspace or a path. */
export type Scope =
  | { type: 'self'; repo: string }
  | { type: 'workspace'; workspace: OwWorkspace }
  | { type: 'error'; error: 'workspace_required'; workspaces: string[] };

/** OpenWiki's search-scope rules for a directory. */
export function scopeFor(reg: OwRegistry, dir: string, repoRoot: string, explicit?: string): Scope {
  if (explicit) {
    const ws = findWorkspace(reg, explicit);
    if (!ws) throw new Error(`No OpenWiki workspace "${explicit}". Known: ${reg.workspaces.map((w) => w.name).join(', ') || 'none (create one with `openwiki link`)'}`);
    return { type: 'workspace', workspace: ws };
  }
  const wiki = wikiFor(reg, dir);
  if (!wiki) return { type: 'self', repo: repoRoot };
  const member = reg.workspaces.filter((w) => w.wikis.some((x) => x.id === wiki.id));
  if (!member.length) return { type: 'self', repo: wiki.root };
  if (member.length === 1) return { type: 'workspace', workspace: member[0] };
  const act = reg.active.find((a) => a.wiki === wiki.id);
  const ws = act && member.find((w) => w.id === act.workspace);
  if (ws) return { type: 'workspace', workspace: ws };
  return { type: 'error', error: 'workspace_required', workspaces: member.map((w) => w.name) };
}

// ------------------------------------------------------------ pages

export interface WikiPage { page: string; title: string; summary?: string; sources: string[] }

export const WIKI_DIR = 'openwiki';

/** Decode an OpenWiki evidence resource (repo://path#L1-L9) to a repo-relative path. */
export function resourcePath(resource: string): string | null {
  const m = /^repo:\/\/([^#?]+)/.exec(resource);
  if (!m) return null;
  try { return m[1].split('/').map(decodeURIComponent).join('/'); } catch { return null; }
}

/** Parse the front matter of a wiki page. */
function frontMatter(text: string): Record<string, unknown> | null {
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  if (!m) return null;
  try { const v = YAML.parse(m[1]) as unknown; return v && typeof v === 'object' ? v as Record<string, unknown> : null; } catch { return null; }
}

/** Every page of a repository's OpenWiki with the source files it cites. The brief (openwiki/INSTRUCTIONS.md) is not a page. */
export function wikiPages(root: string): WikiPage[] {
  const base = path.join(root, WIKI_DIR);
  if (!fs.existsSync(base)) return [];
  const out: WikiPage[] = [];
  /** Read the pages of a folder and its subfolders. */
  const walk = (dir: string) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (e.name.startsWith('.')) continue;
      const abs = path.join(dir, e.name);
      if (e.isDirectory()) { walk(abs); continue; }
      if (!e.name.endsWith('.md') || (dir === base && e.name === 'INSTRUCTIONS.md')) continue; // the brief is control metadata, not a page
      let text = '';
      try { text = fs.readFileSync(abs, 'utf8'); } catch { continue; }
      const fm = frontMatter(text) || {};
      const sources = (Array.isArray(fm.sources) ? fm.sources : []).map((s) => (typeof s === 'string' ? s : s && typeof s === 'object' ? String((s as { resource?: unknown }).resource || '') : ''))
        .map(resourcePath).filter((p): p is string => !!p);
      const h1 = /^#\s+(.+)$/m.exec(text.replace(/^---[\s\S]*?\n---/, ''));
      out.push({
        page: path.relative(root, abs).split(path.sep).join('/'),
        title: String(fm.title || (h1 && h1[1]) || e.name.replace(/\.md$/, '')),
        summary: typeof fm.description === 'string' ? fm.description : typeof fm.summary === 'string' ? fm.summary : undefined,
        sources: [...new Set(sources)],
      });
    }
  };
  walk(base);
  return out.sort((a, b) => a.page.localeCompare(b.page));
}

/** Pages citing `rel` (a file) or anything under it (a folder). */
export function pagesFor(pages: WikiPage[], rel: string): WikiPage[] {
  const r = rel.replace(/\/+$/, '');
  return pages.filter((p) => p.sources.some((s) => s === r || s.startsWith(r + '/')));
}

/** How current the wiki is: pages, and pages whose cited source files changed after the page was written (by modification time). */
export function wikiStatus(root: string): { exists: boolean; pages: number; stale: { page: string; title: string; changed: string[] }[]; sources: number } {
  if (!hasWiki(root)) return { exists: false, pages: 0, stale: [], sources: 0 };
  const pages = wikiPages(root);
  /** Modification time of a file under the repository, 0 when it is gone. */
  const mtime = (rel: string) => { try { return fs.statSync(path.join(root, rel)).mtimeMs; } catch { return 0; } };
  const stale: { page: string; title: string; changed: string[] }[] = [];
  const all = new Set<string>();
  for (const p of pages) {
    const pt = mtime(p.page);
    const changed = p.sources.filter((src) => { all.add(src); const t = mtime(src); return t > pt + 1000; });
    if (changed.length) stale.push({ page: p.page, title: p.title, changed });
  }
  return { exists: true, pages: pages.length, stale, sources: all.size };
}

/** OpenWiki metadata present in a repository? */
export function hasWiki(root: string): boolean {
  return fs.existsSync(path.join(root, WIKI_DIR));
}

// ------------------------------------------------------------ workspace registry (no CLI)
// Same rules as OpenWiki's linking module (dist/linking/wiki-workspaces.js, 0.9.0): canonical
// roots, at least two repositories that each have a generated wiki, stable slug ids, private file.

/** A workspace to save: a name and the repository roots in it (id keeps an existing one). */
export interface WorkspaceDraft { id?: string; name: string; roots: string[] }

/** Lowercase-dash identifier of at most 56 characters. */
function slugId(value: string, fallback: string): string {
  const s = value.toLowerCase().replace(/[^a-z0-9]+/gu, '-').replace(/^-+|-+$/gu, '').slice(0, 56).replace(/-+$/u, '');
  return s || fallback;
}
/** The preferred id, or the smallest numeric suffix that makes it unique. */
function uniqueId(preferred: string, used: Set<string>): string {
  if (!used.has(preferred)) return preferred;
  let n = 2;
  while (used.has(`${preferred}-${n}`)) n++;
  return `${preferred}-${n}`;
}
/** Does a folder hold a git repository with a generated OpenWiki? */
export function isWikiRepository(root: string): boolean {
  return fs.existsSync(path.join(root, '.git')) && fs.existsSync(path.join(root, 'openwiki', '.last-update.json'));
}
/** The raw registry file (empty when missing or invalid). */
function rawRegistry(dir: string): { version: 1; wikis: OwWiki[]; workspaces: { id: string; name: string; wikis: string[] }[]; active: { wiki: string; workspace: string }[] } {
  try {
    const r = JSON.parse(fs.readFileSync(path.join(dir, 'wiki-workspaces.json'), 'utf8'));
    if (r && r.version === 1 && Array.isArray(r.wikis) && Array.isArray(r.workspaces)) return { version: 1, wikis: r.wikis, workspaces: r.workspaces, active: Array.isArray(r.active) ? r.active : [] };
  } catch { /* empty */ }
  return { version: 1, wikis: [], workspaces: [], active: [] };
}
/** Write the registry privately (folder 0700, file 0600), atomically. */
function writeRegistry(dir: string, reg: ReturnType<typeof rawRegistry>): void {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  try { fs.chmodSync(dir, 0o700); } catch { /* not supported */ }
  const file = path.join(dir, 'wiki-workspaces.json');
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(reg, null, 2) + '\n', { mode: 0o600 });
  fs.renameSync(tmp, file);
  try { fs.chmodSync(file, 0o600); } catch { /* not supported */ }
}

/** Replace the full set of workspaces (what `openwiki link` saves). */
export function saveWorkspaces(drafts: WorkspaceDraft[], dir = configDir()): OwRegistry {
  const prev = rawRegistry(dir);
  const names = new Set<string>();
  for (const d of drafts) {
    const name = d.name.trim();
    if (!/^[^\u0000-\u001f\u007f]{1,80}$/u.test(name) || names.has(name.toLowerCase())) throw new Error('Workspace names must be unique, printable, and at most 80 characters.');
    names.add(name.toLowerCase());
  }
  const canonical = drafts.map((d) => {
    const roots = [...new Set(d.roots.map((r) => { try { return fs.realpathSync(path.resolve(r)); } catch { throw new Error(`Not a folder: ${r}`); } }))].sort((a, b) => a.localeCompare(b));
    if (roots.length < 2) throw new Error('A workspace needs at least two repositories.');
    for (const r of roots) if (!isWikiRepository(r)) throw new Error(`${path.basename(r)} has no wiki yet: generate its wiki first (it needs openwiki/.last-update.json).`);
    return { ...d, name: d.name.trim(), roots };
  });
  const allRoots = [...new Set(canonical.flatMap((d) => d.roots))].sort((a, b) => a.localeCompare(b));
  const prevByRoot = new Map(prev.wikis.map((w) => [w.root, w]));
  const used = new Set(allRoots.map((r) => prevByRoot.get(r)?.id).filter(Boolean) as string[]);
  const wikis = allRoots.map((root) => {
    const kept = prevByRoot.get(root);
    if (kept) return kept;
    const id = uniqueId(slugId(path.basename(root), 'wiki'), used);
    used.add(id);
    return { id, name: path.basename(root), root };
  });
  const idByRoot = new Map(wikis.map((w) => [w.root, w.id]));
  const prevIds = new Set(prev.workspaces.map((w) => w.id));
  const usedWs = new Set(canonical.map((d) => d.id).filter((id) => id && prevIds.has(id)) as string[]);
  const workspaces = canonical.map((d) => {
    const id = d.id && prevIds.has(d.id) ? d.id : uniqueId(slugId(d.name, 'workspace'), usedWs);
    usedWs.add(id);
    return { id, name: d.name, wikis: d.roots.map((r) => idByRoot.get(r)!).sort((a, b) => a.localeCompare(b)) };
  }).sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  const members = new Map(workspaces.map((w) => [w.id, new Set(w.wikis)]));
  const wikiIds = new Set(wikis.map((w) => w.id));
  const active = prev.active.filter((a) => wikiIds.has(a.wiki) && members.get(a.workspace)?.has(a.wiki)).sort((a, b) => a.wiki.localeCompare(b.wiki));
  writeRegistry(dir, { version: 1, wikis, workspaces, active });
  return readRegistry(dir);
}

/** Add (or replace by name) one workspace, keeping the others. */
export function linkWorkspace(name: string, roots: string[], dir = configDir()): OwRegistry {
  const reg = readRegistry(dir);
  const others = reg.workspaces.filter((w) => w.name.toLowerCase() !== name.trim().toLowerCase());
  const same = reg.workspaces.find((w) => w.name.toLowerCase() === name.trim().toLowerCase());
  return saveWorkspaces([...others.map((w) => ({ id: w.id, name: w.name, roots: w.wikis.map((x) => x.root) })), { id: same?.id, name, roots }], dir);
}

/** Remove one workspace. */
export function unlinkWorkspace(key: string, dir = configDir()): OwRegistry {
  const reg = readRegistry(dir);
  const ws = findWorkspace(reg, key);
  if (!ws) throw new Error(`No workspace "${key}".`);
  return saveWorkspaces(reg.workspaces.filter((w) => w.id !== ws.id).map((w) => ({ id: w.id, name: w.name, roots: w.wikis.map((x) => x.root) })), dir);
}

/** Make a workspace the active one for the repository at `root` (null clears it). */
export function setActiveWorkspace(root: string, key: string | null, dir = configDir()): string {
  const reg = rawRegistry(dir);
  const full = readRegistry(dir);
  let real = root;
  try { real = fs.realpathSync(root); } catch { /* keep */ }
  const wiki = wikiFor(full, real);
  if (!wiki) throw new Error('This repository is not in any wiki workspace yet.');
  const active = reg.active.filter((a) => a.wiki !== wiki.id);
  if (key) {
    const ws = findWorkspace(full, key);
    if (!ws || !ws.wikis.some((w) => w.id === wiki.id)) throw new Error(`"${key}" is not a workspace of this repository.`);
    active.push({ wiki: wiki.id, workspace: ws.id });
  }
  active.sort((a, b) => a.wiki.localeCompare(b.wiki));
  writeRegistry(dir, { ...reg, active });
  return key ? `Active workspace: ${key}` : 'Active workspace cleared';
}

/** Repositories near `start` (itself, siblings, children) that could join a workspace. */
export function candidateRepositories(start: string, dir = configDir()): { root: string; name: string; hasWiki: boolean }[] {
  const out = new Map<string, { root: string; name: string; hasWiki: boolean }>();
  const add = (r: string) => { try { const real = fs.realpathSync(r); if (fs.existsSync(path.join(real, '.git')) && !out.has(real)) out.set(real, { root: real, name: path.basename(real), hasWiki: isWikiRepository(real) }); } catch { /* skip */ } };
  for (const w of readRegistry(dir).wikis) add(w.root);
  const scan = (d: string, depth: number) => {
    let entries: fs.Dirent[] = [];
    try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (!e.isDirectory() || e.name.startsWith('.') || e.name === 'node_modules') continue;
      const p = path.join(d, e.name);
      if (fs.existsSync(path.join(p, '.git'))) add(p); else if (depth > 0) scan(p, depth - 1);
    }
  };
  if (start) { add(start); scan(path.dirname(path.resolve(start)), 1); }
  return [...out.values()].sort((a, b) => a.name.localeCompare(b.name));
}

// ------------------------------------------------------------ the brief, behaviour docs and AI context files

/** A text file under the repository, or null. */
const readRel = (root: string, rel: string): string | null => { try { return fs.readFileSync(path.join(root, rel), 'utf8'); } catch { return null; } };

/** OpenWiki's brief (openwiki/INSTRUCTIONS.md): present, the Code Atlas default (possibly edited), its text. */
export function readBrief(root: string): { exists: boolean; isDefault: boolean; text: string; defaultText: string } {
  const text = readRel(root, BRIEF_FILE);
  return { exists: text !== null, isDefault: text !== null && isDefaultBrief(text), text: text || '', defaultText: defaultBrief() };
}

/** Write the default brief: `create` only when there is none, `reset` replaces it. Returns whether it was written. */
export function writeBrief(root: string, mode: 'create' | 'reset'): boolean {
  const f = path.join(root, BRIEF_FILE);
  if (mode === 'create' && fs.existsSync(f)) return false;
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, defaultBrief());
  return true;
}

/** The behaviour docs of a repository, by path relative to openwiki/behaviour (at most 300 files of 256 KB). */
export function behaviourFiles(root: string): Record<string, string> {
  const base = path.join(root, BEHAVIOUR_DIR);
  const out: Record<string, string> = {};
  let n = 0;
  /** Read the markdown files of a folder and its subfolders. */
  const walk = (dir: string) => {
    let list: fs.Dirent[] = [];
    try { list = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of list) {
      if (n >= 300 || e.name.startsWith('.')) continue;
      const abs = path.join(dir, e.name);
      if (e.isDirectory()) { walk(abs); continue; }
      if (!/\.md$/i.test(e.name)) continue;
      try { if (fs.statSync(abs).size > 256 * 1024) continue; out[path.relative(base, abs).split(path.sep).join('/')] = fs.readFileSync(abs, 'utf8'); n++; } catch { /* unreadable */ }
    }
  };
  walk(base);
  return out;
}

/** The behaviour docs checklist (see shared/behaviour.ts checkBehaviour). */
export function behaviourStatus(root: string): { exists: boolean; dir: string; files: number; items: BehaviourItem[] } {
  const files = behaviourFiles(root);
  return { exists: Object.keys(files).length > 0, dir: BEHAVIOUR_DIR, files: Object.keys(files).length, items: checkBehaviour(files) };
}

/** The AI instruction files and the state of the Code Atlas block in each. */
export function aiContextStatus(root: string): { file: string; state: ReturnType<typeof blockState> }[] {
  return AI_CONTEXT_FILES.map((file) => {
    const text = readRel(root, file);
    return { file, state: blockState(text, agentsBlock({ importAgents: file === 'CLAUDE.md' && text !== null && !/@AGENTS\.md/.test(text.replace(/<!-- CODEATLAS:START -->[\s\S]*?<!-- CODEATLAS:END -->/, '')) })) };
  });
}

/** Write the Code Atlas block: AGENTS.md (created when missing) and the other instruction files that exist. Returns what changed. */
export function writeAiContext(root: string): { file: string; action: 'created' | 'updated' | 'unchanged' }[] {
  const out: { file: string; action: 'created' | 'updated' | 'unchanged' }[] = [];
  for (const file of AI_CONTEXT_FILES) {
    const text = readRel(root, file);
    if (text === null && file !== 'AGENTS.md') continue;
    const outside = (text || '').replace(/<!-- CODEATLAS:START -->[\s\S]*?<!-- CODEATLAS:END -->/, '');
    const block = agentsBlock({ importAgents: file === 'CLAUDE.md' && !/@AGENTS\.md/.test(outside) });
    const next = upsertBlock(text === null ? '# AGENTS.md\n\nInstructions for AI coding assistants working in this repository.\n' : text, block);
    if (next === text) { out.push({ file, action: 'unchanged' }); continue; }
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), next);
    out.push({ file, action: text === null ? 'created' : 'updated' });
  }
  return out;
}

/** Docs that cite changed files: wiki pages (front-matter sources) and behaviour docs (paths in their text). */
export function docsForChanges(root: string, changed: string[]): { pages: { page: string; title: string }[]; behaviour: { doc: string; files: string[] }[] } {
  if (!changed.length || !hasWiki(root)) return { pages: [], behaviour: [] };
  const pages = wikiPages(root).filter((p) => !p.page.startsWith(BEHAVIOUR_DIR + '/') && p.sources.some((s) => changed.includes(s))).map((p) => ({ page: p.page, title: p.title }));
  const behaviour = docsCiting(behaviourFiles(root), changed).map((d) => ({ doc: `${BEHAVIOUR_DIR}/${d.doc}`, files: d.files }));
  return { pages, behaviour };
}
