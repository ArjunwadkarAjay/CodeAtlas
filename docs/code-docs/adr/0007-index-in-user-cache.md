# ADR 0007 — Index in the user cache; nothing written to repositories
**Status:** accepted
**Context:** Earlier versions wrote `codeatlas/` wiki files and an AGENTS.md block into repos.
**Decision:** Keep index, state and fact cache under `~/.cache/codeatlas`; durable AI links under `~/.codeatlas`; repositories only change on explicit user actions.
**Consequences:** Clean repos; caches can be deleted safely; sharing an index needs `codeatlas index --out`.
