# EARS — Graph & Navigation

Draw one level of the graph, drill in and out, filter, search.

EARS patterns: **Ubiquitous** "The system shall …"; **Event-driven** "When …"; **State-driven** "While …"; **Unwanted** "If … then …"; **Optional** "Where …". Code: `src/shared/aggregate.ts`, `src/shared/model.ts`, `src/renderer/js/{graphview,filters,search,app}.ts`.

| ID | EARS type | Requirement | Verified by |
| --- | --- | --- | --- |
| GRF-001 | Ubiquitous | The system shall show only the children of the current container and roll every edge between visible subtrees up onto the visible boxes with counts. | graph.test: computeLevel |
| GRF-002 | Event-driven | When the user double-clicks a box with children, the system shall open it and update the breadcrumbs. | e2e: Graph navigation |
| GRF-003 | Event-driven | When the user presses Backspace or runs "Up One Level", the system shall open the parent container. | e2e: Graph navigation |
| GRF-004 | State-driven | While a kind, relation or confidence chip is off, the system shall hide matching nodes or edges. | e2e: Graph navigation |
| GRF-005 | Optional | Where "Strongest only" is selected, the system shall draw one link per pair of boxes, preferring proposal changes, then count, then relation priority. | graph.test |
| GRF-006 | Event-driven | When the user searches (Mod+P, Mod+K or /) and picks a result, the system shall open its container and select it. | e2e: Graph navigation |
| GRF-007 | Ubiquitous | The system shall hide absent kinds and relations behind "Show all kinds and relations". | — |
| GRF-008 | Ubiquitous | The system shall show finding counts (⚑ rules, ✎ docs) on boxes, rolled up from their subtree. | rules.test: badges; e2e: Findings |
| GRF-009 | Event-driven | When the layout command changes the layout, the system shall re-run the layout without losing the selection. | e2e: Graph navigation |

Back to [terms](../terms.md) · flow: [app-flows/graph-navigation.md](../app-flows/graph-navigation.md)
