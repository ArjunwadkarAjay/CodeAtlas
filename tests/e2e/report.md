# Code Atlas — QA end-to-end report

Run: 2026-12-07T02:34:51.011Z · linux · Electron (Playwright)

| Feature | Result | Checks | Time |
| --- | --- | --- | --- |
| Launch, logo, theme | ✅ pass | 5 checks | 1.9s |
| Activity bar, side views, command palette | ✅ pass | 5 checks | 1.0s |
| Settings dialog | ✅ pass | 2 checks | 0.4s |
| no console errors (empty) | ✅ pass | 0 checks | 0.0s |
| Indexing: full tree, .gitignore, dotfiles | ✅ pass | 4 checks | 3.1s |
| Graph navigation and filters | ✅ pass | 8 checks | 21.0s |
| Views (Canvas, Wheel, Districts), lenses, scope, link budget, box toggle keeps zoom | ✅ pass | 8 checks | 1.9s |
| Inspector, impact and tests | ✅ pass | 4 checks | 1.1s |
| Tests view: coverage, quality, by module, test files with what each test checks; tests in the Inspector | ✅ pass | 5 checks | 0.7s |
| Set up this repository: docs, wiki, rules, tests — step by step; Write tests with AI | ✅ pass | 2 checks | 2.0s |
| Findings and docs rules | ✅ pass | 4 checks | 2.0s |
| Findings list, selection and project rules | ✅ pass | 10 checks | 2.8s |
| Patterns (ast-grep) | ✅ pass | 4 checks | 1.2s |
| Proposals: overlay, review, plan, unload | ✅ pass | 6 checks | 0.7s |
| Proposal review stepper (seq) and hover cards | ✅ pass | 8 checks | 4.0s |
| Modern components: select, search popup, overflow, reset view, icons | ✅ pass | 5 checks | 11.0s |
| Settings tabs and native wording | ✅ pass | 4 checks | 1.5s |
| Design view: health, layers, overlays, edge descriptions | ✅ pass | 8 checks | 3.2s |
| Docs check and Add documentation entry points | ✅ pass | 3 checks | 0.5s |
| Apply a proposal's code without AI: review, write, undo | ✅ pass | 3 checks | 1.6s |
| Lazy loading: the graph first, findings after; an unchanged repository opens without re-indexing | ✅ pass | 3 checks | 0.4s |
| Verify a proposal against the standards (rules, design.yml) and auto-approve what passes | ✅ pass | 2 checks | 0.5s |
| Discover rules and limits: calibrated limits with evidence, skip, adopt into design.yml | ✅ pass | 5 checks | 4.7s |
| Editor: edit, save, conflicts; Source control: stage, commit, branch, history, discard | ✅ pass | 8 checks | 3.9s |
| Terminal | ✅ pass | 2 checks | 0.5s |
| Movable panels and layout persistence | ✅ pass | 3 checks | 1.1s |
| OpenWiki and workspaces | ✅ pass | 5 checks | 2.2s |
| Appearance: Graphite default, accent, density, system theme, colour schemes, languages | ✅ pass | 8 checks | 1.7s |
| AI agent (pi): plan, apply, revert, errors | ✅ pass | 3 checks | 4.1s |
| Folder docs: hover summary, Add documentation, Document Everything order | ✅ pass | 4 checks | 5.0s |
| Describe a search in English (Code search) | ✅ pass | 3 checks | 2.5s |
| View bar, proposals end to end (Inspector review, compact views), Flow view | ✅ pass | 5 checks | 1.9s |
| Behaviour docs: wiki brief, checklist, AI context files | ✅ pass | 4 checks | 1.0s |
| AI engines: a local CLI (ACP) runs the assistant, edits and code search | ✅ pass | 27 checks | 30.6s |
| Parity snapshot: every command of the app is listed for the Code OSS shell | ✅ pass | 1 checks | 0.0s |
| no console errors (repo) | ✅ pass | 0 checks | 0.0s |
| Layout restored after restart | ✅ pass | 2 checks | 0.4s |
| no console errors (relaunch) | ✅ pass | 0 checks | 0.0s |

## Checks

