# App flow — Graph & Navigation

Draw one level of the graph, drill in and out, filter, search.

Cockburn style, user-goal level. Short on purpose.

## Use case: Explore the code level by level

- **Primary actor:** Developer
- **Scope:** Graph view
- **Level:** User goal
- **Stakeholders and interests:** Developer wants to understand structure without a wall of boxes
- **Preconditions:** An index is loaded
- **Trigger:** Developer double-clicks a box

**Main success scenario**

1. The system opens the container and shows its children.
2. Edges between visible boxes are drawn with counts; the breadcrumb updates.
3. The developer filters kinds or relations, or switches layout.
4. The developer searches (Mod+P) and jumps to a symbol.

**Extensions**

- 1a. The box has no children: it is selected instead.
- 3a. Strongest-only hides weaker relations; All shows every relation.

- 4a. The pointer rests on a box or edge: a hover card describes it without a click (click to inspect, double-click to open).

**Postconditions:** The view is at the chosen container; the selection is kept when possible.

**App logic:** `computeLevel` (aggregate.ts) rolls every underlying edge up to the visible ancestors; Cytoscape + dagre draw it (`graphview.ts`).

Requirements: [ears/graph-navigation.md](../ears/graph-navigation.md) · [terms](../terms.md)
