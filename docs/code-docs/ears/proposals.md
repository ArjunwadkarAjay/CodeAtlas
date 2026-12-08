# EARS — Proposals

Reviewable change plans drawn on the graph (overlay), review, unload.

EARS patterns: **Ubiquitous** "The system shall …"; **Event-driven** "When …"; **State-driven** "While …"; **Unwanted** "If … then …"; **Optional** "Where …". Code: `src/shared/proposal.ts`, `src/renderer/js/{planview,sidebar,app}.ts`.

| ID | EARS type | Requirement | Verified by |
| --- | --- | --- | --- |
| PRP-001 | Event-driven | When a proposal is loaded, the system shall validate it and reject structurally invalid ones with errors. | graph.test: validate; e2e: Proposals |
| PRP-002 | Ubiquitous | The system shall draw proposed nodes and edges as added, removed or modified overlays on top of the unmodified graph. | graph.test: apply |
| PRP-003 | Event-driven | When a change is rejected in review, the system shall hide it from the merged view. | graph.test; e2e: Proposals |
| PRP-004 | Event-driven | When the plan document is opened, the system shall show what, why, how, steps, risks and testing. | e2e: Proposals |
| PRP-005 | Event-driven | When the active proposal is unloaded or switched, the system shall remove its status colours, changed badges, impact heat and review state. | e2e: Proposals |
| PRP-006 | Event-driven | When the user saves a reviewed proposal, the system shall write review decisions into the file. | — |
| PRP-007 | Ubiquitous | The system shall treat proposal content as data: never as test commands or shell input. | runtime.test |
| PRP-008 | Optional | Where a change has a positive integer `seq`, the system shall order changes by `seq` ascending, unnumbered ones after the numbered ones in file order, ties in file order. | review.test: orderedChanges; e2e: Proposal review stepper |
| PRP-009 | Ubiquitous | The system shall give every loaded change a stable review number and warn (not reject) on duplicate or invalid `seq` values. | review.test: normalize, validate |
| PRP-010 | Event-driven | When a proposal is loaded or selected, the system shall start the review at the first change in review order and show a review bar with position, title, accept, reject and exit. | e2e: Proposal review stepper |
| PRP-011 | Event-driven | When the user presses Alt+→ / ] (next), Alt+← / [ (previous), Alt+Shift+← / → (first, last), the system shall move to that change, select its node, show it in the Inspector and frame it; at the ends it shall stay put. | e2e: Proposal review stepper |
| PRP-012 | Event-driven | When the current change is an edge, the system shall open the lowest container holding both ends and fit the view to both. | e2e: Proposal review stepper |
| PRP-013 | Event-driven | When the user presses A or X (or the ✓ / ✕ buttons), the system shall accept or reject the current change and advance to the next. | e2e: Proposal review stepper |
| PRP-014 | Ubiquitous | The system shall list changes in review order with `#seq` badges and mark the current one. | e2e: Proposal review stepper |
| PRP-015 | Ubiquitous | The Proposals view shall show the active proposal as a card: picker, summary, review progress (accepted / rejected / to review), how many changes carry code, Apply and the plan; each change row shall show its order, operation, target, reason and icon Accept / Reject; the title bar shall offer Load, Plan and Apply. | e2e: Proposals |
| PRP-016 | Event-driven | When a proposal is loaded (Settings ▸ Standards ▸ Proposals is not Off) or the user chooses Verify, the system shall apply its non-rejected changes' code to a scratch copy, run the project's rules on the files as they would be, run the design analysis (design.yml) on the graph with and without the proposal, and mark each change pass, fail (with the findings it adds, grouped by rule) or not checked (no code); nothing is written to the repository. | standards.test; e2e: Verify a proposal |
| PRP-017 | Event-driven | When verification finishes and Proposals is set to Verify and auto-approve, the system shall accept the changes that pass and have no review decision, and leave the others for the user. | e2e: Verify a proposal |
| PRP-018 | Event-driven | When the user chooses Revise with AI on a failed verification, the system shall start a new Propose chat that asks for a revised proposal without those findings. | — |
| PRP-019 | Unwanted | If a proposal's changes carry objects, arrays or nulls where ids, docs or code are expected, or miss a target, the system shall coerce what it can and show a warning for the rest, and never stop loading or stepping through the proposal. | unit: changeview; e2e: View bar, proposals end to end |
| PRP-020 | Ubiquitous | A change's op may be written as `<verb>_<category>` (add / update / delete / move with a node kind or a relation, e.g. `add_function`, `delete_method`, `add_calls`); the system shall map it to the stored ops and label every change that way (`+ add function quote`). | unit: changeview; e2e: View bar, proposals end to end |
| PRP-021 | Event-driven | When the reviewer steps to a change, the system shall show it in the Inspector (label, code shape, why, verification, the changed code, Accept / Reject / Previous / Next) above the node's usual Inspector sections (as on a click), select and highlight it (both ends of a link) on the graph and fit the view to it. | e2e: View bar, proposals end to end |
| PRP-022 | Ubiquitous | The Proposals view, the chat and the Flow view shall show a proposal as a compact file-tree diff (+ new, - removed, ~ changed, → links) instead of prose. | unit: changeview; e2e: View bar, proposals end to end |
| PRP-023 | Optional | Where "How changes are made" is Change first, after the assistant edits code the system shall build a proposal from the changes (add / update / delete per symbol, new links) and show it for review; "Show as proposal" does it on demand. | unit: fromchanges; e2e: AI engines |
| PRP-024 | Optional | Where "How changes are made" is Plan first (the default), after the assistant's proposal the chat shall wait for the user (loop strip "Plan — waiting for your review · Your turn") and offer Review changes, Apply (no AI) and Implement with AI; Implement with AI shall continue in the same chat (Agent mode). | e2e: AI engines |
| PRP-025 | Optional | Where "How changes are made" is Plan, then implement, after a Propose-mode proposal the same chat shall implement the accepted changes in Agent mode as soon as the planning turn settles, without waiting; a proposal from the implementing turn shall not start another round. | e2e: AI engines |
| PRP-026 | Ubiquitous | A new chat shall start in Propose mode, or in Agent mode where "How changes are made" is Change first. | e2e: AI engines |
| PRP-027 | Event-driven | When the developer runs "Show Proposal Intent" (or Intent on the chat's proposal card), the system shall list each change's symbol, file, action, shape before and after, impact and state (pending, accepted, rejected, conflict, applied), without its code; the code diff is shown only by Review and Apply. | schemaview.test; e2e: Apply a proposal's code |
| PRP-028 | Unwanted behaviour | If a change's code no longer matches the file, then its state shall be "conflict" and Apply shall not write it; a change whose code is already in the file shall be "applied". | applycode.test; e2e: Apply a proposal's code |


Back to [terms](../terms.md) · flow: [app-flows/proposals.md](../app-flows/proposals.md)
