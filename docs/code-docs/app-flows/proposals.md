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

Requirements: [ears/proposals.md](../ears/proposals.md) · [terms](../terms.md)
