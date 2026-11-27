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

## Use case: Keep the assistant's changes to the project's standards
1. The user asks for a change in Agent mode. When the run ends, the system checks the changed files against the rules (as they were when the chat started vs now) and design.yml (the graph before vs after).
2. Nothing new: the chat shows "Meets your standards".
3. New findings and Settings ▸ Standards ▸ "Check and ask me": the chat shows them grouped by rule with Fix as per standards and Ignore.
4. "Check and fix automatically": the same chat is asked to fix them (at most 2 rounds in a row; the user writing resets it), then the check runs again.
5. A chat working in the background does the same; with "ask" it is marked with news and a toast says so.
