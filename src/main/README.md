# src/main

The Electron main process: owns the file system, child processes and secrets; the renderer reaches it only through the typed IPC bridge.

| File / folder | What it does |
| --- | --- |
| `main.ts`, `menu.ts`, `paths.ts` | Window, native menu, app paths |
| `ipc.ts` | Electron adapter: serves every channel of `src/core/service.ts` over IPC, with Electron dialogs and paths |
| `settings.ts`, `secrets.ts` | Persistent settings; encrypted token storage |
| `store.ts` | Cached index and sync state per repository |
| `indexer/` | Builds the graph from source (ast-grep language packs) |
| `rules.ts`, `patterns.ts`, `query.ts` | Rule scans, structural search and rewrite, English queries |
| `ruleset.ts` | A project's rule set: default / project / built-in rules, overrides, `codeatlas/rules.yml` |
| `design.ts` | `codeatlas/design.yml`: parse, validate, write, defaults; attach the design analysis |
| `git.ts` | Source control through the system git (no shell); worktrees, a worktree's patch and applying / reverting patches for remote tasks |
| `docscheck.ts` | Docs drift check (did the docs change with the code?) |
| `pi.ts` | Drives the AI agent process over JSON lines |
| `openwiki.ts`, `workspaces.ts` | Docs wiki CLI and multi-repo workspaces |
| `terminal.ts` | Terminal backends (node-pty, python, script, pipes) |
| `tests/` | Detects and runs the project's tests |

Entry point: `main.ts`. Depends on `src/shared/`. Never put the AI token in argv, logs or the renderer.
