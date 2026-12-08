# Changelog

All notable changes to Code Atlas. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/)
and the project uses [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added
- **IDE: workspaces, lazy loading and flow stages like the app.** With a workspace open, Findings, Rules, Baseline,
  Discover, proposal Apply / Verify and test runs follow its repositories: feedback is merged and goes to the
  repository that owns the finding, and "Choose Project for Rules…" picks the repository whose rules are shown (the
  engine's `finding:feedback` does the same for the app). The IDE loads a stored index in parts (outline, folder
  chunks, then findings), and the chat moves the Flow stages (`ai:sessionSet`). The IDE e2e suite (33 checks) now
  runs verify with auto-approve, Apply and Undo, a full Fix One by One and a full Document Everything run, and a
  two-repository workspace.
- **IDE parity complete: zero todo.** Every command, IPC channel, requirement, e2e spec, agent tool, setting and UI
  string of the Electron app is mapped in `ide/parity/parity.json` (UI strings classified by the screen that shows
  them), each "ide" entry naming the test or IDE check that verifies it. Also: Save Project Rule checks a rule
  against its own examples first, and "Ask the Assistant for Test Scenarios" fills the Tests view's Suggested.
- **IDE: the app's feature gaps closed (part 2).** The chat follows "How changes are made" (plan first waits
  with Apply / Implement with AI; plan, then implement goes on in Agent mode; change first shows the edits as a
  proposal), shows a proposal as a file-tree diff, runs the standards card (Fix as per standards / Ignore, or up
  to 2 automatic rounds) and offers tests for changed code once. A missing or signed-out CLI offers the built-in
  engine. Reviewing a proposal shows each change on the graph (both ends of a link) and in the Inspector; verify
  auto-approves passing changes and offers Revise with AI; Apply offers Undo and Implement the rest with AI. A link
  picked on the graph opens "What this link means". Document Everything Missing runs folder, file and symbol
  batches in one chat; Describe a Test to Write offers Write tests or Suggest scenarios. The IDE e2e suite has 30
  checks (findings filters, Design tabs, Workspaces, Discover, describe a search, Document Everything, ACP engine).
- **IDE: the app's feature gaps closed (part 1).** The graph shows loaded proposals (overlay colours, badges,
  Show on Graph, Export Merged Index) and the index skeleton while a first index is built; Load Index File and a
  Workspaces view (open, rebuild, use for the agent, link repositories, AI-suggested links, visualize the wiki).
  Findings gain severity / category / text filters, details with the rule's fix preview, Apply rule fix as a
  quick fix, and Fix One by One (a queue with skip, stop and a results page). Rules gain Analysis, Other analyzers
  and Suggested groups with evidence, Adopt / Skip / Ask the assistant / Refine with AI, and a commit-message
  check. The Inspector shows docs, proposed changes, metrics against limits, findings per rule, tests, wiki pages,
  design and impact. Design has Overview / Layers & cycles / Hotspots & patterns / Config tabs, ISO/IEC 25010
  rows, and a validated Save Design Config. The status bar shows docs coverage and what is shown.
- **IDE: the app's AI actions, standards check and AI setup.** Document Selected Symbol / Missing / Everything,
  Explain Design, Suggest Refactoring, Draft ADR, Generate design.yml, Fix Findings (selection, checked, shown),
  Write / Describe / Run Tests and Ask / Generate / Update Wiki open VS Code's chat with the `@codeatlas` request
  and the selection attached. Check Uncommitted Changes Against Standards lists findings in Problems; New Project
  Rule opens an unsaved rule template; "AI Assistant: Engine, Provider and Token…" keeps the key in secret
  storage. Saving a file syncs the index. The Remote Sessions view shows each server's paired clients.
- **IDE end-to-end suite** (`npm run ide:test`, `ide/test/e2e.mjs`): 23 browser checks of the migrated
  workflows, run by a new `ide` CI job; the parity map now cites them (ROADMAP parity checklist).
