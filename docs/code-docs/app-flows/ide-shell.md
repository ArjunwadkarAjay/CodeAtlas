# App flow — IDE Shell (Code OSS)

Code Atlas on Code OSS: the same engine, in VS Code's native workbench (ADR 0043).

Cockburn style, user-goal level. Short on purpose.

## Use case: Review and triage findings in the IDE

- **Primary actor:** Developer
- **Scope:** the Findings and Rules activity bar items, Problems panel, status bar
- **Level:** User goal
- **Stakeholders and interests:** Maintainer wants only useful findings shown and the rule set to fit the project
- **Preconditions:** A trusted folder is open in Code Atlas (desktop or browser)
- **Trigger:** The folder opens

**Main success scenario**

1. The system syncs the index (window progress) and shows finding counts in the status bar.
2. The developer opens the Findings activity bar item: Findings grouped by rule, worst first.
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

## Use case: Review and apply a proposal

- **Primary actor:** Developer
- **Scope:** Proposals view, editor, refactor preview
- **Level:** User goal
- **Preconditions:** The repository is indexed; a proposal file exists (or the agent wrote one)
- **Trigger:** The developer loads a proposal

**Main success scenario**

1. The system validates the proposal and lists its plan steps and changes in review order.
2. The developer steps through the changes; each opens its code with the change's page beside it.
3. The developer accepts or rejects each change (A / X).
4. The developer verifies the proposal: the findings its accepted code would add are listed.
5. The developer applies it: the refactor preview shows each file's changed lines; the developer applies and saves.

**Extensions**

- 1a. The proposal is invalid: it is not loaded and its errors are shown.
- 5a. A file changed since the proposal was read: it is skipped and named as a conflict.
- 5b. A change has no code: it is counted as needing the AI (the chat bridge implements it).

## Use case: Understand a symbol before changing it

- **Primary actor:** Developer
- **Scope:** Editor, Code Atlas Inspector (Explorer), Testing view
- **Level:** User goal
- **Preconditions:** The repository is indexed
- **Trigger:** The developer puts the cursor in a function

**Main success scenario**

1. The Inspector shows the function: signature, location, docs, metrics, what it uses and what uses it, its findings.
2. The developer runs Impact Analysis: the risk, the dependent files and the tests that reach it are listed.
3. The developer runs the affected tests; they run in the Testing view.

**Extensions**

- 1a. The function has no docs: the Inspector says "No documentation".
- 2a. No test reaches it: Run Affected Tests says so.

## Use case: Check the docs of a change
- **Actor:** developer
- **Goal:** know which changed symbols need their docs updated before committing, and keep the AI context files current
- **Scope:** the Docs activity bar item
- **Trigger:** "Check Docs for Uncommitted Changes" (Docs view title, command palette)

### Main flow
1. The developer opens the Docs activity bar item (Ctrl+Alt+5): coverage, the most undocumented files, the docs wiki, the wiki brief, the behaviour docs and the AI context files.
2. The developer runs the docs check: the changed symbols against git HEAD, grouped by verdict.
3. The developer opens a "Docs to update" line, edits the docs and saves; running the check again moves it to "Docs updated".

### Alternative flows
- **AI context outdated:** the developer runs "Update AI Context Files", confirms, and the Code Atlas section of AGENTS.md (and the others that exist) is written.
- **No wiki brief:** "Create the wiki brief…" writes the default `openwiki/INSTRUCTIONS.md` and opens it.
- **Writing docs with AI:** comes with the Code Atlas chat (P7).

## Use case: Find and rewrite code structurally
- **Actor:** developer
- **Goal:** find every place a code shape occurs and change them all, reviewing before anything is written
- **Scope:** the Code Search activity bar item (Query form, Matches tree), refactor preview
- **Trigger:** "Show Code Search", or "Find Code by Description" (Ctrl+Alt+F)

### Main flow
1. The developer types a code shape in the one search box (or picks a "Try:" example) and presses Enter; "…" adds files to include and a language.
2. The Results view lists each file and its results: the source line with the match highlighted, plus captures; a result opens its code.
3. The developer opens Replace with the chevron beside the box, types the replacement and runs Replace All (Enter).
4. VS Code's refactor preview lists every rewritten file; the developer applies it, reviews and saves the files.

