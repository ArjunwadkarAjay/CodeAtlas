# EARS — Graph & Navigation

Draw one level of the graph, drill in and out, filter, search.

EARS patterns: **Ubiquitous** "The system shall …"; **Event-driven** "When …"; **State-driven** "While …"; **Unwanted** "If … then …"; **Optional** "Where …". Code: `src/shared/aggregate.ts`, `src/shared/model.ts`, `src/shared/views.ts`, `src/renderer/js/{graphview,filters,search,app,views,lens}.ts`.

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
| GRF-014 | Ubiquitous | The system shall draw, inside each box of a level, its contents to the default depth from Settings ("Graph: open boxes", 1 level; 0 = closed), with every link rolled up to the innermost drawn boxes and no link between a box and the box drawn around it. | graph.test: inner contents; e2e: Graph navigation |
| GRF-015 | Ubiquitous | The system shall keep a box closed by default when it holds more than 40 visible parts, or when opening it would draw more than 400 boxes, and shall say how many boxes stayed closed in the status line. | graph.test: inner contents |
| GRF-016 | Event-driven | When the developer clicks the ⊞ / ⊟ button in a box's top-right corner (or runs "Expand / Collapse Selected Box", Mod+Alt+E), the system shall open that box in place (whatever the depth or its size) or close it, keep the other boxes as they are and not change the selection; "Collapse All Boxes" closes every box and "Reset Boxes to the Default Depth" forgets the choices. | graph.test: overrides; e2e: Graph navigation |
| GRF-017 | Ubiquitous | The system shall open boxes by default (not by hand) smallest first — the ones adding the fewest links first — only while the level keeps at most "Graph: max links when opening boxes" links (Settings, default 150; 0 = no limit), keep the others closed with their ⊞ button, and say how many were kept closed in the status line. | graph.test: link budget; e2e: Views |
| GRF-018 | Event-driven | When the developer opens a box by hand, the system shall open it whatever the link limit. | graph.test: link budget; e2e: Views |
| GRF-019 | State-driven | While a level has more links than the limit, the system shall leave out links that are only name matches (ambiguous, no proposal change) and count them in the status line, until "Show / Hide Name-Only Links Over the Limit" is run. | e2e: Views (status line) |
| GRF-020 | Event-driven | When the developer opens or closes a box with ⊞ / ⊟ (or runs Collapse All / Reset Boxes), the system shall keep the zoom and pan and keep the toggled box (or the box nearest the middle of the view) where it was on screen. | views.test: anchor; e2e: Views |
| GRF-021 | Event-driven | When the developer picks a view (Graph, Canvas, Wheel, Districts; Mod+Shift+1…4, "View: Next View"), the system shall show the files of the scope in that view: Canvas as cards in columns by dependency depth, Wheel as a ring grouped by folder with dependencies as chords, Districts as a treemap with area = lines of code. | views.test; e2e: Views |
| GRF-022 | Event-driven | When the developer clicks a file in Canvas, Wheel or Districts, the system shall select it (Inspector), highlight what it imports and what imports it, and open it in the editor on double-click; double-clicking a folder in Districts opens it as the level. | e2e: Views |
| GRF-023 | Event-driven | When the developer Shift+clicks two files in Canvas, the system shall highlight the shortest dependency path between them. | views.test: shortest path |
| GRF-024 | Event-driven | When the developer picks a lens (Hotspots, Activity, Risk, Coverage, Instability, Cycles, Findings, Docs; "Lens: Choose…", Mod+Shift+K), the system shall colour every view by it, green to red, with a key, and colour each graph box by the highest value inside it. | e2e: Views |
| GRF-025 | State-driven | While "Views: scope" is "Level by level", every view shall show the current level (the breadcrumb); while it is "Full repository", every view shall show the whole repository, the graph opening boxes within the link limit and the current level's box. | e2e: Views |
| GRF-028 | Ubiquitous | The view bar shall show the lens picker in every view and, in the Graph view, the layout picker (Auto, Layered, Grid…) too. | e2e: Tests view |
| GRF-029 | State-driven | While the level is a file or a class (level by level), Canvas, Wheel and Districts shall show its symbols (functions, classes, types) and the calls and type uses between them, grouped by kind; double-clicking a unit with contents drills into it, like the Graph. | views.test: symbolGraph; e2e: Views |
| GRF-030 | Event-driven | When the developer zooms with the + / − buttons while a box is selected, the system shall zoom around that box (bringing it into view first), not the middle of the window. | — |
| GRF-031 | Ubiquitous | Open boxes and their neighbours shall never overlap: the nested layout measures what it drew (titles, labels, badges) and lays out again with those sizes when they are larger than estimated. | e2e (measured: no sibling boxes intersect) |
| GRF-026 | Event-driven | When the developer clicks Back or Forward in the breadcrumb bar (Ctrl/Cmd+Alt+← / →), the system shall return to the level and selection visited before or after, like a browser. | e2e: Graph navigation |
| GRF-027 | Event-driven | When the developer clicks the empty canvas (or presses Escape with nothing selected), the system shall clear the impact heat and highlights. | e2e: Graph navigation |
| GRF-013 | Optional | Where hover cards are turned off with "Toggle Hover Cards", the system shall not show them. | e2e: hover cards |

Back to [terms](../terms.md) · flow: [app-flows/graph-navigation.md](../app-flows/graph-navigation.md)
