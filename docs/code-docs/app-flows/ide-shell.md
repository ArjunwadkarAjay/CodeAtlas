# App flow — IDE Shell (Code OSS)

Code Atlas on Code OSS: the same engine, in VS Code's native workbench (ADR 0043).

Cockburn style, user-goal level. Short on purpose.

## Use case: Review and triage findings in the IDE

- **Primary actor:** Developer
- **Scope:** Code Atlas view container (Findings, Rules), Problems panel, status bar
- **Level:** User goal
- **Stakeholders and interests:** Maintainer wants only useful findings shown and the rule set to fit the project
- **Preconditions:** A trusted folder is open in Code Atlas (desktop or browser)
- **Trigger:** The folder opens

**Main success scenario**

1. The system syncs the index (window progress) and shows finding counts in the status bar.
2. The developer opens the Code Atlas activity bar item: Findings grouped by rule, worst first.
3. The developer expands a group, opens a finding in the editor; the same findings show as squiggles and in Problems.
4. The developer marks a finding Not useful (inline action or quick fix); it disappears and counts against its rule.
5. In Rules, the developer turns a noisy rule off with its checkbox; the code is re-checked.

**Extensions**

- 3a. The finding is wrong: False positive asks why, hides it and keeps the flagged code to improve the rule.
- 4a. Old findings should not distract: Baseline asks first, records them in `codeatlas/baseline.json` and re-checks; only new findings show.
- 5a. A bundled rule needs changing: Customize copies it into `codeatlas/rules/` and opens it.
- 5b. The developer wants new rules: Discover lists suggestions with what they flag today; picked ones are adopted, the rest can be skipped.
- \*a. Show baselined and dismissed brings hidden findings back into the view for review.

**Postconditions:** the repository changes only through the developer's actions (rules.yml, project rules, baseline); feedback lives in user data.

## Use case: Run the tests and check the design

- **Primary actor:** Developer
- **Scope:** Testing view, Tests and Design views
- **Level:** User goal
- **Preconditions:** The repository is indexed
- **Trigger:** The developer opens Testing or the Design view

**Main success scenario**

1. Testing lists the test files and their cases; the developer runs one, a file or all.
2. The engine runs them with the detected runner; output streams into the test output and each file passes or fails.
3. The Tests view shows coverage, the tested share, suggested tests and untested files per layer and module.
4. The Design view shows the score, cycles, layer violations and hotspots; the developer opens one in the editor.

**Extensions**

- 1a. Run with coverage: after the run, the repository's coverage report is shown in the editor and the coverage view.
- 2a. No runner is detected: the files are skipped and the output says to set `codeatlas.testCommand`.
- 4a. No design.yml: "Suggest design.yml" opens a suggestion as an unsaved file; Save writes it and re-checks.

