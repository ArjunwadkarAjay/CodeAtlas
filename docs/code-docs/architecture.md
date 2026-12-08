# Architecture

## Processes
- **Core** (Node, `src/core`): every feature as a host-neutral table of channels (`createCore(host)`, ADR 0042). The Electron main process, the Code OSS extension and `codeatlas serve` all call it.
- **Main** (Node, `src/main`): indexing, rules, patterns, file access, terminals, child CLIs (OpenWiki, pi), settings, secrets; `ipc.ts` serves the core's channels over Electron IPC.
- **Preload** (`src/preload`): the only bridge, a typed `window.atlas` with allow-listed channels.
- **Renderer** (`src/renderer`): sandboxed page, `contextIsolation`, strict CSP; graph, panels, palette. No Node.
- **Child processes:** `ast-grep` CLI (scan), `git` (ignore checks, status), `openwiki`, `pi` (with `src/pi/extension.ts` loaded), test runners, shells. All spawned without a shell, with argument arrays.
- **CLI** (`src/cli`): `codeatlas` and an MCP server, sharing the main-process modules (no Electron).
- **Code OSS shell** (`ide/`, ADR 0043): Code OSS 1.149 fetched into `ide/.upstream` (never committed) plus a `product.json` overlay, at most five numbered patches, and the built-in extension `ide/extensions/codeatlas`, which runs a copy of the engine through the core service in the extension host (server side in the browser). VS Code's chat view hosts the `@codeatlas` default participant. Its native views (Findings, Rules, status bar) read the index through an `AtlasStore` (`ide/extensions/codeatlas/src/store.ts`) and change things only through core channels. The graph family, Code Search and Flow are webviews; every other screen is a native contribution (tree views, Problems, Test Explorer, multi-diff, Settings, walkthrough). The Electron app's AI actions open the chat with the request (`chat/actions.ts`).
- **Remote server** (`codeatlas serve`, ADRs 0047, 0048): one repository served over HTTP to paired IDEs and CLIs; agent tasks run in git worktrees outside the repository and come back as patches or proposals; signed GitHub / Linear / Jira webhooks start Plan tasks flagged for review.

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
| IDE: AI token, remote session tokens | VS Code SecretStorage (`codeatlas.aiToken`, `codeatlas.remote:<url>`) |
| Server: settings, webhooks | `~/.config/codeatlas/serve/` (`CODEATLAS_SERVE_DIR`): `settings.json`, `serve.yml` |
| Server: task worktrees | `<cache>/worktrees/<repo hash>/<task>` |
| CLI: paired servers, applied patches | `<cache>/remotes.json` (0600), `<cache>/applied/` |

Code Atlas writes nothing into a repository except what the user asks for (an applied rewrite, an Auto-mode edit, OpenWiki's own output).

## Security boundaries
- Renderer has no Node; every call is a named IPC channel; file reads are restricted to opened repositories.
- The AI token is decrypted only in main and only put into child environments; output is redacted.
- Test commands come from detection or settings, never from proposal or AI content.
- The agent has no shell tool; Auto edits are snapshotted.
- Navigation away from the app page is blocked.
