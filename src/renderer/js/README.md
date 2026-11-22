# src/renderer/js

The UI: ES modules in a sandboxed window.

| File | What it does |
| --- | --- |
| `app.ts` | Startup, state, commands, settings, review stepper |
| `workbench.ts`, `dock.ts`, `layout.ts`, `commands.ts` | Activity bar and side views, movable panels, saved layout, command palette and keys |
| `graphview.ts`, `filters.ts`, `hovercard.ts` | The graph canvas, filter chips, hover cards |
| `sidebar.ts`, `planview.ts` | Inspector and plan document |
| `patterns.ts`, `search.ts`, `select.ts` | Code search (and English queries), symbol search, custom dropdowns |
| `ai.ts`, `wiki.ts` | AI tab (plan, auto, docs, docs check) and docs wiki view |
| `context.ts`, `util.ts`, `icons.ts`, `palette.ts` | Shared state, DOM helpers, icons, colours |

Entry point: `app.ts` (`boot`). Talks to the main process only through `window.atlas`. Covered by `tests/e2e`.
