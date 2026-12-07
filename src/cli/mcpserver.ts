/*
 * The Code Atlas MCP server, independent of its transport (stdio in mcp.ts,
 * Streamable HTTP in http-mcp.ts). One catalogue: the agent tools of
 * src/pi/extension.ts (atlas_*, the same the built-in agent and every ACP engine
 * get) plus the older read-only codeatlas_* tools, kept for existing clients.
 * Resources serve the skills, rule packs and the proposal schema; prompts serve
 * each skill. Plan mode is read-only (atlas_propose writes proposals outside the
 * repository); auto mode adds the editing tools. Tool arguments that name a path
 * outside the repository are refused.
 */
import * as fs from 'fs';
import * as path from 'path';
import { APP_ROOT, appVersion } from '../main/paths.js';
import { repoCacheDir } from '../main/store.js';

/** A JSON-RPC request (or notification, without id). */
export interface RpcRequest { jsonrpc: '2.0'; id?: number | string | null; method: string; params?: Record<string, unknown> }
/** A JSON-RPC response. */
export interface RpcResponse { jsonrpc: '2.0'; id: number | string | null; result?: unknown; error?: { code: number; message: string } }

/** How the server runs: the repository, plan (read-only) or auto (edits), and where proposals and snapshots go. */
export interface McpOptions { root: string; mode: 'plan' | 'auto'; out?: string; workspace?: string }

/** A tool result. */
interface ToolResult { content: { type: 'text'; text: string }[]; isError?: boolean }
/** A tool of the catalogue: its MCP description and how to run it. */
interface CatalogTool { name: string; description: string; inputSchema: unknown; run(args: Record<string, unknown>): Promise<ToolResult> }

/** The folders served as resources (under the app), with their MIME types by extension. */
const RESOURCE_DIRS = ['skills', 'rules', 'schema'];
/** The MIME type of a resource file. */
const mime = (f: string) => (f.endsWith('.md') ? 'text/markdown' : f.endsWith('.json') ? 'application/json' : f.endsWith('.yml') || f.endsWith('.yaml') ? 'application/yaml' : 'text/plain');