### Launch, logo, theme
- header logo 22px and empty-state logo 96px are rendered
- start screen: no empty band between the top bar and the work area
- the start screen sits above the bottom panel and scrolls, so nothing on it is hidden
- theme toggles light ↔ dark and the logo follows the theme
- launching without a repository stays on the start screen

### Activity bar, side views, command palette
- each activity item opens its side-bar view; Files is first
- the project is in the top bar: its menu opens, offers Open / Re-index / Load index / recent, and closes with Escape
- side bar hides via the active item and toggles with Mod+B
- palette finds commands (Mod+Shift+P) and opens Keyboard Shortcuts with 175 commands
- a rebound shortcut is saved to settings and works; reset restores defaults

### Settings dialog
- settings list AI providers, mask the token and offer "Show hidden files"
- token refused without a keyring (no obfuscated storage); never sent back to the UI

### no console errors (empty)

### Indexing: full tree, .gitignore, dotfiles
- every file is visible by default: dotfiles, and git-ignored folders (listed, not parsed or expanded)
- "Hide Git-Ignored Files" and "Hide Dotfiles" (palette) + re-index hide them
- turning them off shows everything again
- Mod+R re-index picks up an added function and its removal

### Graph navigation and filters
- double-click drills in, breadcrumbs follow, Backspace goes up
- boxes open in place: contents and their links at the top level (7 inner links); the corner button opens and closes one box; Collapse All / Reset
- layout commands switch the graph layout
- kind chips hide and show node kinds
- strongest vs all links (16 → 20 edges)
- Mod+P search jumps to and selects a symbol
- Back / Forward in the breadcrumb bar move through the levels and selections visited
- clicking the empty canvas clears the impact heat

### Views (Canvas, Wheel, Districts), lenses, scope, link budget, box toggle keeps zoom
- the ⊞ / ⊟ toggle keeps zoom and pan, and the box stays in place
- link budget: boxes over the limit stay closed (3) with a note; ⊞ still opens them
- canvas: 25 files, 19 dependencies; clicking a file selects it in the Inspector
- wheel: 25 files, 19 dependencies; clicking a file selects it in the Inspector
- districts: 25 files, 19 dependencies; clicking a file selects it in the Inspector
- a lens recolours Districts and the Graph; the Graph shows both the layout and the lens pickers
- scope: level by level follows the breadcrumb; full shows the whole repository in every view
- inside a file Canvas, Wheel and Districts show its symbols and the calls between them

### Inspector, impact and tests
- inspector shows docstring and relations
- inspector Wiki section lists the OpenWiki page citing the file
- impact analysis lists dependents; affected tests run and pass
- "View file" opens the viewer with the symbol highlighted

### Tests view: coverage, quality, by module, test files with what each test checks; tests in the Inspector
- the Tests view sums up coverage, files tested, test cases, described tests and tests without assertions
- Test files lists each test file with its cases, what each checks (or that it has no description) and its assertions; the filter searches names and descriptions
- the Inspector of a source file lists the tests that test it, with their cases
- Suggested lists tests the repository is missing (4: entry points, complex code, documented behaviour…); Skip hides one; a checkbox picks it
- ▶ Run on a test file runs it with the project's test runner and shows passed / failed with the output

### Set up this repository: docs, wiki, rules, tests — step by step; Write tests with AI
- the setup flow walks through inline docs, the docs wiki, rules (discover + your own rules), tests and coverage, and can be reopened from the project menu
- the Tests view offers Write tests with AI for the project and for each untested file

### Findings and docs rules
- Findings view: Docs category and project-rule chips
- Docs chip toggles ✎ badges on 7 boxes
- inspector finding shows the rule fix as a diff
- docs rules off / on (settings + re-index) removes and restores docs findings

### Findings list, selection and project rules
- findings group by kind of problem with plain titles; severity counts and category pills on top
- category pills and the search box filter the list
- summary: 17 findings by category and how many rules ran (and matched)
- findings group by category, then by rule
- a group checkbox selects its findings; the selection bar offers Fix together / one by one; select all shown / clear
- ⓘ on a finding shows the rule that ran: origin (Project), file and YAML
- Rules tab: groups project, bundled, analysis, suggested; topics folded inside (design, docs); a topic opens its rules
- "Customize for this project" copies the default rule into codeatlas/rules/; the copy runs instead (severity error) and is listed under Project as "replaces bundled"
- "Turn off" writes codeatlas/rules.yml and its findings disappear; off rules are hidden until "Show off rules"
- removing the override and the rule config brings the default rule back

