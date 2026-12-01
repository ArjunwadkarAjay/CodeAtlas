# Views and lenses

Besides the **Graph**, the center area can show the files and their dependencies three more ways. Pick one in the view bar at the top left of the graph (the lens is there in every view; the Graph also has its layout — Auto, Layered, Grid…), with `Ctrl/Cmd+Shift+1…4` or "View: Next View". The ideas come from [Flare](https://github.com/AlgoNoRhythm/Flare) (MIT), re-implemented in Code Atlas.

| View | What it shows | Good for |
| --- | --- | --- |
| **Graph** | Folders → files → classes → functions, drilled into level by level | Structure and symbol-level links |
| **Canvas** | A card per file, in columns by dependency depth: files that depend on nothing (here) on the left, each file right of everything it depends on. Files in a cycle share a column. | Layering: what sits on what |
| **Wheel** | Every file on a ring, grouped by folder, with dependencies as chords across the middle | Which folders talk to which |
| **Districts** | A treemap of folders and files; area is lines of code | Where the code (and the lens's colour) is |

In every view:

- **Hover** a file to light up what it imports (blue) and what imports it (amber); the rest dims.
- **Click** a file to select it: the Inspector shows it, as in the Graph. **Double-click** opens it (a file with symbols opens as the level; otherwise in the editor).
- **Shift+click** two files in Canvas to highlight the shortest dependency path between them.
- **Double-click** a folder, file or class to open it as the level — inside a file the views show its functions, classes and types and the calls between them, level by level like the Graph.
- Drag to pan, scroll to zoom; the zoom buttons and Fit work too.

Dependencies here are the typed and unique ones between files (imports, calls, types, inheritance…). Name-only (ambiguous) matches are left out.

## Lenses

A lens colours every view, the Graph too, from green to red. In the Graph, each box takes the highest value of the files inside it. Pick it from the **Lens** menu in the view bar ("Lens: Choose…", `Ctrl/Cmd+Shift+K`).

| Lens | Red means |
| --- | --- |
| Hotspots | Many long, large or highly coupled symbols in the file |
| Activity | Many commits touching the file (git history) |
| Risk | A very complex function in the file (cyclomatic complexity) |
| Coverage | Lines not covered by tests (needs a coverage report) |
| Instability | The file depends on others more than others depend on it |
| Cycles | In a dependency cycle or breaking a layer rule |
| Findings | Many findings (with the Findings filters) |
| Docs | Symbols without a docstring |


## Scope: level by level or the full repository

**Settings ▸ Editor & terminal ▸ Views: scope** (or "View: Toggle Scope") decides what every view shows:

- **Level by level** (default): the current level, following the breadcrumb. Drill in with a double-click and go back with the breadcrumb, in every view.
- **Full repository**: every file. The Graph starts from the top, opens boxes as far as the link limit allows and opens the level you are on.