- **Webhooks from GitHub, Linear and Jira** (`codeatlas serve --webhooks`, ADR 0048): a ticket labelled
  `codeatlas` (or a collaborator's keyword comment on GitHub) starts a Plan task on the server, flagged for review
  in the Remote Sessions view. Deliveries must be signed (HMAC-SHA256) and are accepted once; ticket text reaches
  the agent only as untrusted data; secrets come from environment variables named in `serve.yml`.
- **Remote sessions** (`codeatlas serve`, ADR 0047): run agents on a server, each task in its own git worktree,
  and review, apply and revert their work from the IDE's Remote Sessions view or `codeatlas sessions`. Clients
  pair with a one-time token and use an expiring, revocable session token sent only in the Authorization header;
  the server lists its clients and serves MCP at /mcp behind the same tokens. The agent now refuses to start
  outside an opened repository.
- **IDE: chat in VS Code's chat view.** `@codeatlas` now runs each VS Code chat on the engine's AI session
  (pi or a local CLI): Ask plans and ends with a proposal (Review proposal, Show intent), Edit / Agent makes the
  change (Show changes in VS Code's multi-diff, Revert all), with tool calls as steps, the standards, docs and
  wiki checks of the changes, follow-ups, and `/propose`, `/agent`, `/fix`, `/docs`, `/tests`, `/design`, `/find`,
  `/wiki`. The model picker lists the engine's models. A Flow view shows every chat's stages, with a badge for the
  chats waiting for you (ADR 0046).
- **Core service** (`src/core`): every feature of the app as one host-neutral table of channels, so the
  Electron app, the coming Code OSS shell and `codeatlas serve` share the same handlers and index options
  (ADR 0042). The Electron app is unchanged in behaviour.
- **Code OSS shell** (`ide/`, ADR 0043): Code Atlas on Code OSS 1.149, built from a pinned upstream with a
  `product.json` overlay, three numbered patches and the built-in Code Atlas extension. GitHub Copilot is
  removed. VS Code's chat view answers as `@codeatlas`, and the browser build serves webviews itself
  (`npm run ide:fetch`, `ide:prepare`, `ide:build`, `ide:web`, `ide:upgrade`).
- **IDE: Findings and Rules, natively.** Activity bar views: Findings (group by
  rule, file, category or severity; checkboxes; Not useful, False positive, About the rule; Baseline; show
  hidden) and Rules (on/off checkboxes, severity, customize, delete, read-only YAML, fixed / dismissed counts
  and noise, Discover). Findings are also diagnostics in Problems and the editor, with quick fixes. A status
  bar item shows the index state. Every engine setting is a `codeatlas.*` VS Code setting, generated from
  `AppSettings` by `ide/scripts/contributions.mjs`. `ide/PARITY.md` tracks each Electron feature in the IDE.
- **IDE: Tests and Design.** The repository's tests in VS Code's Testing view, run by the engine's detected
  runner (live output, pass / fail, cancel, and a coverage profile that loads the repository's coverage
  report); a Tests view (overview, suggested tests, layers, modules); and a Design view (score, health, cycles,
  layer violations, hotspots, patterns, layers) with design.yml opened or suggested as an unsaved file.
- **IDE: Proposals.** Load proposal files, review their changes in order (A / X, [ ], Alt+arrows) with each
  change's page beside its code, verify the accepted code against the standards, and apply it through VS Code's
  refactor preview (only the changed lines; files changed since they were read are skipped).
- `siteOf` and the new `narrowEdit` live in `src/shared/applycode.ts`, shared by the app and the IDE.
- **IDE: Inspector.** In the Explorer, the symbol under the cursor with its docs, metrics, relations, findings,
  layer and coupling, and on request its impact with Run Affected Tests.
- **IDE: Docs, and separate activity bar items.** A Docs view (coverage, most undocumented files, the docs
  check of uncommitted changes, the docs wiki and stale pages, the wiki brief, behaviour docs, AI context files
  with Update). Findings, Rules, Docs, Tests, Design and Proposals each have their own activity bar item and
  icon, as in the Electron app.
- **IDE: Code Search.** Its own activity bar item, laid out like VS Code's Search view: one box with toggles
  (describe in words, YAML rule), Replace behind the chevron, files to include and language behind "…", help
  and examples only when needed; results show their source line with the match highlighted; Replace All
  through VS Code's refactor preview; the snippet lab (does it
  match?, syntax tree as a read-only document); Save as project rule; and Find Code by Description (Ctrl+Alt+F).
- **IDE: the graph.** "Show Graph" (Ctrl+Alt+G) opens the app's graph in an editor tab: Graph, Canvas, Wheel and
  Districts with lenses, layouts, box depth, links, filters, hover cards and Design overlays, in the VS Code
  theme's colours. Selecting a node opens its code beside it; Show in Graph, Impact Analysis and Code Search
  reveal, heat and highlight on it; every view, lens, layout and navigation step is a command.
- **One MCP server** (ADR 0044): `codeatlas mcp` now serves every tool the built-in agent has (plan mode by
  default, `--mode auto` for edits) beside the older codeatlas_* tools, the skills, rule packs and proposal schema
  as resources and prompts, and refuses paths outside the repository. `codeatlas mcp --http` serves the same over
  Streamable HTTP with a bearer token. In the IDE, VS Code's MCP clients get it automatically (`codeatlas.mcpMode`).
- **Explicit session state** (ADR 0045): the core keeps where each chat is in the loop (mode, stage, waiting, touched
  files, tool calls, tests, proposal) and sends it to every window; the loop strip and Flow view read it instead of
  guessing. In Plan mode the proposal appears once the planning turn settles; Plan → Agent switches only on request.
- **Proposal intent** ("Show Proposal Intent", Intent on the chat's proposal card; the IDE's Proposals view): each
  change's symbol, file, action, before and after, impact and state (pending, accepted, rejected, conflict,
  applied), without code. A diff that is already in the file now reads as applied instead of a conflict.
