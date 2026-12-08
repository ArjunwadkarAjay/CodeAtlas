# src/shared

Pure code used by the main process, the renderer and the CLI: no Electron, no DOM.

| File | What it does |
| --- | --- |
| `types.ts`, `ipc.ts` | The index and proposal types; the IPC contract |
| `model.ts`, `aggregate.ts`, `impact.ts` | In-memory graph, level aggregation and docs coverage, impact analysis |
| `proposal.ts`, `diff.ts` | Proposal validation, ordering and overlay; unified diffs |
| `session.ts` | Where each chat (code session) is in the loop: explicit state the core keeps, moved by events and user actions |
| `chatbridge.ts` | How a chat client that is not the app (VS Code's chat view, the Flow view, a remote client) talks to a core AI session: slash commands and modes, events as chat parts, follow-ups, the Flow model, a changed file's original text |
| `schemaview.ts` | The proposal-only (intent) view: symbol, file, action, before / after, impact and state of each change, without code |
| `docstrings.ts`, `dirdoc.ts` | Docstring extraction and folder docs (README or package doc) |

Tested in `tests/unit`.
