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

## Patterns (`src/main/patterns.ts`)
`searchProject` (pattern or YAML rule, optional rewrite template, paths, limit) → matches + unified diffs; `apply` writes. `testRule`, `syntaxTree`, `normalizeLang`.

## Store and sync (`src/main/store.ts`)
Sync key = git HEAD + porcelain status (+ mtimes) or file mtimes, generator version, workspace mode, docs mode, showHidden. Files: `index.json`, `state.json` in `repoCacheDir`.

## IPC (`src/shared/ipc.ts`, `src/main/ipc.ts`, `src/preload/preload.ts`)
Channels are listed once in `CHANNELS`/`EVENTS` and mirrored in the preload (sandboxed preload cannot import). Groups: app/settings, repo and index, source/files, tests, terminal, patterns, wiki, workspaces, AI (start, prompt, abort, stop, changes, revert, links), events (progress, tests, menu, index updated, term, ai).

## Renderer
- `app.ts`: state, boot, `recompute` (overlay → model → level), `pruneHeat`, command registration.
- `workbench.ts`: activity bar, side views, sections, resize, right-panel visibility, `reset`.
- `dock.ts`: two areas (bottom, right), tab drag/drop, `moveTab`, terminals, explorer/viewer, `reveal`.
- `commands.ts`: registry, key combos (`Mod`), dispatcher, palette, shortcuts editor.
- `layout.ts`: debounced save of `LayoutState` into `settings.layout`.
- `filters.ts`, `sidebar.ts`, `planview.ts`, `patterns.ts`, `ai.ts`, `wiki.ts`, `search.ts`, `graphview.ts`.

## pi flow (`src/main/pi.ts`, `src/pi/extension.ts`)
`resolvePi` → spawn `pi --mode rpc --no-session -e extension.js --skill skills/codeatlas --tools <mode>` with env (`CODEATLAS_ROOT/MODE/OUT/WORKSPACE`, provider key); `prompt` → events (`message_update`, `tool_execution_*`, `agent_settled`) mapped by `mapRecord`; tools write proposals, links and snapshots under the session folder; `changes()` diffs snapshots; `revert()` restores them.

## Terminal backends (`src/main/terminal.ts`)
`backendOrder()`: pty → python → script (Linux) → pipe (`CODEATLAS_TERM_BACKEND` forces one). `loadPty` accepts `build/` or `prebuilds/<platform>-<arch>`, fixes `spawn-helper` mode. Interactive shells fall back on early failure; commands do not. The python bridge uses `pty.fork` with select-based copying.

## Review order and stepper
`ProposalChange.seq` (optional). `normalize` numbers every change (after the highest given `seq`, in file order); `validate` warns on duplicate/invalid values; `orderedChanges(p)` sorts by valid `seq`, then file order. Renderer state: `state.reviewKey` (`proposalId/changeId`) and `reviewIndex`, recomputed by `clampReview()` on every `recompute`. `stepTo(i)` → `focusChange` + lowest-common-container for edges + `graph.fitTo(visible ends)` + `renderChanges` + `renderReviewBar`. Commands `review.next|prev|first|last|accept|reject|exit` (single keys obey the dispatcher's no-typing rule).

## Hover cards
`graphview.ts` emits `onHover`/`onHoverEnd` (node box or edge midpoint in canvas pixels; also on viewport/drag/grab). `hovercard.ts` delays 350 ms, builds the card from `describeNode` (shared, pure) or the edge's underlying links, positions it inside the canvas, never takes pointer events, and also hides on any mouse move outside `#cy`.

## Heat and proposals
`state.impact` carries `source`; `pruneHeat(active)` runs in every `recompute` and drops proposal-sourced impact, impact with missing seeds and dead highlight ids; `applyHeat` paints.

## Tests
Unit: `npm test` (node:test; pi tests need `CODEATLAS_PI`). E2E: `npm run test:e2e` writes `tests/e2e/report.md`.
