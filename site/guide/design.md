# Code design

The **Design** view measures the architecture from the index — no AI needed.

- **Overview:** a health score and grade with what costs points (cycles, layers, hotspots,
  smells), graph overlays (coupling, layers, cycles, hotspots, patterns) and AI actions:
  explain the design, suggest refactorings (as a reviewable proposal), draft an ADR.
- **Layers & cycles:** dependency cycles between files and folders, layer violations from
  `codeatlas/design.yml`, and coupling per folder (Ca, Ce, instability I, abstractness A,
  distance from the main sequence D).
- **Hotspots & patterns:** long functions, long parameter lists, large classes and files,
  high fan-out; recognised design patterns with their participants; design smell findings.
- **Config:** the `design.yml` in effect, each value marked *default* or *project*. Edit it,
  **Suggest from structure**, or **Generate with AI** (layers with descriptions, limits with
  reasons). Every version is checked before it is saved.

See the [design.yml reference](/reference/design-yml).
