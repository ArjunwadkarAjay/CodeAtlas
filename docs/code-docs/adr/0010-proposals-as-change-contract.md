# ADR 0010 — Proposals are the change contract
**Status:** accepted
**Context:** Changes (human or AI) should be reviewed on the structure before code is written.
**Decision:** A `codeatlas.proposal/v1` JSON (plan + node/edge changes) is drawn as an overlay, reviewed per change, and unloaded cleanly; AI Plan mode produces one; Auto mode can implement accepted changes.
**Consequences:** One format for people and the agent; overlay is rebuilt from the base index so unloading cannot leave residue (heat is pruned explicitly).
