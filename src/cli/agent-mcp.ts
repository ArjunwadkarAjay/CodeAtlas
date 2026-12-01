/*
 * The Code Atlas agent tools (src/pi/extension.ts) served over MCP stdio, so any
 * coding agent — Claude Code, Gemini CLI, OpenCode — gets exactly the tools the
 * built-in agent has. Started by the app for each AI session with the same
 * environment the extension reads: CODEATLAS_ROOT, CODEATLAS_MODE (plan | auto |
 * query), CODEATLAS_OUT and CODEATLAS_WORKSPACE.
 */
import * as readline from 'readline';

/* eslint-disable @typescript-eslint/no-explicit-any */
/** A tool as registered by the extension. */
interface Tool { name: string; description: string; parameters: unknown; execute(id: string, params: any, signal?: AbortSignal): Promise<{ content: { type: 'text'; text: string }[]; isError?: boolean }> }

/** Collect the extension's tools without a running agent. */
export function collectTools(): Tool[] {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const ext = require('../pi/extension.js') as { default: (api: unknown) => void };
  const tools: Tool[] = [];
  ext.default({ registerTool: (t: Tool) => tools.push(t), on: () => undefined });
  return tools;
}

/** Serve the tools over newline-delimited JSON-RPC (MCP stdio transport). */
export function serve(input: NodeJS.ReadableStream = process.stdin, output: NodeJS.WritableStream = process.stdout): void {
  const tools = collectTools();
  const byName = new Map(tools.map((t) => [t.name, t]));
  const send = (msg: unknown) => output.write(JSON.stringify(msg) + '\n');
  const rl = readline.createInterface({ input });
  rl.on('line', (line) => {
    let req: { jsonrpc: string; id?: number | string | null; method: string; params?: any };
    try { req = JSON.parse(line); } catch { return; }
    const reply = (result: unknown) => { if (req.id !== undefined && req.id !== null) send({ jsonrpc: '2.0', id: req.id, result }); };
    const error = (code: number, message: string) => { if (req.id !== undefined && req.id !== null) send({ jsonrpc: '2.0', id: req.id, error: { code, message } }); };
    switch (req.method) {
      case 'initialize':
        reply({ protocolVersion: (req.params && req.params.protocolVersion) || '2024-11-05', capabilities: { tools: {} }, serverInfo: { name: 'codeatlas', version: '1' },
          instructions: 'Code Atlas: a code graph of this repository. Call atlas_guide "codeatlas" first, then atlas_search / atlas_read / atlas_impact before reading files.' });
        return;
      case 'ping': reply({}); return;
      case 'tools/list':
        reply({ tools: tools.map((t) => ({ name: t.name, description: t.description, inputSchema: JSON.parse(JSON.stringify(t.parameters)) })) });
        return;
      case 'tools/call': {
        const t = byName.get(String(req.params && req.params.name));
        if (!t) { error(-32602, `Unknown tool ${req.params && req.params.name}`); return; }
        t.execute(String(req.id), (req.params && req.params.arguments) || {})
          .then((r) => reply({ content: r.content, isError: !!r.isError }))
          .catch((e: Error) => reply({ content: [{ type: 'text', text: e.message }], isError: true }));
        return;
      }
      default:
        if (req.method.startsWith('notifications/')) return;
        error(-32601, `Method not found: ${req.method}`);
    }
  });
}

if (require.main === module) serve();
