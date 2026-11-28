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
| GRF-010 | Event-driven | When the pointer rests on a node for about 350 ms, the system shall show a hover card with kind, location, signature, docstring (or "No documentation"), contents, relation counts in and out, findings and proposal changes touching it. | review.test: describeNode; e2e: hover cards |
| GRF-011 | Event-driven | When the pointer rests on an edge, the system shall show its relation, number of underlying links, confidence mix and the first underlying links. | — |
| GRF-012 | Event-driven | When the pointer leaves the canvas or the view is panned, zoomed or dragged, the system shall hide the card; the card shall never intercept clicks. | e2e: hover cards |
| GRF-014 | Ubiquitous | The system shall draw, inside each box of a level, its contents to the "Inside boxes" depth (default 1 level, from Settings; 0 = closed), with every link rolled up to the innermost drawn boxes and no link between a box and the box drawn around it. | graph.test: inner contents; e2e: Graph navigation |
| GRF-015 | Ubiquitous | The system shall keep a box closed when it holds more than 40 visible parts, or when opening it would draw more than 400 boxes, and shall say how many boxes stayed closed in the status line. | graph.test: inner contents |
| GRF-016 | Event-driven | When the depth changes (graph filters, "Cycle Inside Boxes Depth" Mod+Alt+E, or Settings), the system shall redraw the level with boxes laid out inside boxes without overlaps. | e2e: Graph navigation |
| GRF-013 | Optional | Where hover cards are turned off with "Toggle Hover Cards", the system shall not show them. | e2e: hover cards |

Back to [terms](../terms.md) · flow: [app-flows/graph-navigation.md](../app-flows/graph-navigation.md)
