# The code graph

Code Atlas parses every file that is not ignored with [ast-grep](https://ast-grep.github.io/)
language packs and builds one graph: repositories → folders → files → classes → functions.

- **Levels.** Each level shows the boxes inside the current one; links between subtrees are
  rolled up with counts. Double-click to open a box, use the breadcrumb to go back up.
- **Open boxes in place.** Each box can show what is inside it, with the links between the inner
  parts, so you see how folders and files relate even at the top level. Click the ⊞ in a box's
  corner to open it and ⊟ to close it (Mod+Alt+E for the selected box); "Collapse All Boxes"
  and "Reset Boxes to the Default Depth" are in the palette. Boxes start open 1 level deep
  (Settings ▸ Editor & terminal ▸ Graph: open boxes); ones with more than 40 parts start closed.
  Boxes open by default only while the level keeps at most 150 links (Settings ▸ Graph: max
  links when opening boxes), smallest first, so a busy folder does not turn into a hairball;
  the status line says how many stayed closed, and ⊞ opens any of them. Over the limit,
  name-only (ambiguous) links are hidden too ("Show / Hide Name-Only Links Over the Limit").
  Opening or closing a box keeps your zoom and the box stays where it was.
- **Zoom.** The + / − buttons zoom around the selected box, so it stays in view.
- **Back and Forward.** The arrows before Home in the breadcrumb bar (Ctrl/Cmd+Alt+← / →) go back to the levels and selections you visited, like a browser.
- **Impact.** Impact analysis colours what depends on the selection; click the empty canvas (or press Escape) to clear it.
- **ⓘ tips.** Every metric, score and rule group has an ⓘ: hover it for what it is and how to read the value.
- **Views and lenses.** The same files as Canvas, Wheel or Districts, coloured by a lens — see
  [Views and lenses](/guide/views).
- **Relations.** calls, imports, extends, implements, overrides, instantiates, renders,
  uses_type, reads / writes, throws, decorated_by, tested_by, http_calls, messages,
  depends_on — each with a confidence: *typed* (resolved by scope or import), *unique* (the
  name is unique) or *ambiguous* (dashed).
- **Filters.** The Graph view filters kinds, relations and confidence and shows the legend.
- **Hover cards.** Rest on a box or link for its kind, location, signature, docstring,
  contents, relation counts, findings and any proposed change. Links are explained in words
  from the code ("quote calls applyDiscount with (subtotal, discount)").
- **Inspector.** A node's signature, docs, code metrics (complexity, growth, maintainability,
  coverage and CRAP; see [Code health](/guide/design#code-health)), relations, ambiguous
  candidates, source, findings, design facts and wiki pages, and **Impact** with the affected tests.
- **Proposals.** A proposal (`codeatlas.proposal/v1`, written by you or the assistant) draws
  added, changed and removed nodes on the graph; review it change by change in `seq` order
  (Alt+→ / Alt+←, `A` accept, `X` reject).
- **Layout.** Panels move between the bottom, the right and the center (right-click a tab ▸
  Move to); the layout is saved.