### Patterns (ast-grep)
- pattern search lists matches and highlights them on the graph
- an invalid YAML rule reports an error instead of crashing
- rewrite preview shows the diff; apply writes the file (reverted with git)
- rule lab tests a pattern on a snippet and prints the syntax tree

### Proposals: overlay, review, plan, unload
- invalid proposal JSON is rejected with an error
- overlay: {"removed":1,"modified":1,"added":4}; every change listed in the Proposals view
- a change can be rejected in review
- the Proposals view summarises review progress (accepted / rejected / to review, how many carry code) with title-bar actions
- plan document renders (Mod+Alt+P) and proposal impact paints heat
- Unload removes the proposal and every colour / heat it drew

### Proposal review stepper (seq) and hover cards
- loading a proposal starts the review at the change with the lowest seq (c2, not file-order c1)
- Alt+→ walks all 7 changes in seq order and stops at the end
- Alt+← and [ go back; Alt+Shift+←/→ jump to first / last
- an edge change frames both ends and the Inspector shows "+ add calls quote → qualifiesForFreeShipping"
- X rejects and A accepts the current change, each moving on to the next
- Proposed changes are listed in seq order with #n badges and the current one marked
- hovering a node shows signature, docstring, relations and the proposal change; it disappears on leave
- "Toggle Hover Cards" turns them off and on

### Modern components: select, search popup, overflow, reset view, icons
- custom dropdown: opens on body, keyboard picks, native value and change event stay in sync
- search results are visible above every panel (not clipped by the top bar)
- Files, Code search, AI and Inspector never clip content (sideways or at the bottom) and scroll inside their area in the bottom (short and tall), right or center area, narrow and wide
- breadcrumbs use chevron icons
- Reset view clears selection and heat and fits the graph (button and command)

### Settings tabs and native wording
- Settings has five tabs, deep-links from the palette, and switch rows lay out cleanly
- a Documentation setting saves; the About tab shows the version and open-source credits
- the last open tab is remembered
- no tool names in visible text or tooltips

### Design view: health, layers, overlays, edge descriptions
- Design view shows the architecture health grade (A) with what costs points
- code health: a second score from complexity, CRAP, duplication, maintainability and git change risk (38 functions measured); the Health tab shows the evidence; the Inspector shows a function's metrics
- Design ▸ Config shows the defaults in effect (every limit marked default) and the suggested design.yml opens in an editor; Cancel writes nothing
- an invalid design.yml is refused with the reason; a valid one is saved, re-analysed, and its values show as "project" with their reasons
- layer violations from design.yml are listed and become Design findings
- overlays colour the graph by layer and by coupling, and turn off
- the Inspector shows a folder's layer and coupling (Ca, Ce, I, A, D)
- a link is explained in words from both ends' docs and the code: "quote calls applyDiscount with (subtotal, discount) to apply a discoun…"

### Docs check and Add documentation entry points
- docs check: local rename is "no logical change", changed logic and a new symbol need docs
- the Docs check card lists what to update and what needs nothing
- an undocumented symbol offers "Add documentation" in the Inspector

### Apply a proposal's code without AI: review, write, undo
- Apply reviews the proposal's own code: 2 files would change, the change without code is listed for the AI; nothing is written yet
- Apply writes exactly the reviewed code (a diff and a new function), with no AI
- Undo restores both files

### Lazy loading: the graph first, findings after; an unchanged repository opens without re-indexing
- the stored index is per folder: an outline (folders, files, file relations) drawn first, one symbol chunk per folder, then findings and the design report — all compressed
- opening an unchanged repository shows the stored graph (after 7ms here), attaches findings and design, and does not re-index
- lazy per folder: the outline shows first (0 symbols loaded), opening a folder loads its symbols, then the rest and the findings attach

### Verify a proposal against the standards (rules, design.yml) and auto-approve what passes
- a loaded proposal is verified: its code against the rules (as it would be after Apply) and its structure against design.yml; each change is marked pass / fail, failures grouped by rule
- with "Verify and auto-approve" the changes that meet the standards are accepted; the failing one waits for review

### Discover rules and limits: calibrated limits with evidence, skip, adopt into design.yml
- Suggested: 6 calibrated limits with a risk profile and the common limit as the target; the stack is detected
- Skip hides a suggestion; it is remembered and can be shown again
- Adopt writes design.yml (thresholds.cyclomatic: 6 with its reason) after confirmation and re-indexes
- "Not useful" hides a finding (float-money-formatting) and counts it against its rule
- "Baseline Current Findings" records 17 findings in codeatlas/baseline.json: they are hidden and only new ones show; "Show baselined" brings them back

### Editor: edit, save, conflicts; Source control: stage, commit, branch, history, discard
- a file is edited in place: the unsaved dot shows, nothing is written until Save, Save writes it
- a diff is side by side even in a narrow panel (both panes visible) and switches to Inline and back
- saving over a file changed on disk asks: Compare shows both versions, Overwrite keeps mine
- Source control lists the change; Stage moves it to Staged; clicking it shows the side-by-side diff with HEAD
- Commit records the staged change with the message
- a branch is created and switched to, and the branch picker switches back
- File history lists the commits of the file; a commit shows what it changed
- Discard (after confirmation) restores the file from the last commit

### Terminal
- Mod+` opens a shell in the repo and runs commands (pty)
- a second terminal tab opens and can be killed

### Movable panels and layout persistence
- Files tab moves to the right panel next to the Inspector
- dragging the Patterns tab onto the right strip moves it
- Mod+J / Mod+Alt+B toggle the bottom and right panels

### OpenWiki and workspaces
- the Docs wiki section says which pages are out of date because their sources changed
- Docs view: Code documentation (coverage, docs everywhere in one go), Docs wiki (generate / update / ask / browse), Workspaces (link)
- workspace from the OpenWiki registry opens as one graph with 1 cross-repo links
- an accepted AI link is saved and drawn (resolution "ai") when the workspace loads
- "Link Repositories…" creates a workspace in the app, in the wiki registry format (no wiki program)

### Appearance: Graphite default, accent, density, system theme, colour schemes, languages
- the default scheme is Graphite: a neutral near-black (or near-white) primary, no indigo
- Settings ▸ Appearance: a preset swatch (Teal) and a custom colour change the accent at once and are saved
- Compact density lowers row heights
- System follows the operating system's light / dark setting while it runs
- Import colour scheme: kind and proposal colours apply to the graph; invalid files are refused; Delete removes it
- Language Español: settings, palette titles (searchable in Spanish) and labels are translated
- Language العربية: the window is right-to-left; the graph and code stay left-to-right
- back to English and Graphite: the original texts come back

### AI agent (pi): plan, apply, revert, errors
- "Document missing" → pi uses atlas tools → proposal drawn on the graph
- Auto mode edit is snapshotted, shown as a diff and reverted
- a provider failure is shown in the AI tab instead of hanging

### Folder docs: hover summary, Add documentation, Document Everything order
- a folder README becomes the folder documentation (index doc with its source)
- "docs-folder-missing" flags undocumented folders only
- "Add documentation" on a folder writes its README through the assistant and the index picks it up
- "Document Everything Missing…" works through folders and ends

### Describe a search in English (Code search)
- without an AI provider the description box is disabled with a "Set up AI" link
- the description became a tested pattern: editor filled, explanation shown, matches listed
- "Save as project rule…" writes codeatlas/rules/<id>.yml only after confirmation

### View bar, proposals end to end (Inspector review, compact views), Flow view
- view bar: tabs and pickers collapse to icons and stay inside the canvas; the centre keeps its minimum width
- review: every change of the proposal shows in the Inspector (label, code shape, why, Accept / Reject) above the node's usual Inspector sections, and is selected on the graph
- Proposals view: the whole proposal as a compact file-tree diff (+ new, - removed, ~ changed, → links)
- a malformed AI-written proposal (object ids, array code, missing new_parent / target) loads with warnings and steps without errors
- Flow view: eight stages (understand → commit) from the current state; Plan shows the proposal tree and Review goes back to the graph

### Behaviour docs: wiki brief, checklist, AI context files
- Docs ▸ Wiki: the brief card asks nothing; openwiki/INSTRUCTIONS.md holds the behaviour-docs brief with the behaviour-docs brief (business logic, terms, C4, EARS, app flows); an edited brief is never overwritten
- the Behaviour docs card lists business logic, terms, C4 levels 1 and 2, EARS, app flows and domain coverage, and turns complete when the docs are there
- "Update AI context files" adds the Code Atlas section to AGENTS.md (read the behaviour docs, keep them and the wiki in sync), keeps the rest, and is idempotent
- with "Keep AI context files up to date" on (the default), opening a repository writes the Code Atlas section and the wiki brief (openwiki/INSTRUCTIONS.md) without asking

### AI engines: a local CLI (ACP) runs the assistant, edits and code search
- Settings ▸ AI assistant: engine "Claude Code" is detected; provider, base URL and token rows are hidden (its own login is used)
- Plan mode on the CLI engine: Code Atlas tools over MCP, edits refused, the proposal is drawn on the graph
- Plan first: the chat's loop strip (8 stages) shows "Plan — waiting for your review · Your turn"; the assistant waits
- the chat's model picker lists the engine's models and switches the model
- chats are saved: "+ New" starts another, History reopens the earlier one with its messages
- Auto mode: the agent's writes (through the app and directly on disk) show as diffs and revert
- after Agent edits the code is checked against the standards: new findings show in the chat (grouped by rule); "Fix as per standards" fixes them in that chat and the check then passes
- with "Check and fix automatically" the same chat fixes what its edits added against the standards, without asking
- after Agent edits, the behaviour docs and wiki pages that cite the changed files show in the chat; "Update them" asks the same chat to bring them up to date
- Several chats: a plan from a chat that is not shown waits for you — the strip says "N other chats · M waiting for you", the picker marks it ◆, the Flow view lists the chats with their stages; the graph is left alone
- the chat list beside the conversation shows the waiting chat under "Needs you" (Your turn), and the AI tab counts the chats that need you
- selecting it in the chat list opens it: its plan loads with Review / Apply / Implement with AI, the strip shows Plan — your turn, and the badge clears
- a chat that is not shown asking questions moves under "Needs you" — Ask — waiting for your answers
- Plan, then implement in a chat that is not shown: after its plan the same chat implements it in the background (Agent mode), without loading it onto the graph
- Plan, then implement (Settings ▸ Standards ▸ How changes are made): the plan shows, then the same chat implements it without waiting
- sending a chat message shows the Flow view (Settings ▸ AI assistant ▸ Show the Flow view when a chat starts)
- change first: the agent's edits become a proposal built from the changes; the Flow view's Plan stage shows it and Review steps through it in the Inspector
- code search in English runs on the CLI engine without any API key
- "Ask the wiki" runs on the engine and calls OpenWiki's own search tool (no wiki program, no key)
- "Generate wiki" runs the engine in Auto mode through OpenWiki's whole page-job lifecycle (begin, plan, next page, write, submit, finish): the pages are written
- "Generate design.yml with AI" drafts layers with descriptions through the engine; the draft opens for review and nothing is saved on Cancel
- "Ask the assistant" in Discover: the engine submits rules; only the one that passes its own examples and runs on the code is listed, with the doc line it comes from
- Tests: the assistant suggests scenarios (checked against the index), Add selected tests writes them, and Run Tests with AI asks it to pick and run the affected tests
- "Fix with AI" on a finding sends it (rule, message, location, suggested fix) to the engine
- when the assistant says a finding is a false positive, the chat offers "Mark as false positive"; marking hides it, keeps the code and the reason and counts it against the rule
- "Fix together" opens a new chat titled by the task (the earlier chat stays), shows the findings grouped by rule and sends them in one prompt grouped by rule
- "Fix one by one" runs a queue in one chat: one turn per finding, re-index after each, result per finding

### Parity snapshot: every command of the app is listed for the Code OSS shell
- 175 commands match the parity snapshot the Code OSS shell is checked against

### no console errors (repo)

### Layout restored after restart
- tab placement and the open side view survive a restart
- "Reset Layout" restores the default arrangement

### no console errors (relaunch)
