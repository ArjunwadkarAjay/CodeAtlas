# App flow — Design

Cockburn style, user-goal level. Short on purpose.

## Use case: Review the architecture of a codebase

- **Primary actor:** Senior developer / reviewer
- **Scope:** Design view, graph, Inspector
- **Level:** User goal
- **Stakeholders and interests:** Team wants a codebase that stays easy to change; reviewers want facts, not opinions
- **Preconditions:** An index exists
- **Trigger:** The developer opens the Design view (activity bar or Mod+Alt+G)

**Main success scenario**

1. The system shows the health score and what costs points.
2. The developer colours the graph by coupling or layers and drills into the worst areas.
3. The developer opens cycles, violations and hotspots; each click highlights the code on the graph.
4. The developer reads the patterns in use and the coupling table (Ca, Ce, I, A, D).
5. The developer asks the assistant to suggest refactorings and reviews the proposal change by change.

**Extensions**

- 1a. No design.yml: the developer creates one from the structure, edits the layer order, and re-indexes.
- 3a. A finding is intended: the developer raises the threshold in design.yml.
- 5a. No AI provider: the design view works fully; only the AI buttons ask for a provider.

**Postconditions:** Design findings are part of the index, on boxes and in Findings (category Design).

## Use case: Understand a link without reading the code

1. The developer clicks or hovers a link between two boxes.
2. The system lists each underlying relation as a sentence ("quote calls applyDiscount with (sub, discount) to apply a discount to a subtotal"), the caller's purpose, the code at the line and how certain the link is.

**App logic:** `analyzeDesign` / `designFindings` (shared/design.ts) run after the rule scan in `indexProject`; `loadDesignConfig` reads codeatlas/design.yml; renderer `design.ts` renders the view and overlays; `describeEdge` (shared/aggregate.ts) builds edge sentences.

Requirements: [ears/design.md](../ears/design.md) · [terms](../terms.md)
