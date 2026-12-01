# ADR 0012 — Proposal change order via `seq`
**Status:** accepted
**Context:** Reviewers read changes best in dependency order (foundations, callers, tests), which differs from the order an author happened to write them. AI-authored proposals especially benefit from being reviewed as a sequence.
**Decision:** An optional positive integer `seq` on each change defines review order; `orderedChanges` is the only place that sorts. Missing or invalid values fall back to file order after the numbered changes; duplicates warn but never reject. The app starts review at change 1 and steps with Alt+←/→ (rebindable commands); the AI is told to number changes.
**Consequences:** Old proposals work unchanged; reviewers get a guided walk; authors must keep `seq` coherent (validation warns); the stepper adds renderer state (`reviewKey`) that must be cleared on unload.
