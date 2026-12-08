# 0045 — Explicit session state in the core

**Status:** accepted

**Context:** The chat's loop strip and the Flow view guessed where a chat was (Plan, Implement, Verify…) from events seen by one window (`ai.ts` `beginStage` / `trackStage` / `settleStage`). Another shell (the IDE, `codeatlas serve`) or a reload saw nothing; proposals appeared while a Plan turn was still working; the rules (no empty proposal, explicit Plan → Agent) lived only in UI code.

**Decision:**
- `src/shared/session.ts` is the model: one `SessionState` per chat (mode, stage, note with values, waiting, stages passed, busy, touched files, recent tool calls, last test run, proposal and whether its turn settled, worktree, error). `reduce(state, event)` moves it on the chat's events; `begin`, `setStage` and `switchMode` are the explicit actions.
- The core service keeps the states, reduces every AI event it sends, starts a round on `ai:prompt` and sends each change as the `ai:session` event; `ai:sessions` lists them and `ai:sessionSet` records a user action (Apply, Ignore findings…).
- In Plan mode the core sends a turn's proposals when the turn settles (before the `settled` event). A mode switch is recorded only with a reason (`user` or `setting`).
- The Electron renderer's `flowstate.ts` mirrors the core's states (translating the note) instead of inferring them.

**Consequences:** every shell shows the same stage for the same chat, including after a reload; the Flow, the IDE's chat and remote sessions (ADR 0046) read one model. The proposal-only intent view (`src/shared/schemaview.ts`) completes the "proposal and schema display" items: intent without code, states pending / accepted / rejected / conflict / applied, code only in Review and Apply.
