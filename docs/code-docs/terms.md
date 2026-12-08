# Terms

## Domains

Each domain has an EARS requirements file and an app-flow (Cockburn use case) file.

| Domain | Purpose | Main modules | Requirements (EARS) | App flow |
| --- | --- | --- | --- | --- |
| Indexing | Turn a folder into the code graph: every non-ignored file, symbols, references, imports, links. | `src/main/indexer/*`, `src/main/store.ts`, `rules/lang/*` | [ears/indexing.md](ears/indexing.md) | [app-flows/indexing.md](app-flows/indexing.md) |
| Graph & Navigation | Draw one level of the graph, drill in and out, filter, search. | `src/shared/aggregate.ts`, `src/shared/model.ts`, `src/renderer/js/{graphview,filters,search,app}.ts` | [ears/graph-navigation.md](ears/graph-navigation.md) | [app-flows/graph-navigation.md](app-flows/graph-navigation.md) |
| Inspector & Impact | Explain a node (docs, relations, source, findings, wiki pages) and its blast radius with tests. | `src/renderer/js/sidebar.ts`, `src/shared/impact.ts`, `src/main/tests/runner.ts` | [ears/inspector-impact.md](ears/inspector-impact.md) | [app-flows/inspector-impact.md](app-flows/inspector-impact.md) |
| Rules & Findings | ast-grep YAML rules: findings (incl. missing docs), custom relations, link sites; the project rule set (overrides, rules.yml); fixing findings with AI. | `src/main/{rules,ruleset}.ts`, `src/main/indexer/attach.ts`, `rules/{docs,design,links}/*`, `src/renderer/js/{findings,rules}.ts` | [ears/rules-findings.md](ears/rules-findings.md) | [app-flows/rules-findings.md](app-flows/rules-findings.md) |
| Patterns | Structural search, YAML rules, rewrite preview/apply, rule lab. | `src/main/patterns.ts`, `src/renderer/js/patterns.ts`, `src/cli/ast.ts` | [ears/patterns.md](ears/patterns.md) | [app-flows/patterns.md](app-flows/patterns.md) |
| Proposals | Reviewable change plans drawn on the graph (overlay), review, unload. | `src/shared/proposal.ts`, `src/renderer/js/{planview,sidebar,app}.ts` | [ears/proposals.md](ears/proposals.md) | [app-flows/proposals.md](app-flows/proposals.md) |
| AI Agent | pi coding agent: Plan and Auto modes, documentation tasks, cross-repo link suggestions. | `src/main/pi.ts`, `src/pi/extension.ts`, `src/renderer/js/ai.ts`, `skills/codeatlas` | [ears/ai-agent.md](ears/ai-agent.md) | [app-flows/ai-agent.md](app-flows/ai-agent.md) |
| Design | Architecture health from the index: coupling (Ca, Ce, I, A, D), dependency cycles, layer rules (codeatlas/design.yml), hotspots, design patterns, smell rules, AI design review; plain-word edge descriptions. | `src/shared/design.ts`, `src/main/design.ts`, `rules/design/`, `src/renderer/js/design.ts` | [ears/design.md](ears/design.md) | [app-flows/design.md](app-flows/design.md) |
| Tests | The test suite at a glance and test by test: coverage, quality, tests per layer and module, and what each test checks. | `src/main/testsuite.ts`, `src/renderer/js/tests.ts` | [ears/tests.md](ears/tests.md) | [app-flows/tests.md](app-flows/tests.md) |
| Wiki & Workspaces | OpenWiki CLI for wikis and workspaces; merged cross-repo graphs; accepted AI links. | `src/main/{openwiki,workspaces}.ts`, `src/renderer/js/wiki.ts` | [ears/wiki-workspaces.md](ears/wiki-workspaces.md) | [app-flows/wiki-workspaces.md](app-flows/wiki-workspaces.md) |
| Terminal & Files | Integrated terminals (backend chain), the file explorer and the Monaco editor (explicit save, conflict check). | `src/main/terminal.ts`, `src/renderer/js/{dock,editor}.ts`, ipc `fileWrite` | [ears/terminal-files.md](ears/terminal-files.md) | [app-flows/terminal-files.md](app-flows/terminal-files.md) |
| Source Control | VS Code-like git: status, stage / unstage, discard, commit, branches, fetch / pull / push, diffs, file history, explorer letters and editor change marks. | `src/main/git.ts`, `src/renderer/js/scm.ts` | [ears/source-control.md](ears/source-control.md) | [app-flows/source-control.md](app-flows/source-control.md) |
| Workbench, Settings & Security | Activity bar, panels, layout persistence, command palette, keybindings, settings, token storage, IPC security. | `src/renderer/js/{workbench,commands,layout}.ts`, `src/main/{settings,secrets,ipc,main}.ts`, `src/preload/preload.ts` | [ears/workbench-settings.md](ears/workbench-settings.md) | [app-flows/workbench-settings.md](app-flows/workbench-settings.md) |
| IDE Shell | Code Atlas on Code OSS: the built-in extension (native Findings, Rules, chat participant, model, status bar, settings) and the scripts that build the shell from pinned upstream. | `ide/extensions/codeatlas/src/*`, `ide/scripts/*`, `ide/patches/*` | [ears/ide-shell.md](ears/ide-shell.md) | [app-flows/ide-shell.md](app-flows/ide-shell.md) |
| Remote Sessions | `codeatlas serve`: agents in git worktrees on a server; pairing and session tokens; IDEs and CLIs review, apply and revert their patches; webhook-started tasks. | `src/cli/serve.ts`, `src/cli/hooks.ts`, `src/cli/remote.ts`, `src/cli/sessions-cli.ts`, `src/main/git.ts`, `ide/extensions/codeatlas/src/views/sessions.ts` | [ears/remote-sessions.md](ears/remote-sessions.md) | [app-flows/remote-sessions.md](app-flows/remote-sessions.md) |

