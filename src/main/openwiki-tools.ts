/*
 * OpenWiki without its own model: OpenWiki's MCP server (`openwiki mcp`) offers
 * wiki search / read and the page-job lifecycle (begin, submit plan, next page,
 * submit page, finish) — the agent does the research and writing, OpenWiki keeps
 * run state, claims, indexes and provenance. Code Atlas starts that server for
 * each AI session and exposes its tools next to the atlas_* tools, so every
 * engine (built-in, pi CLI, Claude Code, Gemini CLI, OpenCode) can search and
 * maintain the wiki on its own login. The OpenWiki CLI is then needed only to
 * browse the wiki as a site.
 */
import * as fs from 'fs';
import * as path from 'path';
import { command, OPENWIKI_VERSION } from './openwiki.js';
import { McpClient, type McpLaunch, type McpTool } from './mcp-client.js';

/** Read-only wiki tools (every mode); the rest change the wiki (Auto mode only). */
export const OPENWIKI_RETRIEVAL = new Set(['openwiki_search', 'openwiki_read', 'openwiki_list_workspaces', 'openwiki_list_wikis']);

/** What a session needs to offer the OpenWiki tools. */
export interface OpenWikiTools { launch: McpLaunch; file: string; tools: McpTool[] }

let cached: Promise<OpenWikiTools | null> | null = null;

/** The OpenWiki MCP server command and its tool list (listed once, then cached on disk per version). */
export function openwikiTools(cacheDir: string): Promise<OpenWikiTools | null> {
  if (cached) return cached;
  cached = (async () => {
    let launch: McpLaunch;
    try {
      const c = await command(['mcp', '--host', 'code-atlas']);
      launch = { command: c.file, args: c.args, env: { OPENWIKI_TELEMETRY_DISABLED: '1', DO_NOT_TRACK: '1' } };
    } catch { return null; }
    const file = path.join(cacheDir, `openwiki-tools-${OPENWIKI_VERSION}.json`);
    try {
      const tools = JSON.parse(fs.readFileSync(file, 'utf8')) as McpTool[];
      if (Array.isArray(tools) && tools.length) return { launch, file, tools };
    } catch { /* list them */ }
    const client = new McpClient(launch);
    try {
      const tools = (await client.listTools()).filter((t) => /^openwiki_/.test(t.name));
      if (!tools.length) return null;
      fs.mkdirSync(cacheDir, { recursive: true });
      fs.writeFileSync(file, JSON.stringify(tools, null, 2));
      return { launch, file, tools };
    } catch { return null; } finally { client.close(); }
  })();
  cached.then((r) => { if (!r) cached = null; }).catch(() => { cached = null; });
  return cached;
}

/** Environment that makes the Code Atlas tool layer offer the OpenWiki tools. */
export function openwikiEnv(t: OpenWikiTools | null): Record<string, string> {
  return t ? { CODEATLAS_OPENWIKI_MCP: JSON.stringify(t.launch), CODEATLAS_OPENWIKI_TOOLS: t.file } : {};
}

/** OpenWiki tool names a mode may use. */
export function openwikiToolNames(t: OpenWikiTools | null, mode: string): string[] {
  return t ? t.tools.map((x) => x.name).filter((n) => mode === 'auto' || OPENWIKI_RETRIEVAL.has(n)) : [];
}
