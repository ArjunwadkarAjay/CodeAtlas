/*
 * Minimal MCP server over stdio (JSON-RPC 2.0, newline-delimited), exposing
 * read-only, model-free tools over the Code Atlas graph and wiki:
 *
 *   codeatlas_search           ranked symbols (name, id, docs, signature, routes)
 *   codeatlas_read             full description of a symbol / file / folder
 *   codeatlas_impact           blast radius + tests to run
 *   codeatlas_list_workspaces  registered workspaces
 *   codeatlas_wiki             read a generated wiki page
 *   codeatlas_pattern_search   ast-grep pattern search (+ rewrite preview)
 *   codeatlas_rule_search      search with a full ast-grep YAML rule
 *   codeatlas_test_rule        run a rule / pattern against a snippet
 *   codeatlas_syntax_tree      syntax tree of a snippet (for writing rules)
 *   codeatlas_findings         rule findings (incl. missing docs)
 */
import * as fs from 'fs';
import * as path from 'path';
import * as readline from 'readline';
import * as registry from '../main/registry.js';
import { appVersion } from '../main/paths.js';
import { loadScope, search, describe, resolveId, impact, impactMarkdown, ScopeError } from './query.js';
import * as ast from './ast.js';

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
  {
    name: 'codeatlas_pattern_search',
    description: 'Structural code search with an ast-grep pattern (code with $VAR / $$$ARGS metavariables), e.g. "fetch($URL, $$$)". Optionally previews a rewrite (never writes files). Returns file:line, matched text and captured variables.',
    inputSchema: { type: 'object', properties: {
      pattern: { type: 'string' }, lang: { type: 'string', description: 'TypeScript, Tsx, JavaScript, python, go, java, rust, …' },
      rewrite: { type: 'string', description: 'Optional rewrite template using the same metavariables; returns diffs' },
      paths: { type: 'array', items: { type: 'string' }, description: 'Limit to repo-relative paths / folders' }, limit: { type: 'number' },
    }, required: ['pattern'] },
  },
  {
    name: 'codeatlas_rule_search',
    description: 'Search with a full ast-grep rule in YAML (id, language, rule: kind/pattern/has/inside/follows/not/all/any, constraints, fix). Use for matches a single pattern cannot express.',
    inputSchema: { type: 'object', properties: { rule: { type: 'string', description: 'YAML rule text' }, paths: { type: 'array', items: { type: 'string' } }, limit: { type: 'number' } }, required: ['rule'] },
  },
  {
    name: 'codeatlas_test_rule',
    description: 'Run an ast-grep pattern or YAML rule against a code snippet and return the matches (and rewrite output). Use to iterate on a rule before searching the repo.',
    inputSchema: { type: 'object', properties: { lang: { type: 'string' }, snippet: { type: 'string' }, pattern: { type: 'string' }, rule: { type: 'string' }, rewrite: { type: 'string' } }, required: ['lang', 'snippet'] },
  },
  {
    name: 'codeatlas_syntax_tree',
    description: 'Print the tree-sitter syntax tree (node kinds and fields) of a snippet, to find the kinds/fields to use in an ast-grep rule.',
    inputSchema: { type: 'object', properties: { lang: { type: 'string' }, snippet: { type: 'string' } }, required: ['lang', 'snippet'] },
  },
  {
    name: 'codeatlas_findings',
    description: 'Rule findings for this repository: missing documentation (category "docs"), project rules in codeatlas/rules/, with file:line, enclosing node id and suggested fix.',
    inputSchema: { type: 'object', properties: {
      category: { type: 'string', description: 'e.g. "docs"' }, rule: { type: 'string' }, severity: { type: 'string' },
      path: { type: 'string', description: 'repo-relative file or folder' }, node: { type: 'string', description: 'node id; includes its members' }, limit: { type: 'number' },
      fresh: { type: 'boolean', description: 'scan now instead of reading the stored index' },
    } },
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
      case 'codeatlas_pattern_search': case 'codeatlas_rule_search': {
        const root = registry.findRepoRoot(cwd);
        const paths = Array.isArray(args.paths) ? (args.paths as unknown[]).map(String) : undefined;
        const res = await ast.grep(root, { pattern: name === 'codeatlas_pattern_search' ? String(args.pattern || '') : undefined, rule: name === 'codeatlas_rule_search' ? String(args.rule || '') : undefined,
          lang: args.lang ? String(args.lang) : undefined, rewrite: args.rewrite ? String(args.rewrite) : undefined, paths, limit: Number(args.limit) || 100 }, false);
        return text(ast.matchesMarkdown(res, root, !!args.rewrite));
      }
      case 'codeatlas_test_rule': {
        const r = ast.testRule(String(args.lang || ''), String(args.snippet || ''), { pattern: args.pattern ? String(args.pattern) : undefined, rule: args.rule ? String(args.rule) : undefined, rewrite: args.rewrite ? String(args.rewrite) : undefined });
        return text(JSON.stringify(r, null, 2));
      }
      case 'codeatlas_syntax_tree':
        return text(ast.syntaxTree(String(args.lang || ''), String(args.snippet || '')));
      case 'codeatlas_findings': {
        const r = await ast.findings(registry.findRepoRoot(cwd), { category: args.category ? String(args.category) : undefined, rule: args.rule ? String(args.rule) : undefined,
          severity: args.severity ? String(args.severity) : undefined, path: args.path ? String(args.path) : undefined, node: args.node ? String(args.node) : undefined,
          limit: Number(args.limit) || 100, fresh: !!args.fresh });
        return text(ast.findingsMarkdown(r));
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
          instructions: 'Code Atlas exposes the ast-grep code graph of this repository or workspace. Use codeatlas_search to find symbols, codeatlas_read for details and relations, codeatlas_impact before changing code.',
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