- **IDE: Set Up This Repository walkthrough.** The app's setup flow as a VS Code walkthrough (inline docs, docs
  wiki and AI context, rules, tests and coverage, code search), offered once per workspace after its first index
  and any time with "Set Up Repository…".
- **IDE: translations from the app's catalogs.** `ide/scripts/l10n.mjs` localizes the extension's manifest
  (`package.nls.<locale>.json`) and runtime labels (`l10n` bundles) in the app's 12 languages at prepare; strings
  no catalog has yet stay English.

### Changed
- **License:** changed from MIT to Apache-2.0 (`LICENSE`, `package.json`, `package-lock.json`; docs-site
  footer updated; `NOTICE` references to third-party MIT-licensed work unchanged).
- *Release: add missing builds* also refreshes `SHA256SUMS.txt` and the download table when nothing is
  missing, so installers uploaded by hand show up in the release notes; CONTRIBUTING explains how to build a
  system yourself and upload it.

## [0.2.0] — 2026-12-01

The first public release.

### Added
- **Chat list in the AI tab:** chats beside the conversation grouped as Needs you, Working and Recent;
  select one to open it; the AI tab and the top bar's AI button count the chats that need you.
- **Several chats in the flow:** each chat keeps its own stage, edits and checks; the strip, the chat
  picker (◆ waiting) and the Flow view's chat chips show which chats work or wait for you. A plan from a
  chat that is not shown waits until you open it instead of taking over the graph.
- **The chat follows the flow:** a loop strip in the AI tab shows where a request is (Plan — waiting for
  your review, Implement — 2 files changed, Commit — ready to commit; "Your turn" when it waits); the Flow
  view shows the same stage and note.
- **Plan, then implement:** a third way in Settings ▸ Standards ▸ How changes are made — the plan shows, then
  the same chat implements it without waiting. Plan first now clearly waits after the plan, and Implement
  with AI continues in the same chat.
- **CI on macOS, Linux and Windows; tested releases:** the Release workflow runs the tests first, then
  builds macOS dmg + zip, Windows NSIS + zip and Linux AppImage + tar.gz with SHA256SUMS (or artifacts only
  when run by hand).