### Alternative flows
- **Rule mode:** the rule toggle in the box switches to a YAML rule (kind, has / inside, not; Ctrl+Enter searches); a rule with `fix` previews that fix.
- **Snippet lab:** "Test on a snippet" (folded) — "Does it match?" tests the query on a pasted snippet; "Syntax tree" opens the node kinds as a read-only document.
- **Keep it:** "Save as project rule…" (Results view title) asks for an id, confirms, writes `codeatlas/rules/<id>.yml` and re-indexes, so its matches become findings.
- **Describe it:** the sparkle toggle in the box (or Ctrl+Alt+F) takes a description in words; the AI engine writes, tests and explains the query (needs the AI engine).
- **Changed file:** a file edited since the search is skipped and named in a warning.

## Use case: Set up a repository
- **Actor:** developer opening a repository for the first time
- **Goal:** know what Code Atlas checks and set up docs, wiki, rules and tests at their own pace
- **Scope:** VS Code's Welcome page (walkthrough "Set Up This Repository with Code Atlas")
- **Trigger:** the first index of a workspace, or "Code Atlas: Set Up Repository…"

### Main flow
1. After the first index, the walkthrough opens with five optional steps: inline docs, docs wiki and AI context, rules, tests and coverage, code search.
2. The developer opens a step, reads its page and runs its buttons (e.g. Check Docs for My Changes, Discover Rules).
3. A step is checked once its view is opened or its command is run; the developer closes the walkthrough at any time.

### Alternative flows
- **Later:** the walkthrough is not offered again in that workspace; "Set Up Repository…" reopens it.
- **Never offered:** with VS Code's `workbench.welcomePage.walkthroughs.openOnInstall` off, it opens only on the command.

