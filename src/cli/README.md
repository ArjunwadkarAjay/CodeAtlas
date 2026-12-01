# src/cli

The `codeatlas` command line and its MCP server: the same index, search, impact, structural search, findings and docs check the app uses, without the UI.

| File | What it does |
| --- | --- |
| `codeatlas.ts` | Entry point: parses arguments and runs sync, search, read, impact, grep, rewrite, scan, docs-check, wiki, workspace, init-rules and mcp |
| `query.ts` | Loads a stored index (repo or workspace scope) and answers search, relations and impact |
| `ast.ts` | Structural search and rewrite, and findings listing |
| `mcp.ts` | MCP server over stdio exposing the same operations as tools |

Depends on `src/main/` (indexer, rules, patterns, docscheck) and `src/shared/`. Test with `npm test` (CLI smoke tests) or `node dist/node/cli/codeatlas.js --help`.
