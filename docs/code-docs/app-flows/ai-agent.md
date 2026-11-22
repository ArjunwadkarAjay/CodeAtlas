# App flow — AI Agent

pi coding agent: Plan and Auto modes, documentation tasks, cross-repo link suggestions.

Cockburn style, user-goal level. Short on purpose.

## Use case: Ask the agent to plan, change or document

- **Primary actor:** Developer
- **Scope:** AI tab
- **Level:** User goal
- **Stakeholders and interests:** Developer wants accurate help using the graph
- **Preconditions:** Provider and token are set (or pi is configured)
- **Trigger:** Developer sends a request

**Main success scenario**

1. The system starts pi with the Code Atlas tools.
2. In Plan mode the agent investigates and submits a proposal; in Auto mode it edits files.
3. Touched nodes light up; tool calls are listed.
4. The developer reviews the proposal or the diffs and reverts if needed.

**Extensions**

- 2a. The provider fails: the error is shown.
- 4a. The developer applies the accepted proposal changes with the AI.

**Postconditions:** Edits are snapshotted and revertible; the repository is re-indexed.

**App logic:** `PiSession` (pi.ts) speaks JSONL RPC; `src/pi/extension.ts` registers `atlas_*` tools; snapshots live in the session folder.

Requirements: [ears/ai-agent.md](../ears/ai-agent.md) · [terms](../terms.md)