## Use case: Explore the code as a graph
- **Actor:** developer
- **Goal:** see how the code is built and connected, level by level, and jump into it
- **Scope:** the "Code Atlas Graph" editor tab (a webview running the app's graph modules)
- **Trigger:** "Code Atlas: Show Graph" (Ctrl+Alt+G), any graph command, or "Show in Graph" in the Inspector

### Main flow
1. The graph opens in an editor tab at the top level (or where it was left), drawn in the VS Code theme's colours.
2. The developer double-clicks a box to open it as the level; the breadcrumb, Back / Forward and Up move between levels.
3. A click on a node opens its code beside the graph (focus stays in the graph; the Inspector shows it); a double-click focuses the code.
4. The view bar switches Graph, Canvas, Wheel and Districts, a lens and the layout; the toolbar sets box depth, strongest or all links and tests; the filter button opens the kinds, relations, confidence and findings chips.

### Alternative flows
- **From the code:** "Show in Graph" reveals the symbol under the cursor; Impact Analysis paints its heat; a Code Search highlights its matches. Escape or a click on the empty canvas clears them.
- **Commands only:** every view, lens, layout, Design overlay and navigation step is a command (palette, graph title bar, keys in the graph).
- **No index yet:** the graph shows its empty state until the workspace is indexed, then draws itself.
- **Reload:** the tab is restored with its level, view, lens and layout.

## Use case: Run an AI action from the editor
- **Actor:** developer in the IDE
- **Goal:** document, fix, test or review the code in front of them without writing the prompt
- **Scope:** the editor context menu, the Findings / Tests / Docs / Design view title bars, the palette; VS Code's chat view
- **Trigger:** e.g. "Code Atlas: Document Selected Symbol" (Ctrl+Alt+D) or "Fix Selected Findings Together" (Ctrl+Alt+X)

### Main flow
1. The developer selects code (or puts the cursor on a symbol) and runs the action.
2. The chat opens with `@codeatlas /docs …` (or `/fix`, `/design`, `/tests`, `/propose`), the selection attached, and sends it.
3. The answer is a proposal (Ask) or changes (Agent) with the usual Review, Show changes and Revert all.

### Alternative flows
- **Finish the request:** "Ask the Wiki" leaves `/wiki ` in the chat input for the developer to complete; "Describe a Test to Write…" asks for the description, then Write tests or Suggest scenarios.
- **Standards:** "Check Uncommitted Changes Against Standards" (Ctrl+Alt+C) lists findings in Problems; Fix with AI sends them to the chat.
- **First time:** "AI Assistant: Engine, Provider and Token…" sets the engine and keeps the API key in SecretStorage.

**App logic:** `ide/extensions/codeatlas/src/chat/actions.ts` (`CHAT_ACTIONS`, `registerActions`), `chat/participant.ts`, `shared/chatbridge.ts chatRequest`.

## Use case: Review a proposal on the graph and apply it
- **Actor:** developer in the IDE
- **Goal:** see what a proposal changes in the structure, decide each change, then apply it
- **Scope:** the Proposals view, the graph tab, the Inspector, VS Code's refactor preview
- **Trigger:** a proposal loaded from a file or from the chat (Review proposal)

### Main flow
1. The proposal loads; unless "Proposals check" is off its code is verified against the standards (passing changes are accepted with "Verify and auto-approve").
2. The graph paints it: new, changed and removed nodes and links, with badges.
3. Next Change opens each change's code and page; the graph shows it (both ends of a link) and the Inspector its node.
4. The developer accepts or rejects (A / X); rejected changes leave the graph.
5. Apply shows every file in the refactor preview; after applying, Undo and "Implement the other N with AI" are offered.

### Alternative flows
- **Findings on verify:** Revise with AI asks the chat for a revised proposal without them.
- **Several proposals:** "Choose Proposals Shown on the Graph" picks one, all, or none; Export Merged Graph saves the merged index.

**App logic:** `ide/extensions/codeatlas/src/views/proposals.ts`, `views/graph.ts` (`proposals`, `focusChange`), `src/renderer/js/idegraph.ts`, `src/shared/proposal.ts apply`, `shared/changeview.ts proposalTree`.

## Use case: Fix or document many findings in one chat
- **Actor:** developer in the IDE
- **Goal:** clear a list of findings, or every missing doc, without driving each turn
- **Scope:** the Findings view, a progress notification, the results page, VS Code's multi-diff
- **Trigger:** "Fix Findings One by One" (the checked findings, or all shown) or "Document Everything Missing…"

### Main flow
1. The developer confirms; one Agent chat starts on the repository (or the shown workspace).
2. Each finding (or batch of missing docs: folders, then files, then symbols) is one turn; after it the repository is re-indexed.
3. The finding is marked fixed / not fixed / skipped on the results page (or the level's count drops).
4. At the end, Show changes opens every edit in the multi-diff, each revertible.

### Alternative flows
- **Skip / Stop:** the status bar Skip item aborts the current turn; Cancel on the notification stops the queue.
- **No progress:** Document Everything leaves a level after two batches that fix nothing.
- **Flow:** the Flow view shows the chat's stage as the chat moves it (Plan waiting for review, Implement, Applying, ready to commit after Ignore).

**App logic:** `ide/extensions/codeatlas/src/chat/queue.ts`, `src/shared/prompts.ts` (`mixedFixPrompt`, `findingStillThere`, `docGapPhases`, `docBatchPrompt`).

## Use case: Open a workspace of several repositories
- **Actor:** developer in the IDE
- **Goal:** browse several repositories as one graph and let the agent work across them
- **Scope:** the Workspaces view (Docs container), the graph, the status bar, the chat
- **Trigger:** "Link Repositories…" (once), then Open Workspace

### Main flow
1. Link Repositories asks for a name and the repositories with a docs wiki (or more folders) and saves the workspace.
2. Open shows the merged graph with cross-repository links; the status bar says what is shown.
3. "Use for the agent" makes the chat's agent work on the workspace.
4. Findings, Rules, Apply and test runs follow the workspace: findings carry their repository's folder name, Not useful / False positive go to that repository, Baseline writes one file per repository, and "Choose Project for Rules…" picks the repository whose rules are shown and edited.
5. "Back to the repository" shows the folder's index again.

### Alternative flows
- **Suggested links:** the chat proposes links the rules could not make; "Review and save links…" saves the checked ones.
- **Browse the wiki:** the OpenWiki CLI serves the wiki as a site in a terminal.
- **Index file:** Load Index File shows a prebuilt index, read only.

**App logic:** `ide/extensions/codeatlas/src/views/workspaces.ts`, `store.ts` (`openWorkspace`, `loadFile`, `agentScope`, `key`, `repos`, `relOf`, `refresh`), `views/rules.ts` (`pickProject`), `src/core/service.ts` (`findingFeedback` in a workspace, `indexFor`), `src/main/feedback.ts` (`mergeFeedback`), `src/main/openwiki.ts`.
