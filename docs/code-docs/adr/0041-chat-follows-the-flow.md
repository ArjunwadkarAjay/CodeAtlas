# 0041 — The chat follows the flow; plan first, plan then implement, change first; tested releases

**Status:** accepted

**Context:** The Flow view showed the AI SDLC, but the chat — where changes are actually requested — did not say where a request was, and "plan first" did not decide whether the assistant waited after its plan. Releases were built without running the tests.

**Decision:**
- One stage record per chat (`src/renderer/js/flowstate.ts`: stage, note, waiting, stages passed). `ai.ts` moves it on the chat's own events (request, questions, proposal, file changes, test runs, standards / docs / wiki checks, settle), also for chats that are not shown. The chat's loop strip and the Flow view read the same record, so they never disagree.
- `settings.proposalFlow` has three values: `plan-first` (wait after the plan; Implement with AI continues in the same chat), `plan-continue` (implement a Propose-mode plan as soon as its turn settles; only a Propose plan goes on, so it cannot loop), `change-first` (Agent edits; the proposal is built from the edits). New chats start in the matching mode; the mode buttons still override per chat.
- CI runs on Linux (all checks + e2e), macOS and Windows (typecheck, unit, rules:check, packaging smoke). The Release workflow calls CI first and only then builds the installers on each system; on a tag they go to a draft release with SHA256SUMS, by hand they are workflow artifacts.

**Consequences:** stage changes are heuristic (from events, not from the model's own statement of its stage); the note text says what was observed. e2e runs only on Linux (Electron under xvfb); macOS and Windows are covered by unit tests and a packaging build.
