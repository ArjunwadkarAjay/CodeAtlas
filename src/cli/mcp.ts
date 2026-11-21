/*
 * Minimal MCP server over stdio (JSON-RPC 2.0, newline-delimited), exposing
 * read-only, model-free tools over the Code Atlas graph and wiki:
 *
 *   codeatlas_search           ranked symbols (name, id, docs, signature, routes)
 *   codeatlas_read             full description of a symbol / file / folder
 *   codeatlas_impact           blast radius + tests to run
 *   codeatlas_list_workspaces  registered workspaces
 *   codeatlas_wiki             read a generated wiki page
 */
import * as fs from 'fs';
import * as path from 'path';
import * as readline from 'readline';
import * as registry from '../main/registry.js';
import { appVersion } from '../main/paths.js';
import { loadScope, search, describe, resolveId, impact, impactMarkdown, ScopeError } from './query.js';

interface RpcRequest { jsonrpc: '2.0'; id?: number | string | null; method: string; params?: Record<string, unknown> }

const TOOLS = [
  {
    name: 'codeatlas_search',
    description: 'Search the code graph of this repository (or its linked workspace): symbols, files and folders ranked by name, id, docstring, signature and HTTP route. Returns ids to pass to codeatlas_read / codeatlas_impact.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Words to search for, e.g. "reserve stock" or "POST /rates"' },
        kind: { type: 'string', description: 'Optional kind filter: function, method, class, interface, file, …' },
        limit: { type: 'number', description: 'Max results (default 15)' },
        workspace: { type: 'string', description: 'Search a named workspace instead of the current scope' },
        include_tests: { type: 'boolean' },
      },
      required: ['query'],
    },
  },
  {
    name: 'codeatlas_read',
    description: 'Describe one node: source location (repo://path#Lx-Ly), signature, docstring, members, and every relation in and out (calls, renders, extends, imports, http_calls, tested_by, …).',
    inputSchema: { type: 'object', properties: { id: { type: 'string', description: 'Node id (e.g. web/lib/pricing.ts::quote) or a unique name' }, workspace: { type: 'string' } }, required: ['id'] },
  },
  {
    name: 'codeatlas_impact',
    description: 'Blast radius of changing a symbol: transitive dependents by depth, affected files, risk level and the tests to run.',
    inputSchema: { type: 'object', properties: { id: { type: 'string' }, depth: { type: 'number', description: 'Hops to follow (default 3)' }, workspace: { type: 'string' } }, required: ['id'] },
  },
  {
    name: 'codeatlas_list_workspaces',
    description: 'List registered workspaces (groups of linked repositories) and which one is active.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'codeatlas_wiki',
    description: 'Read a page of the generated Code Atlas wiki (default: quickstart.md). Pages: index.md, quickstart.md, services.md, code/<dir>.md.',
    inputSchema: { type: 'object', properties: { page: { type: 'string' }, workspace: { type: 'string' } } },
  },
];

const text = (t: string, isError?: boolean) => ({ content: [{ type: 'text', text: t }], isError: !!isError });

async function callTool(cwd: string, name: string, args: Record<string, unknown>) {
  const ws = typeof args.workspace === 'string' ? args.workspace : undefined;
  try {
    switch (name) {
      case 'codeatlas_search': {
        const { model, scope } = await loadScope(cwd, ws);
        const hits = search(model, String(args.query || ''), { limit: Number(args.limit) || 15, kind: args.kind ? String(args.kind) : undefined, includeTests: !!args.include_tests });
        return text(JSON.stringify({ scope, results: hits }, null, 2));
      }
      case 'codeatlas_read': {
        const { model } = await loadScope(cwd, ws);
        const r = resolveId(model, String(args.id || ''));
        if (!r.id) return text(`No unique match for "${String(args.id)}". Candidates:\n${(r.candidates || []).map((c) => '- ' + c).join('\n')}`, true);
        return text(describe(model, r.id));
      }
      case 'codeatlas_impact': {
        const { model } = await loadScope(cwd, ws);
        const r = resolveId(model, String(args.id || ''));
        if (!r.id) return text(`No unique match for "${String(args.id)}". Candidates:\n${(r.candidates || []).map((c) => '- ' + c).join('\n')}`, true);
        return text(impactMarkdown(impact(model, r.id, Number(args.depth) || 3)));
      }
      case 'codeatlas_list_workspaces':
        return text(JSON.stringify(registry.list(), null, 2));
      case 'codeatlas_wiki': {
        const { wikiDir } = await loadScope(cwd, ws);
        const page = String(args.page || 'quickstart.md').replace(/^\/+/, '');
        if (!wikiDir) return text('No wiki for this scope.', true);
        const f = path.resolve(wikiDir, page);
        if (!f.startsWith(path.resolve(wikiDir) + path.sep) || !fs.existsSync(f)) return text(`No wiki page "${page}". Run \`codeatlas sync\` to generate the wiki.`, true);
        return text(fs.readFileSync(f, 'utf8'));
      }
      default:
        return text(`Unknown tool ${name}`, true);
    }
  } catch (e) {
    const err = e as Error;
    return text(err instanceof ScopeError ? `${err.message} (${err.code})` : err.message, true);
  }
}

/** Serve MCP on stdin/stdout until stdin closes. */
export function serve(cwd: string): Promise<void> {
  const out = (msg: object) => process.stdout.write(JSON.stringify(msg) + '\n');
  const rl = readline.createInterface({ input: process.stdin });
  rl.on('line', (line) => {
    if (!line.trim()) return;
    let req: RpcRequest;
    try { req = JSON.parse(line) as RpcRequest; } catch { out({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }); return; }
    const reply = (result: unknown) => { if (req.id !== undefined && req.id !== null) out({ jsonrpc: '2.0', id: req.id, result }); };
    const fail = (code: number, message: string) => { if (req.id !== undefined && req.id !== null) out({ jsonrpc: '2.0', id: req.id, error: { code, message } }); };
    switch (req.method) {
      case 'initialize':
        reply({
          protocolVersion: (req.params && typeof req.params.protocolVersion === 'string') ? req.params.protocolVersion : '2025-06-18',
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: 'code-atlas', version: appVersion() },
          instructions: 'Code Atlas exposes the ast-index code graph of this repository or workspace. Use codeatlas_search to find symbols, codeatlas_read for details and relations, codeatlas_impact before changing code.',
        });
        break;
      case 'notifications/initialized':
      case 'notifications/cancelled':
        break;
      case 'ping':
        reply({});
        break;
      case 'tools/list':
        reply({ tools: TOOLS });
        break;
      case 'tools/call': {
        const p = req.params || {};
        void callTool(cwd, String(p.name), (p.arguments || {}) as Record<string, unknown>).then(reply, (e: Error) => fail(-32603, e.message));
        break;
      }
      default:
        fail(-32601, `Method not found: ${req.method}`);
    }
  });
  return new Promise((resolve) => rl.on('close', () => resolve()));
}
