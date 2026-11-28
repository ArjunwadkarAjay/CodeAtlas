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
- 3b. Boxes open in place (1 level deep by default, from Settings): each box's contents are drawn inside it, so the links between inner parts show at every level, even the top. The ⊞ / ⊟ button in a box's corner opens or closes that one box; boxes with more than 40 parts start closed.

- 3c. Opening boxes by default would draw more links than the limit (Settings, 150): the boxes that add the fewest links open first, the rest stay closed with a note; ⊞ still opens any of them. Over the limit, name-only links are hidden too ("Show / Hide Name-Only Links Over the Limit").
- 3d. The developer opens or closes a box: zoom and pan stay, and the box stays where it was on screen.

- 4a. The pointer rests on a box or edge: a hover card describes it without a click (click to inspect, double-click to open).

## Use case: Look at the files another way (views and lenses)

- **Primary actor:** Developer
- **Trigger:** Developer picks Canvas, Wheel or Districts in the view bar (or Mod+Shift+2…4), or a lens

**Main success scenario**

1. The system builds the file dependency graph of the scope (`fileGraph`: typed and unique dependencies between files).
2. Canvas shows a card per file in columns by dependency depth; Wheel a ring grouped by folder with chords; Districts a treemap by lines of code.
3. The developer hovers or clicks a file: what it imports and what imports it light up; the Inspector shows it; double-click opens it in the editor.
4. The developer picks a lens: every view (the graph too) is coloured by it.

**Extensions**

- 1a. Settings ▸ Views: scope is "Full repository": every view shows all files; the graph opens boxes within the link limit.
- 3a. Shift+click two files in Canvas: the shortest dependency path between them is highlighted.
- 3b. Double-click a folder in Districts: it becomes the level (level by level scope).

**Postconditions:** The view is at the chosen container; the selection is kept when possible.

**App logic:** `computeLevel` (aggregate.ts) opens boxes inline to the depth and rolls every underlying edge up to the innermost drawn boxes; Cytoscape + dagre draw it (`graphview.ts`), with `nestedLayout` laying out each open box's contents on their own. `computeLevel` keeps a running count of the level's links while it opens boxes (link budget); `graphview.render` with an `anchor` restores zoom and pan after a relayout. Canvas, Wheel and Districts: `views.ts` (SVG) over `src/shared/views.ts` (file graph, depth columns, wheel angles, squarified treemap); lenses: `lens.ts`.

Requirements: [ears/graph-navigation.md](../ears/graph-navigation.md) · [terms](../terms.md)