/** Every resource file (Markdown, YAML, JSON) under the served folders, as app-relative paths. */
export function resourceFiles(appRoot = APP_ROOT): string[] {
  const out: string[] = [];
  /** Walk a folder. */
  const walk = (rel: string) => {
    let entries: fs.Dirent[];
    try { entries = fs.readdirSync(path.join(appRoot, rel), { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const r = rel + '/' + e.name;
      if (e.isDirectory()) walk(r);
      else if (/\.(md|ya?ml|json)$/.test(e.name)) out.push(r);
    }
  };
  for (const d of RESOURCE_DIRS) walk(d);
  return out.sort();
}

/** Arguments that name files or folders of the repository. */
const PATH_ARGS = ['path', 'paths', 'file', 'files', 'page', 'scope'];

/** The first path argument that points outside the root (absolute elsewhere, or climbing out with ".."), or null. */
export function outsideRoot(root: string, args: Record<string, unknown>): string | null {
  const base = path.resolve(root);
  for (const k of PATH_ARGS) {
    const v = args[k];
    for (const p of Array.isArray(v) ? v : v === undefined ? [] : [v]) {
      if (typeof p !== 'string' || !p) continue;
      const abs = path.resolve(base, p);
      if (abs !== base && !abs.startsWith(base + path.sep)) return p;
    }
  }
  return null;
}

/** The handler of an MCP server over a repository; `handle` answers one request (null for a notification). */
export interface McpServer { handle(req: RpcRequest): Promise<RpcResponse | null>; tools(): string[] }

/** Create the server: set the agent tools' environment (root, mode, output folder outside the repository) and collect the catalogue. */
export function createMcpServer(opts: McpOptions): McpServer {
  const root = path.resolve(opts.root);
  const mode = opts.mode === 'auto' ? 'auto' : 'plan';
  // The agent tools read their environment once, when first loaded.
  process.env.CODEATLAS_ROOT = root;
  process.env.CODEATLAS_MODE = mode;
  process.env.CODEATLAS_OUT = opts.out || path.join(repoCacheDir(root), 'mcp');
  if (opts.workspace) process.env.CODEATLAS_WORKSPACE = opts.workspace;
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { collectTools } = require('./agent-mcp.js') as typeof import('./agent-mcp.js');
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const legacy = require('./mcp.js') as typeof import('./mcp.js');
  const catalog: CatalogTool[] = [
    ...collectTools().map((t): CatalogTool => ({ name: t.name, description: t.description, inputSchema: JSON.parse(JSON.stringify(t.parameters)),
      run: async (a) => { const r = await t.execute('mcp', a); return { content: r.content, isError: !!r.isError }; } })),
    ...legacy.TOOLS.map((t): CatalogTool => ({ ...t, run: (a) => legacy.callTool(root, t.name, a) as Promise<ToolResult> })),
  ];
  const byName = new Map(catalog.map((t) => [t.name, t]));
  const files = resourceFiles();
  const skills = files.filter((f) => /^skills\/[^/]+\/SKILL\.md$/.test(f)).map((f) => f.split('/')[1]);

  /** Read a served resource by its URI (codeatlas://<app-relative path>). */
  const readResource = (uri: string) => {
    const rel = uri.replace(/^codeatlas:\/\//, '');
    if (!files.includes(rel)) throw new Error(`Unknown resource ${uri}`);
    return { uri, mimeType: mime(rel), text: fs.readFileSync(path.join(APP_ROOT, rel), 'utf8') };
  };

  /** Answer one method. */
  const call = async (method: string, p: Record<string, unknown>): Promise<unknown> => {
    switch (method) {
      case 'initialize':
        return {
          protocolVersion: typeof p.protocolVersion === 'string' ? p.protocolVersion : '2025-06-18',
          capabilities: { tools: { listChanged: false }, resources: { listChanged: false }, prompts: { listChanged: false } },
          serverInfo: { name: 'code-atlas', version: appVersion() },
          instructions: `Code Atlas: the ast-grep code graph of ${path.basename(root)} (${mode} mode${mode === 'plan' ? ': read-only, changes go into proposals with atlas_propose' : ''}). Call atlas_guide "codeatlas" first, then atlas_search / atlas_read / atlas_impact before reading files. The skills are resources and prompts.`,
        };
      case 'ping': return {};
      case 'tools/list': return { tools: catalog.map((t) => ({ name: t.name, description: t.description, inputSchema: t.inputSchema })) };
      case 'tools/call': {
        const t = byName.get(String(p.name));
        if (!t) throw Object.assign(new Error(`Unknown tool ${String(p.name)}`), { code: -32602 });
        const args = (p.arguments || {}) as Record<string, unknown>;
        const bad = outsideRoot(root, args);
        if (bad) return { content: [{ type: 'text', text: `Refused: "${bad}" is outside the repository.` }], isError: true };
        try { return await t.run(args); } catch (e) { return { content: [{ type: 'text', text: (e as Error).message }], isError: true }; }
      }
      case 'resources/list':
        return { resources: files.map((f) => ({ uri: `codeatlas://${f}`, name: f, mimeType: mime(f) })) };
      case 'resources/templates/list': return { resourceTemplates: [] };
      case 'resources/read': return { contents: [readResource(String(p.uri))] };
      case 'prompts/list':
        return { prompts: skills.map((s) => ({ name: s, description: `The ${s} skill: how to work on this repository with Code Atlas (${s}).` })) };
      case 'prompts/get': {
        const s = String(p.name);
        if (!skills.includes(s)) throw Object.assign(new Error(`Unknown prompt ${s}`), { code: -32602 });
        return { description: `The ${s} skill`, messages: [{ role: 'user', content: { type: 'text', text: readResource(`codeatlas://skills/${s}/SKILL.md`).text } }] };
      }
      default: throw Object.assign(new Error(`Method not found: ${method}`), { code: -32601 });
    }
  };

  return {
    tools: () => catalog.map((t) => t.name),
    handle: async (req) => {
      if (!req || typeof req.method !== 'string') return { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid request' } };
      const notification = req.id === undefined || req.id === null;
      if (req.method.startsWith('notifications/')) return null;
      try {
        const result = await call(req.method, req.params || {});
        return notification ? null : { jsonrpc: '2.0', id: req.id as number | string, result };
      } catch (e) {
        const err = e as Error & { code?: number };
        return notification ? null : { jsonrpc: '2.0', id: req.id as number | string, error: { code: err.code || -32603, message: err.message } };
      }
    },
  };
}
