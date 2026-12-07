# Architecture

## Processes
- **Core** (Node, `src/core`): every feature as a host-neutral table of channels (`createCore(host)`, ADR 0042). The Electron main process, the Code OSS extension and `codeatlas serve` all call it.
- **Main** (Node, `src/main`): indexing, rules, patterns, file access, terminals, child CLIs (OpenWiki, pi), settings, secrets; `ipc.ts` serves the core's channels over Electron IPC.
- **Preload** (`src/preload`): the only bridge, a typed `window.atlas` with allow-listed channels.
- **Renderer** (`src/renderer`): sandboxed page, `contextIsolation`, strict CSP; graph, panels, palette. No Node.
- **Child processes:** `ast-grep` CLI (scan), `git` (ignore checks, status), `openwiki`, `pi` (with `src/pi/extension.ts` loaded), test runners, shells. All spawned without a shell, with argument arrays.
- **CLI** (`src/cli`): `codeatlas` and an MCP server, sharing the main-process modules (no Electron).

## Data flow
1. Folder → `listTree` (git/ignore) → per-file facts (ast-grep) → resolver → `buildIndex` → scan rules → `attachScan` → `codeatlas.index/v1`.
2. Index → renderer → `createModel` → `computeLevel` → Cytoscape.
3. Proposals/AI proposals → `proposal.apply` → overlay model.
4. Workspaces: OpenWiki registry → per-repo indexes → `mergeIndexes` → cross-repo links + accepted AI links.

## Storage
| What | Where |
| --- | --- |
| Index, sync state, fact cache | `~/.cache/codeatlas/<hash>/` (`CODEATLAS_CACHE_DIR`) |
| Workspace graphs | `~/.cache/codeatlas/workspaces/<id>/index.json` |
| Accepted AI links | `~/.codeatlas/links/<workspace id>.json` (`CODEATLAS_HOME`) |
| Settings, layout, keybindings | `<userData>/settings.json` |
| AI token (encrypted) | `<userData>/secrets.json` |
| AI sessions (proposals, snapshots) | `<userData>/ai/session-*/` |
| Wikis | `<repo>/openwiki/` (OpenWiki) ; registry `~/.openwiki` |
| Project rules | `<repo>/codeatlas/rules/` |

Code Atlas writes nothing into a repository except what the user asks for (an applied rewrite, an Auto-mode edit, OpenWiki's own output).

## Security boundaries
- Renderer has no Node; every call is a named IPC channel; file reads are restricted to opened repositories.
- The AI token is decrypted only in main and only put into child environments; output is redacted.
- Test commands come from detection or settings, never from proposal or AI content.
- The agent has no shell tool; Auto edits are snapshotted.
- Navigation away from the app page is blocked.
