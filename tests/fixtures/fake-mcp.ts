/*
 * A tiny MCP stdio server for tests: lists two OpenWiki-like tools and echoes
 * each call's arguments back as JSON text.
 */
import * as readline from 'readline';

const TOOLS = [
  { name: 'openwiki_search', description: 'Search the wiki.', inputSchema: { type: 'object', properties: { root: { type: 'string' }, query: { type: 'string' } }, required: ['root', 'query'] } },
  { name: 'openwiki_begin', description: 'Start a run.', inputSchema: { type: 'object', properties: { root: { type: 'string' }, mode: { type: 'string' } }, required: ['root', 'mode'] } },
];
const send = (m: unknown) => process.stdout.write(JSON.stringify(m) + '\n');
readline.createInterface({ input: process.stdin }).on('line', (line) => {
  let m: { id?: number; method: string; params?: { name?: string; arguments?: unknown } };
  try { m = JSON.parse(line); } catch { return; }
  if (m.id === undefined) return;
  if (m.method === 'initialize') send({ jsonrpc: '2.0', id: m.id, result: { protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'fake-openwiki', version: '1' } } });
  else if (m.method === 'tools/list') send({ jsonrpc: '2.0', id: m.id, result: { tools: TOOLS } });
  else if (m.method === 'tools/call') send({ jsonrpc: '2.0', id: m.id, result: { content: [{ type: 'text', text: JSON.stringify({ tool: m.params && m.params.name, args: m.params && m.params.arguments }) }] } });
  else send({ jsonrpc: '2.0', id: m.id, error: { code: -32601, message: 'nope' } });
});
