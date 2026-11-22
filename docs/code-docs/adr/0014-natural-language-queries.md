# ADR 0014 — Natural-language queries
**Status:** accepted
**Context:** Structural patterns and rules are powerful but hard to write. The app already has an agent and its tools.
**Decision:** A short, read-only assistant session turns an English description into a pattern or rule. Its only way to answer is `atlas_submit_query`, which accepts a query only if it parses and runs on the repository. The renderer fills the editor, shows an explanation and the match count, and runs it. Saving a rule or applying a rewrite stays an explicit, confirmed user action.
**Consequences:** No new provider code; the user never receives a query that errors; zero matches are allowed but flagged to the agent; queries cost one model session each; without a provider the feature is disabled.
