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

## Code OSS shell and remote server

```mermaid
flowchart LR
  subgraph Browser or desktop
    WB[VS Code workbench: chat view, tree views, Problems, Test Explorer, SCM]
    WV[Webviews: graph family, Code Search, Flow]
  end
  subgraph Extension host (server side in the browser)
    EXT[codeatlas extension: AtlasStore, views, chat participant, actions]
    CORE[src/core createCore]
  end
  subgraph Server (optional)
    SRV[codeatlas serve: pairing, tasks, /mcp]
    HOOK[/hooks/github, linear, jira]
    WT[(git worktrees)]
  end
  WB <--> EXT
  WV <-->|postMessage| EXT
  EXT --> CORE
  CORE --> IDX2[Indexer, rules, design, pi / ACP agent]
  EXT -->|session token| SRV
  PM[GitHub / Linear / Jira] -->|signed webhook| HOOK
  HOOK --> SRV
  SRV --> WT
```

## Interactions
- **Open repo:** UI → `indexRepo` → indexer → index back to UI; watcher optional (auto-sync).
- **Rules and docs findings:** produced during indexing; shown by the Findings view and the Inspector.
- **AI request:** UI → `aiStart` → `PiSession` spawns pi (env: provider, token; extension, skill) → events stream back → proposals drawn, diffs listed.
- **Wiki:** UI → `wikiRun` → terminal session running `openwiki` with the AI env → registry read afterwards.
- **Workspaces:** registry → member indexes → merged graph → AI links applied on load.
- **IDE chat:** VS Code chat → `@codeatlas` participant → `aiStart` / `aiPrompt` on the core → `aiEvent` translated to chat parts (`shared/chatbridge.ts`) → proposal / changes buttons (ADR 0046).
- **Remote task:** IDE or CLI → `POST /tasks` → worktree at HEAD → the same core agent → the client fetches the patch or proposal and applies it three-way (ADR 0047). A labelled ticket does the same through a signed webhook, as a Plan task flagged for review (ADR 0048).

## Deployment
Packaged by electron-builder (`dist/node`, `dist/web`, `rules`, `schema`, `skills`; ast-grep and node-pty unpacked). OpenWiki and pi are used from `PATH` or a pinned `npx`; Node ≥ 22.22 is required for them, not for the app.

## External integrations
Code OSS (the IDE shell, ADR 0043), GitHub / Linear / Jira webhooks (ADR 0048), git, OpenWiki, pi, the model provider (through those tools), the OS keychain (safeStorage), the user's editor (`editor -g file:line`).