- **Flow view (AI SDLC):** understand, ask, plan, implement, test, verify, document, commit — one
  view with each stage's state and next action; opens when an AI chat starts; the assistant asks
  clarifying questions first.
- **Plan first or change first:** review the proposal before applying, or let the assistant edit
  and review the proposal built from its edits (Show as proposal).
- **Simpler changes:** ops as `add_function`, `update_method`, `delete_class`, `add_calls`; every
  change shown as a compact code shape and the proposal as a tree diff (idea from HumanLayer's
  show-me skill); review happens in the Inspector with Accept / Reject / Previous / Next.
- **AI context files kept up to date** when a repository opens (setting, on by default).

### Changed
- **Flow view as a loop:** the stages sit on a ring with arrows going round (Commit back to Understand),
  progress and the AI's activity in the middle, the chosen stage's details beside it.
- **Reviewing a change keeps the Inspector:** the change card sits above the node's usual sections.
- **Wiki brief without asking:** `openwiki/INSTRUCTIONS.md` is written when a repository opens and on
  Generate (never over an existing brief); the "Create brief" button is gone.

### Fixed
- Files the agent changes outside the app (shell, formatter) were not snapshotted or revertible when the
  repository path went through a symlink or a short name (macOS temp folders, Windows): paths are now
  compared as real paths. The docs and standards checks of changes had the same problem and are fixed too.
- Tests pass on Windows runners (git line-ending conversion, short temp paths).
- Releases are published with the systems that built (a system without a free runner is marked *not built
  yet* and built later by the *Release: add missing builds* workflow, every 3 hours, which attaches it to the
  same release and refreshes the notes), instead of waiting for all three.
  A release is gated by the Linux checks (all tests + e2e); macOS and Windows run their unit tests in their own
  build jobs.
- CI: the dependency audit retries when npm's audit service errors (and warns after 3 tries) instead of failing
  the build; real high / critical vulnerabilities still fail it.
- CI: the end-to-end suite installs its own Playwright; a failed agent test can no longer hang the unit
  tests (sessions stopped after each test, `--test-force-exit`).
- Docs site: published from `main` only (dev pushes check that it builds); it needs Pages set to
  "GitHub Actions" once in the repository settings.
- A chat that is not shown asking questions, stopping with an error, or with findings waiting for Fix /
  Ignore is now marked as needing you; Ignore moves the chat on to Commit.
- Plan, then implement in a chat that is not shown is now covered by an end-to-end test.
- The e2e harness retries git while the app holds the index lock (a flaky failure).
- AI-written proposals with object ids, array code or missing fields no longer break review.
- No empty band under the top bar on the start screen; the view bar pickers match, collapse to
  icons and stay inside the canvas; the centre keeps a minimum width.
- **Behaviour docs in the docs wiki:** a default OpenWiki brief (`openwiki/INSTRUCTIONS.md`) that
  keeps business logic, terms (domains and cross-repo terms), C4 level 1 and 2 diagrams (Mermaid),
  EARS requirements and Cockburn app flows per domain in `openwiki/behaviour/`; a checklist with
  Write behaviour docs with AI / Fill gaps; `codeatlas behaviour-check`.
- **Docs follow behaviour changes:** prompts read the behaviour docs first; after Agent edits the
  chat lists the docs and wiki pages citing the changed files (Update them, or automatically).
- **AI context files:** a managed Code Atlas section in AGENTS.md (and CLAUDE.md, GEMINI.md,
  Copilot instructions when present); `codeatlas ai-context`.
- **Appearance:** a calm Graphite default (no more indigo washes), Light / Dark / System themes,
  accent presets (Graphite, Blue, Teal, Green, Orange, Rose, Indigo) or any custom colour,
  Comfortable / Compact density, and importable colour schemes (`codeatlas-theme.json`) for the
  graph's kinds and relations and the proposal, severity and impact colours. Neutral graph palette.
- **Modern components:** one set of buttons, fields, segmented tabs, list rows (selection bar),
  dialogs and toasts with clear hover, press and keyboard-focus states; reduced motion respected.
