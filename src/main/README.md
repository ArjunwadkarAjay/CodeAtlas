# src/main

The Electron main process: owns the file system, child processes and secrets; the renderer reaches it only through the typed IPC bridge.

| File / folder | What it does |
| --- | --- |
| `main.ts`, `menu.ts`, `paths.ts` | Window, native menu, app paths |
| `ipc.ts` | Every IPC handler (index, search, AI sessions, docs check, queries, terminals, settings) |
| `settings.ts`, `secrets.ts` | Persistent settings; encrypted token storage |
| `store.ts` | Cached index and sync state per repository |
| `indexer/` | Builds the graph from source (ast-grep language packs) |
| `rules.ts`, `patterns.ts`, `query.ts` | Rule scans, structural search and rewrite, English queries |
| `docscheck.ts` | Docs drift check (did the docs change with the code?) |
| `pi.ts` | Drives the AI agent process over JSON lines |
| `openwiki.ts`, `workspaces.ts` | Docs wiki CLI and multi-repo workspaces |
| `terminal.ts` | Terminal backends (node-pty, python, script, pipes) |
| `tests/` | Detects and runs the project's tests |

Entry point: `main.ts`. Depends on `src/shared/`. Never put the AI token in argv, logs or the renderer.
