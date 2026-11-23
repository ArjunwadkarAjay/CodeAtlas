/*
 * A minimal MCP client over stdio (newline-delimited JSON-RPC): start a server,
 * initialize, list tools and call them. Used to bring OpenWiki's tools (its
 * `openwiki mcp` server: search, read and the page-job lifecycle) to every agent.
 */
import { spawn, type ChildProcessWithoutNullStreams } from 'child_process';
import { lineSplitter } from './pi.js';
import { childEnv } from './openwiki.js';

/* eslint-disable @typescript-eslint/no-explicit-any */
/** How to start an MCP server. */
export interface McpLaunch { command: string; args: string[]; env?: Record<string, string>; cwd?: string }
/** A tool as an MCP server lists it. */
export interface McpTool { name: string; description?: string; inputSchema?: unknown }
/** A tool result: text content and the error flag. */
export interface McpResult { content: { type: string; text?: string }[]; isError?: boolean }

/** One MCP server process and the client side of its protocol. */
export class McpClient {
  private child: ChildProcessWithoutNullStreams | null = null;
  private seq = 0;
  private pending = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void }>();
  private ready: Promise<void> | null = null;
  private stderr = '';

  constructor(private readonly launch: McpLaunch) {}

  /** Start the server and complete the MCP handshake (once). */
  start(timeoutMs = 180000): Promise<void> {
    if (this.ready) return this.ready;
    this.ready = (async () => {
      const c = spawn(this.launch.command, this.launch.args, { cwd: this.launch.cwd, env: childEnv(this.launch.env || {}), windowsHide: true });
      this.child = c;
      c.stdout.on('data', lineSplitter((line) => {
        let m: any; try { m = JSON.parse(line); } catch { return; }
        const p = m.id !== undefined ? this.pending.get(m.id) : undefined;
        if (!p) return;
        this.pending.delete(m.id);
        if (m.error) p.reject(new Error(m.error.message || 'MCP error')); else p.resolve(m.result);
      }));
      c.stderr.on('data', (d: Buffer) => { this.stderr = (this.stderr + d.toString()).slice(-4000); });
      c.on('close', () => { this.child = null; for (const p of this.pending.values()) p.reject(new Error(`The tool server stopped.${this.stderr ? ' ' + this.stderr.trim().split('\n').slice(-2).join(' ') : ''}`)); this.pending.clear(); });
      c.on('error', (e) => { for (const p of this.pending.values()) p.reject(e); this.pending.clear(); });
      await this.request('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'code-atlas', version: '1' } }, timeoutMs);
      this.notify('notifications/initialized', {});
    })();
    this.ready.catch(() => { this.ready = null; });
    return this.ready;
  }

  /** Send a request and wait for its result (with a timeout). */
  private request(method: string, params: unknown, timeoutMs = 600000): Promise<any> {
    if (!this.child) return Promise.reject(new Error('The tool server is not running.'));
    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error(`${method} timed out`)); }, timeoutMs);
      this.pending.set(id, { resolve: (v) => { clearTimeout(timer); resolve(v); }, reject: (e) => { clearTimeout(timer); reject(e); } });
      this.child!.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
    });
  }

  /** Send a notification (no reply). */
  private notify(method: string, params: unknown): void { if (this.child) this.child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method, params }) + '\n'); }

  /** The server's tools. */
  async listTools(): Promise<McpTool[]> { await this.start(); const r = await this.request('tools/list', {}); return (r && r.tools) || []; }

  /** Call one tool. */
  async call(name: string, args: Record<string, unknown>): Promise<McpResult> { await this.start(); return this.request('tools/call', { name, arguments: args }) as Promise<McpResult>; }

  /** Stop the server. */
  close(): void { const c = this.child; this.child = null; if (c) { try { c.stdin.end(); c.kill(); } catch { /* gone */ } } }
}
