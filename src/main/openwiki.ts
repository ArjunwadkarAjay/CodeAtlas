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

/** Every page of a repository's OpenWiki with the source files it cites. */
export function wikiPages(root: string): WikiPage[] {
  const base = path.join(root, WIKI_DIR);
  if (!fs.existsSync(base)) return [];
  const out: WikiPage[] = [];
  const walk = (dir: string) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (e.name.startsWith('.')) continue;
      const abs = path.join(dir, e.name);
      if (e.isDirectory()) { walk(abs); continue; }
      if (!e.name.endsWith('.md')) continue;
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

/** OpenWiki metadata present in a repository? */
export function hasWiki(root: string): boolean {
  return fs.existsSync(path.join(root, WIKI_DIR));
}
