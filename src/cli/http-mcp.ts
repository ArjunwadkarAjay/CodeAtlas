/*
 * The MCP Streamable HTTP transport for the Code Atlas MCP server (mcpserver.ts):
 * POST /mcp with one JSON-RPC message (or a batch) answered as JSON, a session id
 * from `initialize` in the Mcp-Session-Id header, DELETE /mcp to end it. Every
 * request needs `Authorization: Bearer <token>` (compared in constant time; the
 * token never goes in URLs, argv or logs), and a browser Origin other than
 * localhost is refused (DNS rebinding). Node's http only; no streaming responses.
 * The endpoint is also a handler (`mcpHandler`) that `codeatlas serve` mounts behind
 * its own session tokens.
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

/** Who may call: a check of the Authorization header (a fixed token, or `codeatlas serve`'s session tokens). */
export type Authorize = (header: string | undefined) => boolean;

/** Send a JSON body (or nothing). */
export function sendJson(res: http.ServerResponse, status: number, body?: unknown, headers: Record<string, string> = {}): void {
  res.writeHead(status, { ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...headers });
  res.end(body === undefined ? undefined : JSON.stringify(body));
}

/** Read a JSON request body (at most `max` bytes); null (after answering 413 / 400) when it is too large or not JSON. */
export function readJson(req: http.IncomingMessage, res: http.ServerResponse, max = 4 * 1024 * 1024): Promise<unknown | null> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (c: Buffer) => { size += c.length; if (size > max) { sendJson(res, 413, { error: 'too large' }); req.destroy(); resolve(null); } else chunks.push(c); });
    req.on('end', () => {
      if (res.writableEnded) return resolve(null);
      const text = Buffer.concat(chunks).toString('utf8');
      if (!text.trim()) return resolve({});
      try { resolve(JSON.parse(text)); } catch { sendJson(res, 400, { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }); resolve(null); }
    });
  });
}

/** The MCP endpoint as a request handler (origin check, authorization, sessions, JSON-RPC); mounted by serveHttp and by `codeatlas serve`. */
export function mcpHandler(server: McpServer, authorize: Authorize, maxBody = 4 * 1024 * 1024): (req: http.IncomingMessage, res: http.ServerResponse) => void {
  const sessions = new Set<string>();
  return (req, res) => {
    const send = (status: number, body?: unknown, headers: Record<string, string> = {}) => sendJson(res, status, body, headers);
    if (!originAllowed(req.headers.origin)) { send(403, { error: 'origin not allowed' }); return; }
    if (!authorize(req.headers.authorization)) { send(401, { error: 'unauthorized' }, { 'WWW-Authenticate': 'Bearer' }); return; }
    const sid = req.headers['mcp-session-id'];
    if (req.method === 'DELETE') { if (typeof sid === 'string') sessions.delete(sid); send(200); return; }
    if (req.method !== 'POST') { send(405, { error: 'POST JSON-RPC messages' }, { Allow: 'POST, DELETE' }); return; }
    if (typeof sid === 'string' && !sessions.has(sid)) { send(404, { jsonrpc: '2.0', id: null, error: { code: -32001, message: 'Unknown session' } }); return; }
    void readJson(req, res, maxBody).then((body) => {
      if (body === null) return;
      const list = (Array.isArray(body) ? body : [body]) as RpcRequest[];
      void Promise.all(list.map((m) => server.handle(m))).then((out) => {
        const replies = out.filter((r) => r !== null);
        const headers: Record<string, string> = {};
        if (list.some((m) => m && m.method === 'initialize')) { const id = crypto.randomUUID(); sessions.add(id); headers['Mcp-Session-Id'] = id; }
        if (!replies.length) send(202, undefined, headers);
        else send(200, Array.isArray(body) ? replies : replies[0], headers);
      });
    });
  };
}

/** Serve the MCP server over HTTP with one bearer token; resolves with the listening server (its port is in `address()`). */
export function serveHttp(server: McpServer, opts: HttpOptions): Promise<http.Server> {
  const route = opts.path || '/mcp';
  const handle = mcpHandler(server, (h) => tokenMatches(opts.token, h), opts.maxBody);
  const srv = http.createServer((req, res) => {
    if ((req.url || '/').split('?')[0] !== route) { sendJson(res, 404, { error: 'not found' }); return; }
    handle(req, res);
  });
  return new Promise((resolve, reject) => {
    srv.once('error', reject);
    srv.listen(opts.port ?? 0, opts.host || '127.0.0.1', () => resolve(srv));
  });
}
