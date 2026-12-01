# App flow — Rules & Findings

ast-grep YAML rules: findings (incl. missing docs), custom relations, link sites.

Cockburn style, user-goal level. Short on purpose.

## Use case: Find and fix missing docs and rule violations

- **Primary actor:** Developer
- **Scope:** Findings view
- **Level:** User goal
- **Stakeholders and interests:** Maintainer wants consistent docs and project rules
- **Preconditions:** An index exists
- **Trigger:** Developer opens Findings

**Main success scenario**

1. The system lists severity, category (Docs, rules) and rule chips.
2. The developer filters; boxes show ⚑ / ✎ counts.
3. The developer selects a node and reads its findings with fix previews.
4. The developer asks the AI to document missing items.

**Extensions**

- 1a. Docs mode is off: no docs findings.
- 3a. A finding is in a file not in the graph: it is dropped.

**Postconditions:** Findings are part of the index and update on re-index.

**App logic:** Rules run through `ast-grep scan`; matches become findings, relations or link sites (`rules.ts`, `attach.ts`).

## Use case: Select findings and fix them with AI

- **Primary actor:** Developer
- **Scope:** Findings view and the AI tab
- **Level:** User goal
- **Preconditions:** An index exists; an AI engine is set up
- **Trigger:** Developer checks findings (or a whole category / rule group)

**Main success scenario**

1. The system groups findings by category, rule or file with checkboxes and counts.
2. The developer checks a group (or rows; Shift-click selects a range).
3. The system shows the selection bar: Fix together, Fix one by one, Add docs, Clear.
4. *Fix together:* a new chat titled by the task opens (earlier chats keep running), shows the findings grouped by rule and sends one prompt grouped by rule; the engine edits in Agent mode; the diffs show in the AI tab.
5. *Fix one by one:* a new task chat; the queue strip shows `n / N` (and Show when another chat is open); each finding is one turn; after each turn the app re-indexes and marks it fixed or not fixed.

**Extensions**

- 4a. Settings ▸ Documentation says Plan: a proposal comes back first.
- 5a. The developer clicks Skip (the turn is stopped, the next starts) or Stop.
- 5b. The developer switches chats: the queue keeps working in its own chat.

**Postconditions:** Fixed findings are gone after the re-index; every edit can be reverted.

**App logic:** `findings.ts` renders the list and selection; `ai.ts` `fixTogether` / `fixQueue` send prompts (`shared/prompts.ts`), wait for that chat's `settled` event, call `actions.reindex()` and check the finding by rule, file and node or text.

## Use case: See and change the rules of a project

- **Primary actor:** Developer or maintainer
- **Scope:** Findings ▸ Rules, a finding's ⓘ panel
- **Level:** User goal
- **Preconditions:** A repository is open
- **Trigger:** Developer opens Rules, or ⓘ on a finding

**Main success scenario**

1. The system lists every rule: Default (bundled), Project (`codeatlas/rules/`), Extra folder, Built-in check, with matches, overrides and turned-off state.
2. The developer opens a default rule and chooses "Customize for this project".
3. After confirmation the system copies it to `codeatlas/rules/<id>.yml` (same id) and opens the YAML editor.
4. The developer edits and saves; the system checks it (parse and a run on the project), writes it and re-indexes; the project copy runs instead of the default.

**Extensions**

- 2a. "Refine with AI…": the developer describes the change; the assistant writes and tests a rule; the developer reviews it before it is saved.
- 2b. "Turn off" / severity: the system writes `codeatlas/rules.yml` (`disabled`, `severity`) and re-indexes.
- 2c. A sub-project of a folder workspace is chosen: its own `codeatlas/` is used.
- 4a. The rule does not run: the editor shows the error and stays open.
- 4b. "Reset to default" deletes the project copy; the default runs again.

**Postconditions:** The rule set is part of the repository (committed with the code) and part of the index cache key.

**App logic:** `main/ruleset.ts` lists rules (`listRules`), copies (`customizeRule`), checks and writes (`checkRuleYaml`, `writeProjectRule`), and reads `codeatlas/rules.yml` (`applyRuleConfig` after design analysis); `rules.ts` `prepareRules` lets later folders win so project rules replace defaults; the renderer is `renderer/js/rules.ts`.

Requirements: [ears/rules-findings.md](../ears/rules-findings.md) · [terms](../terms.md)

## Use case: Discover rules and limits that fit the codebase

- **Primary actor:** Developer (tech lead setting up a project)
- **Scope:** Findings ▸ Rules ▸ Suggested
- **Level:** User goal
- **Stakeholders and interests:** The team wants limits it can meet and rules it already follows, not a flood of findings on day one.
- **Preconditions:** An index exists
- **Trigger:** "Discover Rules and Limits…" (Mod+Alt+R), the Suggested filter, or Design ▸ Config ▸ Discover limits

**Main success scenario**

1. The system detects the stack: languages, frameworks, test runners, linters, docstring style.
2. The system measures every health limit on the code: risk profile (share of lines per band), share within the common limit, percentiles.
3. The system lists suggestions grouped by source, each with why, evidence and what adopting writes.
4. The developer adopts one or several; the system asks once, writes design.yml and re-indexes.

**Extensions**

- 2a. Fewer than 30 measured items (or no coverage report for CRAP): the limit is shown but not calibrated.
- 3a. The code is far within a limit: the suggestion tightens it to what the code already meets.
- 3b. Fewer than 90 % meet the common limit: the suggestion is a gate at today's 95th percentile for new code, with the common limit as the target (design.yml `targets:`).
- 3c. A convention the code almost always follows (names, a call that always comes with another, the direction folders depend on each other) is suggested as a rule or as layers, with the places that break it as a preview.
- 3d. The docs or the wiki state a rule: "X must not import Y" is suggested as a design.yml `forbid:` entry citing the line; other rules are listed as stated but not enforced (the assistant turns them into rules).
- 3e. The commit history has a dominant message style: it is suggested as the project's convention; the commit box then asks before a message that does not fit.
- 3f. The developer asks the assistant: it reads the discovery result, the fix history and the code, writes rules for the stated rules, repeated fixes and the stack, and submits them; only the ones that pass their own examples and run on the code without flagging too much are listed.
- 3g. A standards pack fits the stack (e.g. security rules for TypeScript and Python, CWE / OWASP tagged): it is previewed on the repository and suggested; adopting turns it on in rules.yml.
- 4a. The developer skips a suggestion: it is not suggested again for this repository until "Show skipped".
- 4b. The developer adopts a rule: the system checks it against its own examples, writes codeatlas/rules/<id>.yml with the chosen severity and re-indexes.

**Postconditions:** design.yml holds the adopted limits with their reasons and targets; nothing else changed.

**App logic:** `discover/index.ts discover()` runs `detectStack` and `calibrate` (shared/discover.ts) on the stored index; `adopt()` writes design.yml with `withLimits` (YAML document edit) through `writeDesignConfig`.
