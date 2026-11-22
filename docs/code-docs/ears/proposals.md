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

Back to [terms](../terms.md) · flow: [app-flows/proposals.md](../app-flows/proposals.md)
