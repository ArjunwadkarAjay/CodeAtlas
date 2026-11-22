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

Requirements: [ears/proposals.md](../ears/proposals.md) · [terms](../terms.md)
