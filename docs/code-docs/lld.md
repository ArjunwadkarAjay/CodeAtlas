# Low-level design

## Index format `codeatlas.index/v1` (`src/shared/types.ts`)
`{ meta, nodes[], edges[], findings[], sites[], rules[], proposals? }`. Node ids: `<path>` for files/dirs, `<path>::<Symbol>[.<member>]` for symbols. Edge: `{from,to,relation,confidence,count,resolution?,crossProject?}`. Resolution strings: `local|scoped|import|unique|ambiguous`, `rule:<id>`, `ai`.

## Indexer (`src/main/indexer`)
- `tree.ts` `listTree(root,{showHidden})`: BFS; `git check-ignore --no-index --stdin -z` per level (real paths), or `ignore` with nested `.gitignore`s; skips `.git`, optionally dotfiles; cap 200k entries.
- `langs.ts`: language → extensions/pack; registers dynamic grammars.
- `astgrep.ts`: loads packs, `extract(lang, source, pack)` → `FileFacts`; `sanitizeRule` drops kinds invalid for a grammar.
- `resolve.ts`: `resolveFacts` → raw rows with confidence tiers.
- `build.ts`: raw rows + dirs → nodes/edges (kinds normalised, docstrings parsed, tests marked).
- `project.ts`: per-file cache (`facts.json`), pack hash, calls rules scan and `attachScan`.
- `workspace.ts`: detects projects (ignore-aware), indexes each, `mergeIndexes`, cross-project links.
- `links.ts`: link sites (rules first, regex fallback) → http_calls / messages / depends_on; ambiguous only recorded.
- `attach.ts`: findings → innermost node (name hint for docs), relation rules → edges, fallback docs findings, drops findings of files not in the graph.

## Rules (`src/main/rules.ts`)
`prepareRules` collects YAML from sources, expands `languages:` per grammar (sanitised), writes temp rules + `sgconfig`; `runScan` calls `ast-grep scan --json=stream`; invalid rule files are dropped and reported, then the scan retries. `isPublic` implements docs mode "public"; docs findings in test paths are skipped.

## Rule set (`src/main/ruleset.ts`, renderer `rules.ts`, `findings.ts`)
`ruleSources` lists folders lowest precedence first (bundled links/docs/design, extra, sgconfig, project `codeatlas/rules`); `prepareRules` keeps the last document per id (project overrides default), skips `codeatlas/rules.yml` `disabled` ids, applies `severity` overrides and strips the `examples` key before writing the expanded rules for `ast-grep scan`. `applyRuleConfig` repeats disable/severity for built-in checks after `attachDesign`. `listRules` returns `RuleEntry` (origin default/project/extra/builtin, file, YAML, overrides/overridden, disabled, editable, examples); `BUILTIN_CHECKS` describes the analysis and folder-docs checks. Writes: `customizeRule`, `writeProjectRule` (after `checkRuleYaml` and, in IPC, `validateQuery` on the project), `deleteProjectRule`, `setRuleConfig`. IPC `rulesList/ruleCustomize/ruleWrite/ruleDelete/ruleConfigSet` take a project root that must be the repository or inside it (`projectDir`). Renderer: `findings.ts` (summary, grouping, selection, selection bar), `rules.ts` (rule panel, Rules sub-tab, edit dialog `editText`), `ai.ts` `fixTogether` / `fixQueue` (per-chat settle waiters, `#aiQueue` strip). CLI `codeatlas rules [id]`; agent tool `atlas_rules`.

## Editor and source control (`editor.ts`, `dock.ts`, `git.ts`, `scm.ts`)
`editor.ts` keeps a Map rel → { Monaco model, saved alternative-version id, disk hash }; `isDirty` compares versions; Mod+S / Mod+Alt+S call the dock's save hooks; `showDiff` uses a Monaco diff editor in `#viewerDiff`; `setChangeMarks` decorates the gutter. `dock.ts` `saveFile` → ipc `fileWrite(root, rel, text, expectedHash)` (main compares the SHA-1 on disk, writes inside the root only) → `fileHooks.saved` (re-index after 500 ms, Source Control refresh). `readSource` returns `hash` for whole-file reads. `git.ts`: `status` (porcelain v2 `-z`, paths relative to the opened folder via `--show-prefix`), `stage/unstage/discard/commit/branches/checkout/createBranch/fetchAll/pull/push/show/log/commitFile/lineMarks`; ipc `gitOp` dispatches by name after `projectDir`. `scm.ts` renders the view, decorates the explorer (`data-git`, MutationObserver) and sets editor change marks on open.

