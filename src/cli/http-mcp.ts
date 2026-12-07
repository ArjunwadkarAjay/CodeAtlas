/*
 * The MCP Streamable HTTP transport for the Code Atlas MCP server (mcpserver.ts):
 * POST /mcp with one JSON-RPC message (or a batch) answered as JSON, a session id
 * from `initialize` in the Mcp-Session-Id header, DELETE /mcp to end it. Every
 * request needs `Authorization: Bearer <token>` (compared in constant time; the
 * token never goes in URLs, argv or logs), and a browser Origin other than
 * localhost is refused (DNS rebinding). Node's http only; no streaming responses.
 */
import * as http from 'http';
import * as crypto from 'crypto';
import type { McpServer, RpcRequest } from './mcpserver.js';

/** Where to listen and the bearer token clients must send. */
export interface HttpOptions { host?: string; port?: number; token: string; path?: string; maxBody?: number }

/** Is the token the expected one (constant time)? */
export function tokenMatches(expected: string, header: string | undefined): boolean {
  const m = /^Bearer\s+(.+)$/i.exec(header || '');
  if (!m) return false;
  const a = crypto.createHash('sha256').update(m[1].trim()).digest();
  const b = crypto.createHash('sha256').update(expected).digest();
  return crypto.timingSafeEqual(a, b);
}

/** Is the request's Origin (when a browser sends one) a local page? */
export function originAllowed(origin: string | undefined): boolean {
  if (!origin) return true;
  try { const h = new URL(origin).hostname; return h === 'localhost' || h === '127.0.0.1' || h === '[::1]' || h === '::1'; } catch { return false; }
}

/** Serve the MCP server over HTTP; resolves with the listening server (its port is in `address()`). */
export function serveHttp(server: McpServer, opts: HttpOptions): Promise<http.Server> {
  const route = opts.path || '/mcp';
  const max = opts.maxBody || 4 * 1024 * 1024;
  const sessions = new Set<string>();
  const srv = http.createServer((req, res) => {
    /** Send a JSON body (or nothing). */
    const send = (status: number, body?: unknown, headers: Record<string, string> = {}) => {
      res.writeHead(status, { ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...headers });
      res.end(body === undefined ? undefined : JSON.stringify(body));
    };
    const url = (req.url || '/').split('?')[0];
    if (url !== route) { send(404, { error: 'not found' }); return; }
    if (!originAllowed(req.headers.origin)) { send(403, { error: 'origin not allowed' }); return; }
    if (!tokenMatches(opts.token, req.headers.authorization)) { send(401, { error: 'unauthorized' }, { 'WWW-Authenticate': 'Bearer' }); return; }
    const sid = req.headers['mcp-session-id'];
    if (req.method === 'DELETE') { if (typeof sid === 'string') sessions.delete(sid); send(200); return; }
    if (req.method !== 'POST') { send(405, { error: 'POST JSON-RPC messages' }, { Allow: 'POST, DELETE' }); return; }
    if (typeof sid === 'string' && !sessions.has(sid)) { send(404, { jsonrpc: '2.0', id: null, error: { code: -32001, message: 'Unknown session' } }); return; }
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (c: Buffer) => { size += c.length; if (size > max) { send(413, { error: 'too large' }); req.destroy(); } else chunks.push(c); });
    req.on('end', () => {
      if (res.writableEnded) return;
      let body: RpcRequest | RpcRequest[];
      try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { send(400, { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }); return; }
      const list = Array.isArray(body) ? body : [body];
      void Promise.all(list.map((m) => server.handle(m))).then((out) => {
        const replies = out.filter((r) => r !== null);
        const headers: Record<string, string> = {};
        if (list.some((m) => m && m.method === 'initialize')) { const id = crypto.randomUUID(); sessions.add(id); headers['Mcp-Session-Id'] = id; }
        if (!replies.length) send(202, undefined, headers);
        else send(200, Array.isArray(body) ? replies : replies[0], headers);
      });
    });
  });
  return new Promise((resolve, reject) => {
    srv.once('error', reject);
    srv.listen(opts.port ?? 0, opts.host || '127.0.0.1', () => resolve(srv));
  });
}
