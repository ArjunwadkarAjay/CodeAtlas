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

Back to [terms](../terms.md) · flow: [app-flows/indexing.md](../app-flows/indexing.md)
