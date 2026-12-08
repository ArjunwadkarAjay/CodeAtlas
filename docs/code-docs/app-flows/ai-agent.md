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

## Use case: Ask the chat for a change — it follows the flow
- **Primary actor:** Developer · **Screen:** AI tab (chat) with its loop strip; Flow view in the centre
- **Preconditions:** a repository is open; the AI engine is set up. Settings ▸ Standards ▸ *How changes are made* is Plan first, Plan then implement, or Change first.
- **Trigger:** the developer sends a change request.

**Main success scenario** (Plan first)
1. The chat's loop strip appears at **Plan — the assistant is planning…** (Ask and, with behaviour docs, Understand are ticked).
2. The proposal arrives: it is drawn on the graph and shown as a tree; the strip turns amber, **Plan — waiting for your review · Your turn**.
3. The developer steps through it in the Inspector, then presses **Implement with AI**; the same chat continues in Agent mode at **Implement**.
4. Files change (**Implement — 2 files changed**); tests run (**Test**); the standards and docs checks run (**Verify** / **Document** when something needs attention).
5. The run settles with everything passing: **Commit — ready to commit**; the developer commits in Source control. The next request starts a new round of the loop.

**Extensions**
- 1a. The assistant asks questions ("Q:" lines): **Ask — waiting for your answers**; the developer answers and it goes on.
- 2a. *Plan, then implement*: no waiting — the strip moves to **Implement** and the chat implements the plan once the planning turn ends.
- 2b. *Change first*: the chat starts in Agent mode, edits directly, and the proposal built from the edits is marked as the plan.
- 3a. **Apply** (no AI) instead: the proposal's own code is written after a per-file review.
- 4a. Findings against the standards: **Verify — 2 findings**; Fix as per standards fixes them in the same chat.
- 5a. Nothing changed (a question): **Ask — answered, nothing changed**.
- 6b. Chat list: beside the conversation the developer sees the chats grouped as **Needs you** (amber, *Your turn*), **Working** and **Recent**; the AI tab shows how many other chats need them. Selecting a row opens that chat. A chat that asks questions or stops with an error while not shown moves under Needs you too.
- 6a. Several chats: the developer switches to another chat while the first plans. The first chat's plan does not take over the graph: it waits (toast; ◆ in the chat picker; the strip says **1 other chat · 1 waiting for you**; the Flow view lists the chats with their stages). Opening it — from the strip, the picker or the Flow view's chat chips — loads the plan with Review / Apply / Implement with AI. With *Plan, then implement* the first chat implements its plan in the background instead.

**Postconditions:** the strip and the Flow view show where the chat is; every edit is revertible.

**App logic:** `flowstate.ts` keeps one stage per chat; `ai.ts` (`beginStage`, `trackStage`, `settleStage`, `implementHere`) moves it on the chat's events; the strip (`renderStrip`) and `flow.ts` read it.

## Use case: Give any agent Code Atlas over MCP
- **Actor:** developer using an MCP client (Claude Code, an editor, VS Code's agent mode)
- **Goal:** the agent answers from the code graph and proposes changes, without the app
- **Scope:** `codeatlas mcp` (stdio) or `codeatlas mcp --http`
- **Trigger:** the client starts the server, or connects to its URL

### Main flow
1. The client starts `codeatlas mcp` in the repository (plan mode).
2. It lists the tools, reads the `codeatlas` skill (resource or prompt) and calls atlas_search / atlas_read / atlas_impact.
3. Changes come back as proposals (atlas_propose) for review in the app or the IDE.

### Alternative flows
- **HTTP:** `codeatlas mcp --http` prints its URL and where the token is; the client sends `Authorization: Bearer <token>`.
- **Auto mode:** `--mode auto` adds atlas_rewrite; files changed are snapshotted outside the repository.
- **Outside the repository:** a path argument outside it is refused.
- **In the IDE:** VS Code lists "Code Atlas (<folder>)" under MCP servers; `codeatlas.mcpMode` picks plan or auto.

## Use case: Chat with @codeatlas in VS Code's chat view
- **Actor:** developer in Code Atlas on Code OSS (desktop or browser)
- **Goal:** plan or make a change with the Code Atlas agent, in VS Code's own chat
- **Scope:** the `@codeatlas` participant (`ide/extensions/codeatlas/src/chat/participant.ts`), the Flow view, the core's AI sessions
- **Trigger:** the developer types in the chat view (Code Atlas is the default agent)

### Main flow
1. The developer asks in Ask mode (or `/propose`): the chat's agent starts in Plan mode and answers; its tool calls show as steps ("Searching the code: formatMoney" → "Searched the code: formatMoney").
2. The plan's proposal appears once the turn ends, with **Review proposal** and **Show intent (no code)**; the follow-up **Implement this plan** is offered.
3. The developer reviews it in the Proposals view, then asks in Agent mode (or `/agent`): the same chat's agent restarts in Agent mode and edits.
4. The changed files are listed with **Show changes** (VS Code's multi-diff: before the chat vs now) and **Revert all**; the standards, docs and wiki checks of the changes follow.
5. The Flow view shows the chat at **Commit — ready to commit**.

### Alternative flows
- **Slash commands:** `/fix` (the findings of the referenced files), `/docs`, `/tests`, `/design`, `/find`, `/wiki` pick the mode and the instruction.
- **Model:** the model picker's Code Atlas entries choose the engine's model for the chat.
- **Cancel:** the stop button aborts the turn.
- **Several chats:** each VS Code chat is its own session; the Flow view's selector switches between them and its badge counts the ones waiting.
- **Revert:** Revert all asks for confirmation, then restores every file the chat changed.

**App logic:** `src/shared/chatbridge.ts` (`chatRequest`, `translate`, `followups`, `flowModel`, `originalText`); the core's `ai:start` / `ai:prompt` / `ai:event` / `ai:session`; `views/flow.ts`; ADR 0046.
