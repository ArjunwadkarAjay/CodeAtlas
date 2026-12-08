# src/cli

The `codeatlas` command line and its MCP server: the same index, search, impact, structural search, findings and docs check the app uses, without the UI.

| File | What it does |
| --- | --- |
| `codeatlas.ts` | Entry point: parses arguments and runs sync, search, read, impact, grep, rewrite, scan, docs-check, wiki, workspace, init-rules and mcp |
| `query.ts` | Loads a stored index (repo or workspace scope) and answers search, relations and impact |
| `ast.ts` | Structural search and rewrite, and findings listing |
| `mcpserver.ts` | The MCP server, transport-free: the agent tools (atlas_*) and the older codeatlas_* tools, skills / rule packs / schema as resources, skills as prompts, plan or auto mode, paths outside the repository refused |
| `mcp.ts` | The MCP stdio transport and the older codeatlas_* tools |
| `http-mcp.ts` | The MCP Streamable HTTP transport (POST /mcp, bearer token, session id, local origins only), also a handler that `serve` mounts |
| `serve.ts` | `codeatlas serve`: pairing and session tokens (header only; expiry, refresh, revoke, client list), remote tasks in git worktrees run by the engine's agent, their patches and proposals, MCP at /mcp |
| `hooks.ts` | `codeatlas serve --webhooks`: signed GitHub / Linear / Jira webhooks (HMAC, replay guard, hourly limit) that start needs-review tasks from labelled tickets, the ticket wrapped as untrusted text; config in serve.yml |
| `remote.ts` | The client of `codeatlas serve` shared by the CLI and the IDE: pair, call with the session token, tasks, patches; apply / revert a patch in the local checkout |
| `sessions-cli.ts` | The `serve` and `sessions` commands |
| `agent-mcp.ts` | The agent tools over MCP stdio for each AI session the app starts (CODEATLAS_ROOT / MODE / OUT) |

Depends on `src/main/` (indexer, rules, patterns, docscheck) and `src/shared/`. Test with `npm test` (CLI smoke tests) or `node dist/node/cli/codeatlas.js --help`.
