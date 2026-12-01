# EARS — Indexing

Turn a folder into the code graph: every non-ignored file, symbols, references, imports, links.

EARS patterns: **Ubiquitous** "The system shall …"; **Event-driven** "When …"; **State-driven** "While …"; **Unwanted** "If … then …"; **Optional** "Where …". Code: `src/main/indexer/*`, `src/main/store.ts`, `rules/lang/*`.

| ID | EARS type | Requirement | Verified by |
| --- | --- | --- | --- |
| IDX-001 | Ubiquitous | The system shall index every file and folder that `.gitignore` does not match, including empty folders and non-source files, and skip only `.git`. | rules.test: listTree …; e2e: Indexing |
| IDX-002 | Ubiquitous | The system shall hide files matched by `.gitignore`, `.git/info/exclude` or the global excludes even when they are tracked by git. | rules.test: tracked files matched by .gitignore |
| IDX-003 | State-driven | While "Show hidden files" is off, the system shall leave dotfiles and dot-folders out of the index, graph and explorer. | rules.test: dotfiles …; e2e: Indexing |
| IDX-004 | Event-driven | When the opened path is reached through a symlink or differs in case, the system shall still apply ignore rules (real paths). | rules.test: symlinked roots |
| IDX-005 | Event-driven | When a file is unchanged since the last run, the system shall reuse its cached facts instead of re-parsing it. | astgrep.test: cache reuse |
| IDX-006 | Ubiquitous | The system shall resolve each reference with a confidence tier (local, scoped, import, unique, ambiguous) and shall not link ambiguous matches as certain. | astgrep.test: resolver tiers |
| IDX-007 | Event-driven | When a folder contains several projects, the system shall index each separately and merge them, linking HTTP calls, topics and packages on unique matches only. | links.test; e2e: Graph |
| IDX-008 | Event-driven | When git HEAD, the working tree status, the generator version, the workspace mode, the docs mode and the hidden-files setting are unchanged, `sync` shall do nothing. | openwiki.test: index store |
| IDX-009 | Unwanted | If a file has no grammar or exceeds 2 MB, the system shall list it as a node without parsing it. | build.test |
| IDX-010 | Ubiquitous | The system shall write nothing into the indexed repository; the index and cache live in the user cache directory. | openwiki.test: index store writes nothing |
| IDX-011 | Ubiquitous | By default the system shall show every file and folder except `.git`; git-ignored files are listed but not parsed and git-ignored folders are not expanded in the graph. | rules.test; e2e: Indexing |
| IDX-012 | Optional | Where the user turns on "Hide files ignored by git", "Hide files in other ignore files" (named in Settings, default `.ignore`, `.dockerignore`) or "Hide dotfiles", the system shall leave those out and re-index on request. | rules.test; e2e: Indexing |
| IDX-013 | Ubiquitous | The indexer shall record the time of each phase (tree, parse, resolve, build, scan, design, links, save) and the total in `meta.timings`, log them slowest first, and show the total in the status bar with the phases in its tooltip. | indexperf.test |
| IDX-014 | Event-driven | When at least 400 files need parsing, the system shall parse them on worker threads (cores − 1, at most 8), giving the same index as one thread; if a worker cannot start it shall parse on one thread and say so. | indexperf.test |
| IDX-015 | Ubiquitous | Non-relative imports (aliases, Python dotted modules, Java / Go paths) shall resolve through a path-suffix index, and member-name candidates shall be computed once per name, so resolving stays near-linear in the number of files. | indexperf.test |
| IDX-016 | Event-driven | When the rules are the same as at the last scan, the system shall run the rules only on files whose size or mtime changed and keep the cached results of the others; the scan shall run in parallel with parsing. | rules.test; standards.test |
| IDX-017 | Ubiquitous | Paths matching the index-ignore setting (default: vendored, generated and minified code, lockfiles) and design.yml `ignore` shall be listed but not parsed or scanned, folders not expanded, and their changes shall not trigger a sync; files over 1 MB shall not be parsed. | indexperf.test |
| IDX-018 | Optional | Where documentation rules are Auto (the default), the system shall cover every symbol, or the public API only in a repository of more than 5,000 files, and say so. | — |
| IDX-019 | Event-driven | When a repository is opened for the first time, the system shall show its folders and files as soon as they are listed and replace them with the full index when it is ready. | — |
| IDX-020 | Ubiquitous | The stored index shall be gzip-compressed (plain JSON from older versions and exported files still load), and a first index shall reuse a parse cache that is present, matching files by content hash. | openwiki.test (store) |
| IDX-021 | Optional | Where a team shares a parse cache (`codeatlas cache export` in CI, `cache import` locally), the next index shall parse only the files that differ from it. | — |
| IDX-022 | Ubiquitous | The stored index shall be two gzip parts — the graph (nodes, edges, meta) and its findings and design report — and the window shall load them lazily: it decompresses the graph and draws it, then attaches the findings and design report when they arrive; while a reload of the same repository is under way the previous findings stay shown. | e2e: Lazy loading |
| IDX-023 | Event-driven | When a repository is opened, the system shall sync its stored index (nothing is re-indexed when nothing changed); Re-index shall rebuild it reusing the parse cache. | e2e: Lazy loading |
| IDX-024 | Event-driven | When a repository is indexed for the first time, the system shall show its folders and files as soon as they are listed, then its graph once symbols and links are resolved (before the rules and design analysis finish), then the full index. | — |
| IDX-025 | Event-driven | When the file watcher names the changed files and all of them are files listed before, the system shall reuse the last listing and check only those files instead of walking the tree. | — |
| IDX-026 | Ubiquitous | The stored graph shall be per folder: an outline (folders, packages, files and their rolled-up file relations) and one symbol chunk per top-level folder (large folders split by sub-folder); the window shall draw the outline, load the chunk of the folder being looked at first, then the others, then findings and the design report. | chunks unit test; e2e: Lazy loading |
| IDX-027 | Event-driven | When the user opens a folder or file whose symbols are not loaded yet, the system shall load its chunk at once and show it. | e2e: Lazy loading |
| IDX-028 | Event-driven | When only rules, rules.yml or design.yml changed and the files are the same, the system shall reuse the stored graph and re-run only the rules, the links and the design analysis, giving the same findings as a full index. | indexperf.test |
| IDX-029 | Event-driven | When the watcher names changed paths, the system shall patch the last listing with them (edited, new and deleted files and folders; a new folder is walked) and keep the parse and scan caches in memory between syncs, writing them in the background. | indexperf.test |

Back to [terms](../terms.md) · flow: [app-flows/indexing.md](../app-flows/indexing.md)