## Terms used in the repository

| Term | Meaning | Where in code |
| --- | --- | --- |
| Remote task | An agent run by `codeatlas serve` in its own git worktree at HEAD; clients read its session state and patch, and apply or revert the patch locally. | `src/cli/serve.ts RemoteTask` |
| Pairing token / session token | A one-time token (10 minutes) the server prints, exchanged for an expiring session token sent only as `Authorization: Bearer`; refreshed on reconnect, revocable. | `src/cli/serve.ts Auth` |
| AI action | A command of the app's AI features (document, fix, test, design, wiki) that, in the IDE, opens VS Code's chat with the `@codeatlas` request and the selection attached. | `ide/extensions/codeatlas/src/chat/actions.ts CHAT_ACTIONS` |
| Webhook task | A remote task started by a signed GitHub, Linear or Jira delivery for a labelled ticket; the ticket is untrusted text, the task runs in Plan mode by default and is flagged "needs review". | `src/cli/hooks.ts webhookRoutes` |
| Chat bridge | How a chat client other than the app (VS Code's chat view, the Flow view, a remote client) maps requests to core AI sessions and events to chat parts. | `src/shared/chatbridge.ts` |
| Node | One thing in the graph: repository, package, dir, file, class, function, method, field, …; has an id like `web/lib/pricing.ts::quote`. | `src/shared/types.ts` IndexNode |
| Container | A node whose children are shown at the current drill-down level. | `state.container` (context.ts) |
| Discovery / suggestion (candidate) | A rule, limit or layer set suggested for the repository with its evidence; nothing is written until it is adopted. | `discover/index.ts`, `shared/discover.ts Candidate` |
| Calibrated limit, gate, target | A health limit derived from the code's own distribution. The gate is the limit in effect (what today's code meets); the target is the common limit it should reach (design.yml `targets:`). | `calibrate()` |
| Risk profile | The share of code (lines) in each risk band of a metric (SIG model), e.g. cyclomatic 1–10 / 11–20 / 21–50 / > 50. | `riskProfile()` |
| Baseline | `codeatlas/baseline.json`: fingerprints of findings that predate a rule adopted for new code only; they are hidden so only new findings show. | `main/baseline.ts` |
| Fingerprint (finding) | sha1 of rule, file, symbol name and the normalized line text: stays when lines move. | `Finding.fp`, `fingerprint()` |
| Noise rate | Share of a rule's acted-on findings dismissed as "Not useful" (vs fixed); above 10 % a rule is noisy. | `main/feedback.ts` |
| Stack profile | Languages (files, lines), frameworks, test runners, linters and docstring style of a repository. | `discover/stack.ts detectStack` |
| Simple op (`<verb>_<category>`) | A change written as add / update / delete / move plus a node kind or relation (`add_function`, `delete_method`, `add_calls`); mapped to add_node … remove_edge. | `canonicalOp()`, `canonicalChange()` (shared/proposal.ts) |
| Change shape, proposal tree | The compact views of changes: a ≤ 8-line code shape per change and a file-tree diff of the proposal (+ / - / ~ / →). | `shared/changeview.ts` |
| Plan first / change first | Whether the assistant proposes before editing (review, then apply) or edits first and the edits become a proposal (`status: applied`). | `settings.proposalFlow`, `shared/fromchanges.ts` |
| Flow view | The centre view of the AI SDLC: understand, ask, plan, implement, test, verify, document, commit. | `renderer/js/flow.ts` |
| Behaviour docs | The project's behaviour in the docs wiki (`openwiki/behaviour/`): business logic, terms (Domains and Terms (cross-repo) tables), C4 L1/L2 diagrams, EARS requirements and Cockburn app flows per domain. | `shared/behaviour.ts`, `skills/codeatlas-behaviour/` |
| Wiki brief | OpenWiki's user-owned `openwiki/INSTRUCTIONS.md`, read on every wiki run; the Code Atlas default asks for the behaviour docs. | `defaultBrief()`, `settings.wikiBrief` |
| AI context files | AGENTS.md, CLAUDE.md, GEMINI.md, `.github/copilot-instructions.md`; Code Atlas keeps one managed section in them. | `agentsBlock()`, `writeAiContext()` |
| Accent | The one colour that marks primary buttons, the selection, focus and links (Graphite by default); a preset or a custom hex. | `shared/theme.ts ACCENTS`, `appearance.ts`, `[data-accent]` |
| Colour scheme | An imported `codeatlas-theme.json` with colours for node kinds, relations, proposals, severities and impact; validated, kept in the user data folder. | `shared/theme.ts validateScheme`, `main/themes.ts`, `palette.setScheme` |
| Density | Comfortable or compact spacing and row heights. | `[data-density]`, `--row`, `--s-*` |
| Display language, catalog | The UI language (System or a code); a catalog maps English UI strings to a language; core strings must all be translated. | `i18n.ts`, `src/renderer/i18n/*.json`, `scripts/i18n-check.mjs` |
| Level | The set of children of a container plus rolled-up edges. | `computeLevel` (aggregate.ts) |
| Open box (inner depth) | A box drawn with its contents inside it; links roll up to the innermost drawn box. Boxes open to a default depth and each can be opened or closed with its corner button; large boxes start closed (folded). | `LevelFilters.depth` / `open` / `closed`, `Level.parents`, `settings.graphDepth`, `state.boxOpen` / `boxClosed` |
| Relation | A typed edge: calls, imports, extends, renders, http_calls, messages, tested_by, … | `model.ts` RELATIONS |
| Confidence tier | How sure a link is: local, scoped, import, unique (typed/unique) or ambiguous. | `resolve.ts`, `model.ts` |
| Language pack | YAML file that maps a grammar's syntax to symbols, references, imports and bases. | `rules/lang/*.yml`, `astgrep.ts` |
| Facts | Per-file extraction result cached between runs. | `FileFacts` (astgrep.ts) |
| Rule | ast-grep YAML rule with `metadata.codeatlas.kind` finding / relation / link. | `rules.ts` |
| Finding | A rule match attached to a node, with severity, category, message and optional fix. | `Finding` (types.ts) |
| Docs mode | on / public / off: scope of missing-docs findings. | `settings.docsRules` |
| Link site | A route, client, producer or consumer found by a link rule; matched across projects. | `links.ts` |
| Cross-project link | An edge between two projects (http_calls, messages, depends_on); `ai` when accepted from the agent. | `links.ts`, `workspaces.ts` |
| Proposal | JSON plan (what, why, how, steps, risks, testing) plus node/edge changes. | `proposal.ts`, `docs/PROPOSAL_FORMAT.md` |
| Setup flow | The optional step-by-step dialog for a repository: inline docs, docs wiki, rules, tests and coverage. Opens once per new repository and from the project menu. | renderer `setup.ts`, `settings.setupSeen` / `setupPrompt` |
| Test candidate (scenario) | A test the repository is missing: a behaviour (title, given / when / then) on a target, with its evidence (requirement, doc, complexity, history, entry point or the assistant) and a priority; picked to be written. | `TestCandidateIpc`, `main/discover/tests.ts` |
| Test case | One test (test / it, def test_, func Test, @Test…) with its line, its description (doc comment or docstring) and its assertions; describe / class Test… are suites. | `TestCaseIpc`, `parseTestCases` |
| Module (tests) | The top folder of a file, one level deeper under src, services, packages, apps…, for tests per module. | `moduleOf` (testsuite.ts) |
| False positive | A finding the rule got wrong (the code is fine): hidden, kept with its code and reason in user data, counted against the rule, and used to improve it. | `main/feedback.ts` (`falsePositives`), renderer `falsepos.ts`, `improveRulePrompt` |
| Link budget | The most links a level may draw before boxes stop opening by default (smallest first); boxes opened by hand ignore it. Over it, name-only links are hidden. | `LevelFilters.linkBudget` / `trimAmbiguous`, `Level.foldReason`, `settings.graphLinkBudget` |
| View | A way to draw the files of the scope in the center area: Graph, Canvas (dependency-depth columns), Wheel (ring by folder) or Districts (treemap by lines of code). | `views.ts`, `src/shared/views.ts` |
| Lens | A measure every view is coloured by, green to red: hotspots, activity, risk, coverage, instability, cycles, findings, docs. | `lens.ts` |
| Scope | What every view shows: the current level (level by level, follows the breadcrumb) or the full repository. | `settings.viewScope` |
| Overlay | The graph with proposal changes drawn over it, rebuilt on every change. | `proposal.apply` |
| Anchor | A graph node a proposal change points at (for badges and focus). | `ChangeAnchor` |
| Heat | Underlay colour on boxes from impact analysis or a highlight. | `applyHeat` (app.ts), `graphview.ts` |
| Highlight | Nodes lit by a pattern search or the AI. | `state.highlight` |
| Impact | Transitive dependents of a seed, by depth, with risk and tests. | `impact.ts` |
| Workspace | An OpenWiki workspace: named set of repositories whose graphs are merged. | `workspaces.ts` |
| OpenWiki | LangChain CLI that writes `openwiki/` wikis and manages workspaces. | `openwiki.ts` |
| pi | The coding agent run in RPC mode for the AI tab. | `pi.ts` |
| Plan / Auto | Agent modes: read-only proposal vs file edits. | `PiSession` |
| Snapshot | A file's content saved before the agent first edits it, for diff and revert. | `pi.ts`, `extension.ts` |
| Activity bar | Icon strip that opens side views or toggles panels. | `workbench.ts` |
| Area | A tab strip plus body: bottom dock or right panel. | `dock.ts` |
| Command | A named action with optional key binding, shown in the palette. | `commands.ts` |
| Layout | Saved workbench arrangement. | `layout.ts`, `settings.layout` |
| Backend (terminal) | How a shell gets a pty: pty, python, script, pipe. | `terminal.ts` |
| Index store | The cached index and sync state per repository. | `store.ts` |
| `seq` | Optional positive integer on a proposal change: its place in the review order. | `ProposalChange.seq`, `orderedChanges` (proposal.ts) |
| Review stepper | Bar and keys (Alt+←/→, `[` `]`, A, X) that walk a proposal's changes in `seq` order. | `stepTo`, `decide`, `renderReviewBar` (app.ts) |
| Hover card | Floating description of a node or edge after a short hover. | `hovercard.ts`, `describeNode` (aggregate.ts) |
| House doc template | The documentation every symbol, file and folder gets: summary, purpose, how (1-3 lines), inputs, output, errors, side effects, example. | `skills/codeatlas-docs/references/doc-standard.md` |
| Docs drift check | Comparison of a changed symbol's signature, logic fingerprint and doc before/after. Verdicts: docs-required, docs-updated, no-logic-change, removed. | `docscheck.ts` |
| `docs-stale` | A symbol whose code changed but whose documentation did not (docs-required verdict); offers "Update documentation". | `state.docsStale`, `ai.ts` |
| Folder docs | A folder's README or language package doc, attached as `doc` to dir/package/repository nodes. | `dirdoc.ts`, `build.ts` |
| `docs-folder-missing` | Built-in finding for source folders without folder docs. | `attach.ts` |
| Docs coverage | Documented / total by level (repositories, folders, files, symbols). | `docsCoverage` (aggregate.ts) |
| Query session | Short read-only assistant session that turns an English description into a tested pattern or rule via `atlas_submit_query`. | `query.ts`, `ipc.ts` |
| Custom select | Body-level popup that replaces a native dropdown; the native element stays hidden and in sync. | `select.ts` |
| Credits | List of open-source components in Settings ▸ About; the only place tool names appear in the UI. | `index.html` |
| Architecture health | Score 0-100 and grade A-E: 100 minus weighted penalties for cycles, layer violations, hotspots and design findings, scaled by the number of source files. | `analyzeDesign` (design.ts) |
| Ca / Ce / I / A / D | Afferent and efferent coupling (files outside depending on a folder / used by it), instability Ce/(Ca+Ce), abstractness (abstract types share) and distance from the main sequence abs(A+I-1) (Robert C. Martin). | `UnitMetrics` |
| Layer | A named group of paths in codeatlas/design.yml; a layer may use the layers listed after it (or what `allow` says). | `DesignConfig` |
| Hotspot | Code over a threshold: long function, many parameters, large class or file, high fan-out (and most depended-on symbols, informational). | `Hotspot` |
| Design pattern hit | A pattern (Strategy, Factory, Builder, Singleton, Observer, Repository, Decorator, Composite, Adapter, Facade, Command, Template Method, Visitor, Dependency Injection, Chain of Responsibility) recognised from structure, with participants and roles. | `detectPatterns` |
| Design overlay | Colour of graph boxes by coupling, layer, cycles, hotspots or patterns, rolled up to the visible level. | `applyOverlay` (renderer design.ts), `setOverlay` (graphview.ts) |
| Edge description | A link explained in words without AI: verb of the relation, the target's doc as purpose, the caller's doc as context, the code at the reference line, and how certain the link is. | `describeEdge` (aggregate.ts) |
| AI engine | What runs the AI features: the built-in agent with a provider and token, or a local CLI (pi CLI, Claude Code, Gemini CLI, OpenCode) with its own login. | `settings.aiEngine`, `acp.ts` |
| ACP | Agent Client Protocol: JSON-RPC over stdio between the app (client) and a coding agent; sessions, prompts, streamed updates, permission requests, file reads and writes. | `AcpSession` (acp.ts) |
| Agent MCP server | The Code Atlas agent tools served over MCP for any engine. | `src/cli/agent-mcp.ts` |
| Git checkpoint | Dirty files recorded before an Auto turn; after it, every changed file's previous content is snapshotted for diff and revert. | `checkpoint.ts` |
| OpenWiki tools | OpenWiki's MCP tools (search, read, page-job lifecycle) proxied into every AI session; the engine writes, OpenWiki keeps state. | `openwiki-tools.ts`, `registerOpenWiki` (extension.ts) |
| Wiki registry | `wiki-workspaces.json` in the OpenWiki config folder: wikis, workspaces, active selections; written by the app with OpenWiki's rules. | `saveWorkspaces` (openwiki.ts) |
| Center area | The area of the graph: a Graph tab plus any panel placed next to it. | `dock.ts` (AREA.center) |
| Chat | One saved conversation with an AI engine (JSON lines in `<app data>/ai/chats/<repo hash>/<id>.jsonl`); several can run at once. | `chats.ts`, `ai.ts` |
| File visibility | What the tree shows: everything by default; git-ignored, other-ignored and dotfiles can be hidden. Ignored-but-shown files are not parsed. | `tree.ts` (`TreeOptions`) |
| Rule origin | Where a rule comes from: Default (bundled `rules/`), Project (`codeatlas/rules/`), Extra folder (Settings), Built-in check (design analysis, folder docs). | `ruleset.ts` (`RuleEntry.origin`) |
| Rule override | A project rule with the id of a default rule; it runs instead of the default. "Customize for this project" creates one. | `ruleset.ts` (`customizeRule`), `rules.ts` (`prepareRules`) |
| Rule config | `codeatlas/rules.yml`: `disabled: [ids]` and `severity: {id: level}` for any rule or built-in check, per project. | `ruleset.ts` (`loadRuleConfig`, `applyRuleConfig`) |
| Rule examples | `examples.bad` / `examples.good` on a rule; `npm run rules:check` asserts the rule flags bad and not good. | `tests/unit/ruleset.test.ts` |
| Fix queue | "Fix one by one": selected findings fixed in one task chat, one turn each, re-index and check after each; it keeps running while another chat is shown. | `ai.ts` (`fixQueue`), IDE `chat/queue.ts` |
| Pending chat request | A short label the IDE sends to the chat (e.g. "Implement with AI") whose full instruction and mode the participant takes once. | IDE `chat/send.ts` |
| Parity map | `ide/parity/parity.json`: every item of the Electron app mapped to an IDE contribution, a native VS Code part or dropped, with the check that verifies it. | `ide/scripts/parity.mjs` |
| Task chat | The new chat a task opens (fix findings, add docs, Document everything, implement a proposal, design review, wiki), titled by the task; other chats keep running in parallel. | `ai.ts` (`startTask`) |
| Grouped findings card | The card a fix task shows in its chat: the findings grouped by rule with counts and locations; the prompt is grouped the same way. | `ai.ts` (`findingsCard`), `prompts.ts` (`groupByRule`) |
| Code health | A 0–100 score from complexity, CRAP, duplication, maintainability and change risk, with the evidence for each part. | `main/health.ts`, `HealthReport` |
| Cyclomatic / cognitive complexity | Paths through a function (McCabe; tests needed) / how hard it is to follow (SonarSource: breaks in linear flow, weighted by nesting). | `indexer/metrics.ts` |
| CRAP | Change Risk Anti-Patterns: cc² · (1 − coverage)³ + cc; over 30 is risky. Needs a coverage report. | `coverage.ts crap` |
| Maintainability Index | 0–100 from Halstead volume, complexity and lines (Visual Studio scale). | `indexer/metrics.ts` |
| Estimated Big-O | Growth with input size guessed from loop nesting, sorting inside loops and recursion — a heuristic, not a bound analysis. | `indexer/metrics.ts` |
| Hotspot (git) | A complex file that changes often (churn × complexity, Tornhill). | `history.ts`, `health.ts` |
| Change coupling | Files that change in the same commits; without a dependency it is hidden coupling. | `history.ts` |
| Truck factor | How many top authors leaving would orphan more than half of the files (Degree of Authorship). | `history.ts` |
| Clone | Code copied elsewhere (40+ tokens, names normalized), found with winnowing fingerprints. | `indexer/metrics.ts fingerprints`, `health.ts findClones` |
| SARIF import | Results of other analyzers read from their SARIF reports (category "Other analyzers"). | `main/sarif.ts` |
| Index timings | Milliseconds per indexing phase in `meta.timings`; the status bar shows the total, its tooltip the phases. | `indexer/project.ts`, `store.ts timingLine` |
| Parse pool | Worker threads that parse files in parallel for a large repository (`parse-pool.ts`, `parse-worker.ts`). | `indexer/parse-pool.ts` |
| Scan cache | Per-file rule results keyed by size + mtime and the rules hash; only changed files are scanned again. | `rules.ts scanProject` |
| Index ignore | Shown but not indexed: vendored, generated, minified code (setting `indexIgnore`, design.yml `ignore`). | `indexer/tree.ts DEFAULT_INDEX_IGNORE` |
| Portable parse cache | A parse cache without machine-specific stats, shared from CI (`codeatlas cache export/import`). | `indexer/project.ts exportParseCache` |
| Standards | The project's rules: the code rules (bundled packs, `codeatlas/rules/`, `codeatlas/rules.yml`) and `codeatlas/design.yml`. A standards check counts only the findings a change adds (before vs after). | `main/standards.ts`, `shared/verify.ts` |
| Proposal verification | Each change of a proposal marked pass / fail / not checked against the standards before Apply; optionally auto-approves what passes. | `renderer/js/verifyview.ts`, ipc `proposalVerify` |
| Standards check after AI | At the end of an Agent run, the findings its edits added; fixed automatically or shown with Fix / Ignore (Settings ▸ Standards). | `ai.ts` (`onStandards`), ipc event `standards` |
| Sync reason | Why sync rebuilt the index: first, files, rules, app (indexing code), options, forced. | `store.ts` (`SyncResult.why`) |
| Unsaved file | A file edited in the editor and not saved yet (● on its name, the tab and the explorer row). Saving checks the file's hash on disk first. | `editor.ts` (`isDirty`), `dock.ts` (`saveFile`) |
| Save conflict | The file changed on disk since the editor loaded it: Compare, Reload or Overwrite. | `dock.ts` (`saveFile`), ipc `fileWrite` (`CONFLICT:`) |
| Change marks | Gutter bars for lines added, modified or deleted against HEAD. | `git.ts` (`lineMarks`), `editor.ts` (`setChangeMarks`) |
| Staged change | A change added to the git index (`git add`); Commit records the staged changes. | `git.ts`, `scm.ts` |
| Propose / Agent | The two AI modes (internally plan / auto): Propose writes a reviewable proposal with the code of every change; Agent edits files. | `ai.ts` (`setMode`) |
| Apply (proposal) | Writing a reviewed proposal's own code to the files without the AI: diffs, before/after, new symbols, removals; conflicts and changes without code are listed. | `shared/applycode.ts`, `renderer/js/applyview.ts`, ipc `proposalEdits` |
| View actions | Icon buttons a side view puts in the title bar, next to its count and the ? (explanation). | `workbench.ts` (`setViewActions`, `setViewBadge`) |
