# High-level design

```mermaid
flowchart LR
  subgraph Renderer
    UI[Workbench: activity bar, side views, panels]
    G[Graph view]
    P[Palette + keybindings]
  end
  subgraph Main
    IPC[IPC handlers]
    IDX[Indexer + rules + patterns]
    WS[Workspaces]
    TERM[Terminals]
    PI[pi session]
    OW[OpenWiki runner]
    SEC[Settings + secrets]
  end
  UI <-->|window.atlas| IPC
  G --- UI
  P --- UI
  IPC --> IDX
  IPC --> WS
  IPC --> TERM
  IPC --> PI
  IPC --> OW
  IPC --> SEC
  IDX -->|ast-grep napi / CLI, git| FS[(Repository)]
  WS --> OWREG[(OpenWiki registry)]
  OW -->|openwiki CLI| FS
  PI -->|JSONL RPC| AGENT[pi + extension]
  AGENT -->|atlas_* tools| IDX
  AGENT --> LLM[(Model provider)]
  CLI[codeatlas CLI + MCP] --> IDX
```

## Interactions
- **Open repo:** UI → `indexRepo` → indexer → index back to UI; watcher optional (auto-sync).
- **Rules and docs findings:** produced during indexing; shown by the Findings view and the Inspector.
- **AI request:** UI → `aiStart` → `PiSession` spawns pi (env: provider, token; extension, skill) → events stream back → proposals drawn, diffs listed.
- **Wiki:** UI → `wikiRun` → terminal session running `openwiki` with the AI env → registry read afterwards.
- **Workspaces:** registry → member indexes → merged graph → AI links applied on load.

## Deployment
Packaged by electron-builder (`dist/node`, `dist/web`, `rules`, `schema`, `skills`; ast-grep and node-pty unpacked). OpenWiki and pi are used from `PATH` or a pinned `npx`; Node ≥ 22.22 is required for them, not for the app.

## External integrations
git, OpenWiki, pi, the model provider (through those tools), the OS keychain (safeStorage), the user's editor (`editor -g file:line`).