## Apply a proposal (`shared/applycode.ts`, `renderer/js/applyview.ts`)
`computeEdits(changes, read)` (pure) orders changes by `seq` and per change: `code.diff` → `parseDiff` + `applyHunks` (hunk placed at its line, else the nearest exact / whitespace-insensitive context match; else conflict); `before`+`after` → `replaceSnippet`; `add_node` + `after` → `insertSymbol` (parent class from `site.parent`, brace vs indentation languages; else end of file; null file → created); `remove_node` → `before` removed or the index line range. Outcomes: applied / already / conflict / needs-ai / no-code. Main `proposalEdits` reads files through `Roots.resolve` and returns edits with SHA-1s; the dialog writes with `fileWrite(path, updated, hash)` and undoes with `fileWrite(original, writtenHash)` or `fileDelete`.

## Side view frame (`workbench.ts`)
`setViewActions(view, () => ViewAction[])` and `setViewBadge(view, text)`; `renderHeader` draws them with `iconButton` and adds the ? toggle (`.show-help` on the view) when the view has a `.view-intro`. Icons: `icons.ts` draws inline stroke paths (`PATHS`) or uses the sprite; `actionItem` builds the large action rows.

## Task chats (`renderer/js/ai.ts`)
`startTask(title, mode, card?)` opens a new chat (`openChat(null)` unless the shown chat is empty), sets the mode and `pendingLabel` (the chat's title) and shows the card; the task then calls `ask`. `ask(text, mode, { quiet, chat })` sends to a chat that is not shown straight through `aiPrompt` (its session must be running); otherwise it starts the shown chat's session with `ensureSession`. The fix queue and `documentEverything` capture their chat and wait on `chatWaiters` for it, so they keep going while the user works in another chat; `noteIn` turns their final note into a toast when the chat is not shown. `findingsCard` groups by `groupByRule` (`shared/prompts.ts`), which `fixFindingsPrompt` also uses. The picker, recent chats and `#aiHistoryBtn.has-running` show chats still working.

## Inspector and Proposals views (`renderer/js/sidebar.ts`)
`showNode` starts with `.insp-head` (tags, name, id, location link, `.insp-tools`: Impact first, then icon buttons). `renderChanges` also fills `#proposalMeta` (`renderProposalMeta`: summary, progress bar, counts, changes with code) and draws change rows with `.op-chip`, `.code-chip` and icon Accept / Reject; `app.ts` sets the view's title actions (load, plan, apply) and badge.

## Indexing at scale (`indexer/project.ts`, `parse-pool.ts`, `build.ts`, `resolve.ts`, `rules.ts`, `store.ts`)
`indexProject`: `listTree` (with `indexIgnore` = setting or `DEFAULT_INDEX_IGNORE` + design.yml `ignore`: listed, not parsed, folders not expanded) → optional `onPartial` skeleton (`buildIndex` of files and dirs, `meta.partial`) → pass 1 settles cached (size + mtime) and grammar-less files and collects `scanKeys` → `scanProject(…, { files: scanKeys, cacheFile })` starts (only changed files when the rules hash matches; chunks of 200 paths) → `parseAll` (in-thread under 400 files, else `Worker` pool, results in order, `lastRun` mode) → `resolveFacts` (`memberCands` memo) → `buildIndex` (`resolveImport` uses `suffixIndex` / `dirSuffixIndex`, built once per file set) → await scan → `attachDesign` → `meta.timings`. `resolveDocs('auto', n)` → public over `LARGE_REPO_FILES`. `store.sync` adds `save` / `total`, writes `index.json.gz` (`writeIndex`, level 1) and keeps the timings in `state.json`; `loadIndex` / `readIndexFile` read gzip or plain JSON. `exportParseCache` / `importParseCache` (CLI `cache export|import`) drop size / mtime so entries are matched by hash.

## Lazy loading (`store.ts`, `ipc.ts indexRepo / indexPart`, `app.ts openRepo / loadStored`)
`store.sync` writes `writeStored`: `index.json.gz` (graph: `splitIndex` core, `meta.split`) + `index.extra.json.gz` (findings, design); `state.json` keeps `meta` and `timings`, so `sync({ lazy: true })` returns only `meta` when clean. IPC `indexRepo` always syncs (Re-index: `force` + `incremental`) and returns `IndexResultIpc`; `indexPart(repo, 'core' | 'extra')` returns the raw gzip bytes. Renderer `decodePart` (Blob → `DecompressionStream('gzip')` → JSON), `loadStored` draws the core (carrying the previous findings / design on a same-repo reload) and sets `extraLoading`, which attaches the extra part with `setIndex(…, { keepView })`; `openRepo` shows stored → syncs → reloads when changed, and shows `onIndexPartial` stages ('files', then 'graph') only while nothing better is on screen. `store.watch` collects changed paths (`pending`) → `sync({ changed })` → `indexProject` reuses `cache.tree` (listing + per-file size:mtime) when every changed path is a known file.

## Per-folder storage, rules-only rescan, watcher caches
`shared/chunks.ts`: `planChunks` (top-level folders, split one level deeper above `CHUNK_MAX_SYMBOLS`), `chunkOf`, `fileEdges` (relations rolled up per file pair and relation, `resolution: 'rollup'`), `splitOutline(core)` → outline (`meta.outline`, `meta.chunks`) + chunks, `mergeChunks(outline, loaded)` (real edges of loaded chunks + rollups starting in the others; all loaded → full graph). `store.writeStored` writes `index.json.gz` (outline), `index.chunk-<n>.json.gz`, `index.extra.json.gz`; `loadIndex` merges them back; `storedPart('chunk:<n>')`. Renderer `loadStored`: outline → `chunksFor(selected, container)` → all → extra (`finish`); `ensureLoaded(id)` from `openContainer`; `lazyCfg.minNodes` (3,000) loads small indexes in one go; `withPrevious` keeps findings / design on same-repo reloads. `indexer/project.ts rescanProject` (+ `workspace.rescanFolder`, used by `store.sync` when `why === 'rules'`): same `listingKey` and file set → drop `ADDED_EDGE` (rule:*, http, topic, manifest, package) → `scanProject` → `attachScan` → `attachDesign` → `applyRuleConfig` → `linkProjects`. `patchListing(root, last, changed)` applies watcher paths; `cachefile.ts readCache / writeCache` keep the latest parse and scan cache in memory (trusted while the disk file is unchanged or a write is pending) and write in the background.

## Standards check (`main/standards.ts`, `shared/verify.ts`, `renderer/js/verifyview.ts`)
`scanTexts(root, files)` writes texts to a scratch folder and runs `scanProject(root, { target, tag })` (the project's prepared rules, a one-off rules folder, removed after) — docs findings are dropped (the docs check covers them). `checkStandards(root, pairs)` scans the before and after texts of changed files and returns `introduced(before, after)` (matched by rule, file and symbol or collapsed text; counted, so a second copy is new). `designDelta(before, after, configOf(report))` runs `analyzeDesign` + `designFindings` on two indexes and keeps the new ones (by rule and symbol). IPC `proposalVerify` = `computeEdits` + `checkStandards` (findings blamed on the changes of their file whose code has the flagged line); `standardsCheck(root, 'head' | 'ai')` uses `docscheck.pairs`. After an Agent run main emits `standards` (when `standardsAfterAi` ≠ off); the renderer adds `designDelta` from the index before the edits (`noteEdits`) and after the re-index, then `onStandards` shows `standardsCard` or sends `standardsFixPrompt` (≤ 2 automatic rounds per chat, `stdRounds`). `verifyProposal` sets verdicts and, with `proposalCheck = verify-approve`, accepts passing unreviewed changes; `card` / `badge` render in the Proposals view.

## Patterns (`src/main/patterns.ts`)
`searchProject` (pattern or YAML rule, optional rewrite template, paths, limit) → matches + unified diffs; `apply` writes. `testRule`, `syntaxTree`, `normalizeLang`.

## Store and sync (`src/main/store.ts`)
Sync key = git HEAD + porcelain status (+ mtimes) or file mtimes, workspace mode, docs mode, visibility, plus `engine` (`engineKey()`: `INDEX_SCHEMA`, version and a hash of the compiled indexer/rules/design/shared code) and `rules` (`rulesKey()`: every YAML under bundled `rules/`, the project's `codeatlas/`, extra rule folders, `sgconfig.yml`). A changed engine or visibility rebuilds fully; changed files or rules re-index incrementally. `SyncResult.why` = first | files | rules | app | options | forced (ADR 0020). Files: `index.json`, `state.json` in `repoCacheDir`.

## IPC (`src/shared/ipc.ts`, `src/main/ipc.ts`, `src/preload/preload.ts`)
Channels are listed once in `CHANNELS`/`EVENTS` and mirrored in the preload (sandboxed preload cannot import). Groups: app/settings, repo and index, source/files, tests, terminal, patterns, wiki, workspaces, AI (start, prompt, abort, stop, changes, revert, links), events (progress, tests, menu, index updated, term, ai).

## Renderer
- `app.ts`: state, boot, `recompute` (overlay → model → level), `pruneHeat`, command registration.
- `workbench.ts`: activity bar, side views, sections, resize, right-panel visibility, `reset`.
- `dock.ts`: two areas (bottom, right), tab drag/drop, `moveTab`, terminals, explorer/viewer, `reveal`.
- `commands.ts`: registry, key combos (`Mod`), dispatcher, palette, shortcuts editor.
- `layout.ts`: debounced save of `LayoutState` into `settings.layout`.
- `findings.ts`, `rules.ts`: the Findings view and its Rules sub-tab.
- `filters.ts`, `sidebar.ts`, `planview.ts`, `patterns.ts`, `ai.ts`, `wiki.ts`, `search.ts`, `graphview.ts`.

## pi flow (`src/main/pi.ts`, `src/pi/extension.ts`)
`resolvePi` → spawn `pi --mode rpc --no-session -e extension.js --skill skills/codeatlas --tools <mode>` with env (`CODEATLAS_ROOT/MODE/OUT/WORKSPACE`, provider key); `prompt` → events (`message_update`, `tool_execution_*`, `agent_settled`) mapped by `mapRecord`; tools write proposals, links and snapshots under the session folder; `changes()` diffs snapshots; `revert()` restores them.

## Terminal backends (`src/main/terminal.ts`)
`backendOrder()`: pty → python → script (Linux) → pipe (`CODEATLAS_TERM_BACKEND` forces one). `loadPty` accepts `build/` or `prebuilds/<platform>-<arch>`, fixes `spawn-helper` mode. Interactive shells fall back on early failure; commands do not. The python bridge uses `pty.fork` with select-based copying.

## Review order and stepper
`ProposalChange.seq` (optional). `normalize` numbers every change (after the highest given `seq`, in file order); `validate` warns on duplicate/invalid values; `orderedChanges(p)` sorts by valid `seq`, then file order. Renderer state: `state.reviewKey` (`proposalId/changeId`) and `reviewIndex`, recomputed by `clampReview()` on every `recompute`. `stepTo(i)` → `focusChange` + lowest-common-container for edges + `graph.fitTo(visible ends)` + `renderChanges` + `renderReviewBar`. Commands `review.next|prev|first|last|accept|reject|exit` (single keys obey the dispatcher's no-typing rule).

## Hover cards
`graphview.ts` emits `onHover`/`onHoverEnd` (node box or edge midpoint in canvas pixels; also on viewport/drag/grab). `hovercard.ts` delays 350 ms, builds the card from `describeNode` (shared, pure) or the edge's underlying links, positions it inside the canvas, never takes pointer events, and also hides on any mouse move outside `#cy`.

## Custom select and settings tabs
`select.ts` hides each native `<select>`, patches its `value` setter, observes option changes and draws a trigger plus a listbox on `document.body` (fixed, flips, keyboard and type-ahead). `search.ts` uses the same body-level layer. Settings is one dialog with a tab list (`settingsTab` remembered); `openSettings(tab)` deep-links.

## Docs drift check (`docscheck.ts`)
`digestSource` parses a file with the language pack and, per documentable symbol, keeps the normalized signature, a logic fingerprint (tokens without comments, whitespace and docstrings; local identifiers renumbered; callees, members and types kept) and the doc text. `compareSources` matches symbols by qualified name. Bases: AI-edit snapshots (`<session>/snapshots`) or `git show <rev>:<file>`. Surfaces: IPC `docsCheck`, an `ai:event` of type `docs` after an Auto run, the `atlas_doc_check` tool, CLI `docs-check`, MCP `codeatlas_docs_check`. Reordering statements counts as a logic change.

## Folder docs (`shared/dirdoc.ts`)
`dirDoc(dir, read)` tries README names, then package docs by language. `buildIndex` attaches the result to every `dir` node (`doc.source` names the file); `mergeIndexes` does it for repositories from their root README. `folderDocFindings` (attach.ts) emits `docs-folder-missing`. `docsCoverage` (aggregate.ts) counts by level.

## Query sessions (`query.ts`, `ipc.ts`)
`queryAsk` starts a throw-away `PiSession` in mode `query` (tools: read, grep, find, ls, atlas_search/read/grep/rule_search/test_rule/submit_query). `atlas_submit_query` calls `validateQuery` (pattern must parse; rule YAML must parse; the query must run) and writes `query.json`; the handler returns it. `ruleSave` writes `codeatlas/rules/<id>.yml` without overwriting.

## Design analysis (`shared/design.ts`, `main/design.ts`, renderer `design.ts`)
After the rule scan, `attachDesign` loads codeatlas/design.yml (`loadDesignConfig`), runs `analyzeDesign` and appends `designFindings`. The file graph keeps only certain dependencies (typed, imported, or same package folder in package-scoped languages). Folder metrics roll every file dependency up to each ancestor folder not shared by both ends. Cycles: Tarjan SCC over files and over parent folders (parent/child folder links ignored). Patterns: heuristics over names, kinds, signatures and implements / uses_type / instantiates / calls edges. The renderer reads `index.design`; overlays roll values up with `model.ancestorUnder` and paint `node.ov` borders. Workspaces get a whole-workspace report (findings stay per project).

## Edge descriptions (`describeEdge` in shared/aggregate.ts)
Relation verb + target doc as purpose (imperative summaries become "to …", noun phrases are quoted) + caller doc as context + call arguments parsed from the code line + certainty from confidence. The Inspector reads each source file once to add the code line; the CLI and `atlas_read` print an "In words" section.

## AI engines (`acp.ts`, `agent-mcp.ts`, `checkpoint.ts`)
`makeSession` (ipc.ts) builds a `PiSession` (built-in, RPC) or an `AcpSession` from `settings.aiEngine`; both satisfy `AgentSession`. `resolveEngine` finds the command (`claude-agent-acp` with `CLAUDE_CODE_EXECUTABLE`, `gemini --acp`, `opencode acp`; `CODEATLAS_ACP_<ENGINE>` overrides, used by tests). `AcpSession`: initialize (client fs capabilities), session/new with the `codeatlas` MCP server (`agent-mcp.js`, env CODEATLAS_ROOT/MODE/OUT), set_mode (plan / acceptEdits), set_model when listed; prompts are queued; the first carries a preamble pointing to `atlas_guide`. Permissions follow `allowed(mode, kind, title)`; fs reads and writes are confined to the repository and writes are snapshotted; auto turns are wrapped in `beginTurn` / `endTurn`. `agent-mcp.ts` loads `pi/extension.ts` with a typebox shim and serves its tools over MCP stdio.

## Docs wiki without the OpenWiki CLI (`openwiki-tools.ts`, `mcp-client.ts`)
`makeSession` awaits `openwikiTools()`: the `openwiki mcp --host code-atlas` command (via `ow.command`) and its tool list, cached per OpenWiki version in the app's ai folder. The session gets `CODEATLAS_OPENWIKI_MCP` / `CODEATLAS_OPENWIKI_TOOLS`; the extension's `registerOpenWiki` registers those tools (lifecycle only in auto) and forwards calls through one `McpClient` per agent process, filling `root` with the git top-level. pi also gets `--skill skills/openwiki` and the tool names in `--tools`. Wiki view actions: generate / update / ask call `ai.generateWiki` / `ai.askWiki` (prompts in `shared/prompts.ts`); `wikiRun` only runs `visualize`; linking and the active workspace use `saveWorkspaces` / `setActiveWorkspace` (port of OpenWiki's registry rules).

## Chats (`chats.ts`, ipc `ai*`, renderer `ai.ts`)
Main keeps one `LiveChat` per chat id (session, root, recorded history) and records every finished assistant message, tool call, error, proposal and change set with `appendChat`. `aiPrompt(text, chat, display)` records the user's words, and the first prompt of a fresh agent on an older chat is prefixed with `chatContext`. Events carry `chat`; the renderer renders only the shown chat and marks others unseen. Models: `AgentSession.models()` / `setModel()` (pi RPC `get_available_models` / `set_model`, ACP `session/new` models and `session/set_model`), last list cached per engine for Settings suggestions.

## File visibility and the center area
`listTree(root, { showHidden, hideGitIgnored, hideOtherIgnored, ignoreFiles })` returns `ignored` (shown but ignored: not parsed, folders not expanded); `visibilityKey` is part of the sync state. `dock.ts` has a third area `center` (`#centerTabs` with the fixed Graph tab, `#centerBody` over the canvas); `syncCenter` shows the strip when the center holds panels or a tab is dragged.

## Heat and proposals
`state.impact` carries `source`; `pruneHeat(active)` runs in every `recompute` and drops proposal-sourced impact, impact with missing seeds and dead highlight ids; `applyHeat` paints.

## Tests
Unit: `npm test` (node:test; pi tests need `CODEATLAS_PI`). E2E: `npm run test:e2e` writes `tests/e2e/report.md`.
