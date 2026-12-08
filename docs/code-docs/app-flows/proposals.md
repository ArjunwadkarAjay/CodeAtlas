# App flow — Proposals

Reviewable change plans drawn on the graph (overlay), review, unload.

Cockburn style, user-goal level. Short on purpose.

## Use case: Review a change plan on the graph

- **Primary actor:** Reviewer
- **Scope:** Proposals view
- **Level:** User goal
- **Stakeholders and interests:** Reviewer wants to judge a change before code exists
- **Preconditions:** A proposal JSON exists (written by a person or the AI)
- **Trigger:** Reviewer loads a proposal

**Main success scenario**

1. The system validates it and draws additions, removals and modifications.
2. The reviewer reads the plan document.
3. The reviewer accepts or rejects changes.
4. The reviewer unloads the proposal when done.

**Extensions**

- 1a. The file is invalid: errors are shown.
- 4a. Unload clears colours, badges, heat and review state.

**Postconditions:** The graph is back to the code-only state.

**App logic:** `proposal.apply` copies the index and overlays changes; `pruneHeat` clears stale heat on every recompute.

## Use case: Step through a proposal in review order

- **Primary actor:** Reviewer
- **Scope:** Proposals view and graph
- **Level:** User goal
- **Stakeholders and interests:** Author (human or AI) wants changes read in a sensible order; Reviewer wants one change at a time
- **Preconditions:** A proposal is loaded; its changes may carry `seq`
- **Trigger:** Reviewer loads the proposal (or picks it in the list)

**Main success scenario**

1. The system starts the review at the change with the lowest `seq` and shows the review bar (`◀ 1 / 7 ▶`).
2. The reviewer reads the change in the Inspector (rationale, code, before/after) and sees its node or edge framed on the graph.
3. The reviewer presses Alt+→ (or `]`) to go on, Alt+← (or `[`) to go back.
4. The reviewer presses A to accept or X to reject; the system records it and moves to the next change.
5. At the last change the reviewer saves the reviewed proposal or exits review.

**Extensions**

- 1a. No `seq` given: file order is used (numbers are assigned on load).
- 2a. The node or edge does not resolve: the Inspector shows the warning and the step still counts.
- 5a. The reviewer unloads the proposal: the bar, colours and heat disappear.

**Postconditions:** Each change has an accept/reject decision; nothing is written until "Save reviewed proposal…".

**App logic:** `orderedChanges` (proposal.ts) is the only source of order; `stepTo` (app.ts) sets `reviewKey`, calls `focusChange`, opens the lowest common container for edges and `graph.fitTo`s the ends; `decide` calls `setReview` then `stepTo(next)`.

## Use case: Verify a proposal against the standards
1. The user loads a proposal (or the AI writes one). With Settings ▸ Standards ▸ Proposals on Verify (default), the system verifies it; the user can also press Verify (Ctrl/Cmd+Alt+V).
2. The system applies each non-rejected change's code to a scratch copy and runs the project's rules on the files as they would be; it runs the design analysis (design.yml) on the graph with and without the proposal.
3. The proposal card says "Meets your standards" or "N changes break your standards" with the findings grouped by rule; each change row shows a shield (pass), a warning with a count (fail) or – (no code).
4. With "Verify and auto-approve", passing changes nobody reviewed are accepted; the user reviews the rest.
5. Revise with AI starts a Propose chat for a revised proposal without the findings. Nothing is written until Apply.

Requirements: [ears/proposals.md](../ears/proposals.md) · [terms](../terms.md)

## Use case: Review a change in the Inspector, plan first or change first

- **Primary actor:** developer · **Scope:** Code Atlas (graph, Inspector, Proposals view, Flow view) · **Level:** user goal
- **Stakeholders and interests:** developer — see each change where it lands, decide fast; reviewers — compact, not wordy.
- **Screen / entry point:** review bar (arrows), Proposals view rows, Flow ▸ Plan ▸ Review, AI chat "Review changes" / "Show as proposal".
- **Preconditions:** a proposal is loaded (from a file, the assistant, or built from changes).
- **Trigger:** the developer presses Next (Alt+→) or picks a change.

**Main success scenario**
1. The system selects the change's node on the graph (both ends for a link), highlights it and fits the view.
2. The Inspector shows the change card: `+ add function qualifiesForFreeShipping`, its code shape, one line of why, the verification verdict and the changed lines.
3. The developer accepts (A) or rejects (X); the system moves to the next change.
4. After the last change the developer applies the accepted changes (no AI) or asks the assistant to implement them.

**Extensions**
- 1a. The change's node is not in the graph (e.g. a delete with no target): the card still shows, with the warning.
- 2a. Change first: the assistant already edited the code; the proposal is built from the edits (status applied) and Reject reverts that file's hunk.
- 2b. A malformed AI proposal: fields are coerced; what cannot be read is a warning, the walk continues.

**Postconditions:** each change is accepted or rejected; the decision is kept with the proposal.

**App logic:** `shared/proposal.ts` (`canonicalOp`, `canonicalChange`, per-change try/catch in `apply`), `shared/changeview.ts` (`changeLabel`, `changeShape`, `proposalTree`), `shared/fromchanges.ts` (`proposalFromChanges`), `renderer/js/sidebar.ts showChange`, `renderer/js/app.ts stepTo / focusChange` · requirements PRP-019…023

## Use case: See what a proposal does without its code
- **Actor:** reviewer
- **Goal:** judge the intent of a plan before looking at code
- **Scope:** the chat's proposal card (Intent), "Show Proposal Intent"; in the IDE the Proposals view
- **Trigger:** a proposal is loaded or arrives from the chat

### Main flow
1. The reviewer opens Intent: one row per change with the symbol, file, action, shape before and after, impact and state.
2. They accept or reject changes in Review; Intent shows the decisions.
3. Apply shows the code and writes the accepted changes; Intent then shows them as applied.

### Alternative flows
- **Conflict:** a file changed since the proposal: its change is "conflict" and Apply leaves that file alone.
- **No code:** a change without code stays pending and is listed for the AI by Apply.