- **13 display languages:** English, 简体中文, Español, हिन्दी, العربية (right to left), Français,
  Português, Русский, 日本語, Deutsch, 한국어, Bahasa Indonesia, Türkçe; the assistant replies in yours.
- **Views level by level inside files:** Canvas, Wheel and Districts show a file's functions,
  classes and types and the calls between them; double-click drills in.
- **Code search explained:** what it is for, Say what to find → Replace every match, examples per
  mode, and "Try a pattern on a snippet" (was the rule lab).

### Fixed
- Open boxes in the graph no longer overlap (the layout measures what it drew and lays out again).
- Zoom buttons zoom around the selected box; the Graph shows both the lens and the layout pickers.

### Added
- **Tests: run, describe, discover.** Run tests with AI (it picks what your changes affect, the
  selection or all, and explains failures) or ▶ Run a test file directly; describe a test in plain
  words; **Suggested** tests the repository is missing (requirements, documented errors and
  examples, complex or bug-prone untested code, entry points, the assistant's scenarios) — pick and
  Add selected tests.
- **Set up a repository:** an optional step-by-step flow when a repository is first opened —
  inline docs, docs wiki, rules (discover + your own rules in plain words), tests and coverage;
  reopen it from the project menu.
- **Write tests with AI:** for the project, a module, a file or the Inspector, following a new
  test-writing skill (business rules from the inline docs, requirements and docs wiki first); the
  chat offers to add tests after the assistant changes code, or to set tests up when there are none.
- **Tests view:** coverage, files tested, test cases, described tests, tests without assertions and
  the test-to-code ratio; tests per layer and per module with the untested files; every test file
  with its cases and what each checks; the tests of a file in the Inspector; Describe test cases
  with AI.
- **Back / Forward** in the breadcrumb bar; clicking the empty canvas clears the impact heat.
- **False positives:** mark findings (also from the assistant's answer), hide them and improve the
  rule from them with AI.
- **Files view first** with the editor in a panel, and the project (name, branch, details, recent)
  in the top bar; ⓘ tips on every metric, score and rule group; Docs: Document all, per folder.
- **Views and lenses:** Canvas (files in columns by dependency depth), Wheel (a ring by folder with
  dependency chords) and Districts (a treemap by lines of code) next to the Graph, after Flare (MIT);
  lenses colour every view by hotspots, activity, risk, coverage, instability, cycles, findings or
  docs; Settings ▸ Views: scope shows the current level or the full repository in every view.
- **Link limit for open boxes:** boxes open by default, smallest first, only while a level keeps at
  most 150 links (configurable); boxes you open always open; over the limit name-only links are
  hidden too. Opening or closing a box keeps the zoom and the box in place.
- **Code health:** per-function cyclomatic and cognitive complexity, nesting, estimated Big-O,
  Halstead measures and the Maintainability Index; **CRAP** from your coverage report (lcov,
  Istanbul, Cobertura, coverage.py, JaCoCo, Go); duplication (copies found even when renamed);
  git hotspots, change coupling and the truck factor; class metrics (WMC, DIT, NOC, CBO, RFC).
  A 0–100 health score in **Design ▸ Health**, metric tiles in the Inspector, *Health*
  findings with limits in design.yml.
- **Other analyzers:** findings from SARIF 2.1.0 reports (ESLint, Ruff, Semgrep / Opengrep,
  CodeQL, golangci-lint…) under *Other analyzers*.
- **Discover rules and limits** (Findings ▸ Rules ▸ Suggested, `codeatlas discover`): health limits
  calibrated on the codebase (risk profiles, gate and target), conventions mined from the code
  (names, call pairs, layers), rules the docs and docs wiki state (`forbid:` in design.yml), the
  commit-message convention, standards packs and rules written by the assistant — each with its
  evidence and self-tested; adopt for new code only with `codeatlas/baseline.json`.
- **Security pack:** 172 rules for 15 languages (from ast-grep-essentials, Apache-2.0), CWE and
  OWASP Top 10:2025 tagged, off until enabled.
- **Not useful** on a finding and per-rule noise rates; **Baseline Current Findings**.
- ISO/IEC 25010 view of code health; dead-code and layer-skip checks (ISO/IEC 5055).
- Rules tab grouped into Project, Bundled, Analysis and Other analyzers, with folded topics.
- **Open boxes in place:** each box in the graph can show its contents and the links between
  them, at every level (1 level deep by default); the ⊞ / ⊟ button in a box's corner opens or
  closes it. *Expand / Collapse Selected Box* (Ctrl/Cmd+Alt+E), *Collapse All Boxes*.
- **Standards check:** proposals are verified against the rules and design.yml (optionally
  auto-approving what passes); after each Agent run the changed files are checked and the
  chat offers *Fix as per standards*; *Check Uncommitted Changes Against Standards*.
- **Apply a proposal's code without AI**, with a hash check and Undo.
- **A chat per AI task**, running in parallel; findings in a chat grouped by rule.
- Redesigned Inspector and Proposals views; Findings as a problems panel; VS Code-style chat.
- **Large repositories:** measured indexing phases, parsing on several threads, only changed
  files re-parsed, *Shown but not indexed* for vendored and generated code, the graph drawn at
  once with symbols loaded per folder, rules-only re-runs, a shareable parse cache
  (`codeatlas cache export / import`).

### Fixed
- Panels moved between areas did not scroll; the start screen was hidden by the bottom panel.
- Docs wiki generation with a local CLI engine wrote no pages (its tools were not reachable).
- Side-by-side diffs fell back to inline in narrow panels.

## [0.2.0-pre] — 2026-11-25 (not released; part of 0.2.0)

### Added
- **Findings you can act on:** findings grouped by category, rule or file with checkboxes;
  **Fix together** (one prompt) or **Fix one by one** (a queue in one chat with progress,
  Skip and Stop); counts per category and "Rules ran: N (M with matches)".
- **The rule behind each finding:** origin (default, project, built-in), YAML, examples and
  matches; **Customize for this project**, **Refine with AI**, turn off, change severity.
- **Findings ▸ Rules:** every default, project and built-in rule with its state, per project.
  `codeatlas/rules.yml` (`disabled`, `severity`), `codeatlas rules`, agent tool `atlas_rules`.
- **Design ▸ Config:** the design.yml in effect (each value default or project), edit with
  validation, suggest from the structure, **Generate with AI** (layers with descriptions,
  limits with reasons). Design view in sub-tabs.
- **Editable files:** the Monaco viewer is an editor: Mod+S / Save All, unsaved marks, a
  conflict check (Compare / Reload / Overwrite), re-index after save, git change marks.
- **Source control:** status, stage / unstage, discard, commit, branches, fetch / pull / push,
  side-by-side diffs, file history, status letters in the explorer.
- **Docs view sections:** Code documentation (coverage, add inline docs everywhere in one go,
  docs check), Docs wiki (with an out-of-date notice), Workspaces.
- Rule self-tests (`npm run rules:check`), CI and release workflows, a documentation site.

### Fixed
- Findings showed only a few results for repositories indexed by an earlier build: the index
  is rebuilt when rules, design.yml or the indexing code change.
- Rules for several languages failed validation when saved or refined.
- The agent's findings tool reported findings it had just fixed (stale stored index).

## [0.1.0] — preview (not released)

First public preview: the drill-down code graph (ast-grep, 25+ languages), Inspector and
impact with test runs, findings and docs rules, structural search and rewrite, proposals
with a review stepper, the AI assistant (built-in agent or Claude Code, Gemini CLI, OpenCode
over ACP) with Plan / Auto modes and saved chats, design analysis, docs drift check, the docs
wiki through OpenWiki's tools, workspaces, integrated terminal and a VS Code-style workbench.

[Unreleased]: https://github.com/ArjunwadkarAjay/CodeAtlas/compare/v0.2.0...dev
[0.2.0]: https://github.com/ArjunwadkarAjay/CodeAtlas/releases/tag/v0.2.0
