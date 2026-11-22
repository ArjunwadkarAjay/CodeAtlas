# App flow — Inspector & Impact

Explain a node (docs, relations, source, findings, wiki pages) and its blast radius with tests.

Cockburn style, user-goal level. Short on purpose.

## Use case: Understand a symbol and what depends on it

- **Primary actor:** Developer
- **Scope:** Inspector
- **Level:** User goal
- **Stakeholders and interests:** Developer wants to change code safely
- **Preconditions:** A node is selected
- **Trigger:** Developer clicks a node

**Main success scenario**

1. The Inspector shows docs, signature, relations, findings and wiki pages.
2. The developer runs Impact analysis.
3. The system lists dependents by depth, risk and tests, and paints heat.
4. The developer runs the affected tests and sees pass or fail.

**Extensions**

- 3a. Nothing depends on it: the system says so.
- 4a. No test framework is detected: the system shows the problem.

**Postconditions:** Heat stays until cleared or until its source (a proposal) goes away.

**App logic:** `impact.compute` walks reverse edges; `runner.planTests` plans commands per framework from test paths.

Requirements: [ears/inspector-impact.md](../ears/inspector-impact.md) · [terms](../terms.md)
