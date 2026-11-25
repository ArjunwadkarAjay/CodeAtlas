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

## Use case: Write the project's design rules (design.yml)

- **Primary actor:** Tech lead
- **Scope:** Design ▸ Config
- **Level:** User goal
- **Preconditions:** A repository is open and indexed
- **Trigger:** The lead opens Config (or "Generate design.yml with AI…" / "Suggest design.yml from the Structure…")

**Main success scenario**

1. The system shows the configuration in effect: each limit marked default or project, layers with descriptions, ignored paths, and the default file.
2. The lead chooses Generate with AI and optionally says what to focus on.
3. The assistant reads the design analysis and the code, writes a design.yml (description, layers with descriptions, limits with reasons) and submits it; the tool validates it and runs the analysis on it.
4. The system opens the draft in the editor; the lead adjusts it and saves.
5. The system validates and writes `codeatlas/design.yml`, re-indexes and shows the new values as project.

**Extensions**

- 2a. Suggest from structure: layers from the folder structure, no AI.
- 4a. The lead cancels: nothing is written.
- 5a. The text is invalid: the editor shows each problem and stays open.
- 1a. A folder workspace: the lead picks the sub-project; its own `codeatlas/design.yml` is used.

**Postconditions:** design.yml is part of the repository; layer violations and limits drive design findings.

**App logic:** `main/design.ts` `parseDesignConfig` / `writeDesignConfig` / `defaultDesignYaml`; IPC `designConfigGet/Write/Generate`; `atlas_submit_design` (query mode) in `pi/extension.ts`; renderer `design.ts` `renderConfig`.

Requirements: [ears/design.md](../ears/design.md) · [terms](../terms.md)
