# EARS — Design

Architecture health computed from the index, shown in the Design view, on the graph and as findings.

| ID | Type | Requirement | Verified by |
| --- | --- | --- | --- |
| DSG-001 | Event-driven | When a project is indexed, the system shall compute coupling per folder (Ca, Ce, I, A, D), dependency cycles between files and between folders, layer violations, hotspots and design patterns, and store them with the index. | design.test |
| DSG-002 | Ubiquitous | The system shall count a cross-file dependency only when it is typed, backed by an import between the files, or within one package folder in package-scoped languages; name-only matches do not count. | design.test |
| DSG-003 | State-driven | While codeatlas/design.yml defines layers, the system shall report every file dependency that goes against the layer order (or the `allow` rules) as an error finding `design-layer`. | design.test; e2e: Design view |
| DSG-004 | Ubiquitous | The system shall report cycles, large classes and files, long functions, long parameter lists, high fan-out and the zone of pain as findings of category Design, with a note on why it matters. | design.test |
| DSG-005 | Ubiquitous | The bundled design rules shall flag swallowed errors, `any`, deep nesting, exported mutable state and nested ternaries (TypeScript/JavaScript), bare or swallowed excepts, mutable defaults and `global` (Python), discarded results and panics (Go), empty or generic catches and public fields (Java), never in test code. | design.test |
| DSG-006 | Event-driven | When the Design view opens, the system shall show the score and grade with the points lost per area, and lists of cycles, layer violations, hotspots, coupling by folder, patterns and design findings; clicking an item highlights and reveals it. | e2e: Design view |
| DSG-007 | Event-driven | When the user picks an overlay (coupling, layers, cycles, hotspots, patterns), the system shall colour the visible boxes, rolled up from their contents, and show a key. | e2e: Design view |
| DSG-008 | Event-driven | When the user chooses "Create design.yml from the Structure…" and confirms, the system shall write a starting codeatlas/design.yml (never overwriting) and re-index; without confirmation it shall write nothing. | e2e: Design view |
| DSG-009 | Event-driven | When a node is selected, the Inspector shall show its layer, coupling, cycle membership, hotspot measures and pattern roles; the hover card shows a one-line summary. | e2e: Design view |
| DSG-010 | Event-driven | When the user asks to explain the design, suggest refactoring or draft an ADR, the system shall run the assistant with the design analysis (atlas_design); refactorings come back as a reviewable proposal. | manual (needs a provider) |
| DSG-011 | Event-driven | When a link is selected or hovered, the system shall describe each underlying relation in words from both ends' docs, the code at the reference line and its certainty, without AI. | design.test; e2e: Design view |
| DSG-012 | Ubiquitous | The system shall offer the design analysis through the CLI (`codeatlas design`), MCP (`codeatlas_design`) and the agent tool `atlas_design`. | CLI smoke |
| DSG-013 | Ubiquitous | The Design view shall have the sub-tabs Overview, Layers & cycles, Hotspots & patterns and Config, with a one-line explanation of the view. | e2e: Design view |
| DSG-014 | Ubiquitous | Design ▸ Config shall show the configuration in effect (description, layers with descriptions, allowed dependencies, limits, reasons, ignored paths), mark each limit default or project, and show the default design.yml. | e2e: Design view |
| DSG-015 | Event-driven | When the user saves design.yml (edit, suggestion from the structure, or AI draft), the system shall validate it (YAML, known keys, unique layers, known layers in allow, positive limits), refuse it with the reasons when invalid, otherwise write it and re-analyse. | design.test; e2e: Design view |
| DSG-016 | Event-driven | When the user chooses "Generate design.yml with AI", the system shall run a read-only assistant session that submits a validated draft (`atlas_submit_design`), open it for review, and write nothing until Save. | e2e: AI engines |

Back to [terms](../terms.md) · flow: [app-flows/design.md](../app-flows/design.md)
