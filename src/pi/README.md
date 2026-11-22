# src/pi

The extension loaded by the AI agent: the `atlas_*` tools that let it read the graph, search structurally, propose changes, check docs and submit queries.

| File | What it does |
| --- | --- |
| `extension.ts` | Registers the tools; `CODEATLAS_MODE` selects plan (read-only), auto (edits, snapshotted) or query (English → pattern/rule) |

Started by `src/main/pi.ts` with the skills in `skills/`. There is no shell tool in any mode. Depends on `src/cli`, `src/main` and `src/shared`.
