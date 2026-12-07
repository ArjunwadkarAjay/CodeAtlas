# 0044 — One MCP server, over stdio and HTTP

**Status:** accepted

**Context:** Code Atlas had two MCP servers: `codeatlas mcp` (read-only codeatlas_* tools) and `agent-mcp.js` (the agent's atlas_* tools, started per AI session). Agents outside the app saw fewer tools than the built-in agent, there were no resources or prompts, and no way to reach a server on another machine (ROADMAP "MCP agent access"; remote sessions, ADR 0045).

**Decision:**
- `src/cli/mcpserver.ts` is the server, independent of the transport. Its catalogue is the agent tools collected from `src/pi/extension.ts` plus the codeatlas_* tools (kept as they are for existing clients). Skills, rule packs and the proposal schema are resources (`codeatlas://<path>`); each skill is a prompt.
- Modes are the agent's: plan (default; read-only, `atlas_propose` writes proposals into the user cache, never the repository) and auto (adds `atlas_rewrite`). Any path argument outside the repository is refused.
- Transports: stdio (`codeatlas mcp`) and Streamable HTTP (`codeatlas mcp --http`, `src/cli/http-mcp.ts`, Node `http`): JSON answers, `Mcp-Session-Id`, a bearer token compared in constant time (from `CODEATLAS_MCP_TOKEN`, or generated once into an owner-only file in the user cache, never in URLs, argv or logs) and only local browser origins.
- The IDE registers the server with VS Code (`mcpServerDefinitionProviders`), so VS Code's own MCP clients get it per workspace folder; `codeatlas.mcpMode` (an engine setting) picks the mode.
- `agent-mcp.js` stays the per-session server of the app (its environment is the session's).

**Consequences:** every agent gets the same tools and guides as the built-in one; `codeatlas serve` (ADR 0045) reuses the HTTP transport. `tests/unit/mcp.test.ts` drives the real CLI over stdio and the HTTP transport with a generic JSON-RPC client.
