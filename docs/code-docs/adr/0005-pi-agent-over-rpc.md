# ADR 0005 — pi agent over RPC with a Code Atlas extension
**Status:** accepted
**Context:** The AI should use our graph, findings, ast-grep and wiki, and its edits must be reviewable.
**Decision:** Run pi in RPC mode with an extension registering `atlas_*` tools. Plan mode is read-only and ends with a proposal; Auto mode edits with snapshots. No shell tool in either mode.
**Consequences:** Clear, testable boundary (fake model in tests); edits revertible; pi must be installed or fetched with `npx`.
