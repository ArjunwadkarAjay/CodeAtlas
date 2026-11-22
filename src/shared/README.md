# src/shared

Pure code used by the main process, the renderer and the CLI: no Electron, no DOM.

| File | What it does |
| --- | --- |
| `types.ts`, `ipc.ts` | The index and proposal types; the IPC contract |
| `model.ts`, `aggregate.ts`, `impact.ts` | In-memory graph, level aggregation and docs coverage, impact analysis |
| `proposal.ts`, `diff.ts` | Proposal validation, ordering and overlay; unified diffs |
| `docstrings.ts`, `dirdoc.ts` | Docstring extraction and folder docs (README or package doc) |

Tested in `tests/unit`.
