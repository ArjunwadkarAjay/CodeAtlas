# src/renderer/js

The UI: ES modules in a sandboxed window.

| File | What it does |
| --- | --- |
| `app.ts` | Startup, state, commands, settings, review stepper |
| `workbench.ts`, `dock.ts`, `layout.ts`, `commands.ts` | Activity bar and side views, movable panels, saved layout, command palette and keys |
| `graphview.ts`, `filters.ts`, `hovercard.ts` | The graph canvas, filter chips, hover cards |
| `sidebar.ts`, `planview.ts` | Inspector and plan document |
| `patterns.ts`, `search.ts`, `select.ts` | Code search (and English queries), symbol search, custom dropdowns |
| `ai.ts`, `wiki.ts` | AI tab (plan, auto, docs, docs check, fix together / fix queue) and the Docs view (code documentation, docs wiki, workspaces) |
| `findings.ts`, `rules.ts` | Findings view (grouped, selectable, fix with AI) and its Rules sub-tab (project rule set) |
| `design.ts` | Design view (overview, layers & cycles, hotspots & patterns, design.yml config) |
| `idegraph.ts` | The entry of the Code OSS shell's graph webview: the graph modules driven by messages from the extension (index, settings, commands, heat, highlights) instead of the app |
| `designoverlay.ts` | The Design overlays of the graph (instability, layers, cycles, hotspots, patterns) and a node's one-line design summary, as a leaf module the graph, its hover card and the IDE's graph webview share |
| `intentview.ts` | A proposal's intent table in the chat (no code; states from the review and from what Apply would find) |
| `editor.ts`, `scm.ts` | Monaco editor (save, conflicts, diff, change marks) and the Source control view |
| `context.ts`, `util.ts`, `icons.ts`, `palette.ts` | Shared state, DOM helpers, icons, colours |

Entry point: `app.ts` (`boot`). Talks to the main process only through `window.atlas`. Covered by `tests/e2e`.
