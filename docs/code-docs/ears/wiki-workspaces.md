# EARS — Wiki & Workspaces

OpenWiki CLI for wikis and workspaces; merged cross-repo graphs; accepted AI links.

EARS patterns: **Ubiquitous** "The system shall …"; **Event-driven** "When …"; **State-driven** "While …"; **Unwanted** "If … then …"; **Optional** "Where …". Code: `src/main/{openwiki,workspaces}.ts`, `src/renderer/js/wiki.ts`.

| ID | EARS type | Requirement | Verified by |
| --- | --- | --- | --- |
| WKI-001 | Event-driven | When the user runs a Wiki action, the system shall run the OpenWiki CLI in a terminal tab with the AI environment. | e2e: OpenWiki |
| WKI-002 | Ubiquitous | The system shall run OpenWiki with Node ≥ 22.22 from a local package, `PATH` or a pinned `npx`. | openwiki.test |
| WKI-003 | Ubiquitous | The system shall read workspaces from OpenWiki's registry and apply OpenWiki's search-scope rules. | openwiki.test: registry, scope |
| WKI-004 | Event-driven | When a workspace is opened, the system shall merge its repositories' graphs and link them across repositories. | e2e: OpenWiki and workspaces |
| WKI-005 | Ubiquitous | The system shall map OpenWiki page sources (`repo://`) to files for the Inspector. | openwiki.test: wiki pages |
| WKI-006 | Event-driven | When a workspace graph loads, the system shall add accepted AI links without replacing rule links. | openwiki.test; e2e |
| WKI-007 | Unwanted | If Node ≥ 22.22 is missing, the system shall say so instead of failing silently. | — |
| WKI-008 | Event-driven | When the user generates or updates the wiki, the system shall run the selected AI engine in Auto mode with OpenWiki's tools (page-job lifecycle) and no OpenWiki model or key. | e2e: AI engines |
| WKI-009 | Event-driven | When the user asks the wiki, the system shall answer on the AI engine with `openwiki_search` / `openwiki_read`, checked against the code. | e2e: AI engines |
| WKI-010 | Ubiquitous | The system shall offer OpenWiki's read-only tools to every AI session and its lifecycle tools only in Auto mode, with `root` filled in. | openwiki-noncli.test |
| WKI-011 | Event-driven | When the user links repositories, the system shall write the workspace to the wiki registry itself (OpenWiki's format and rules: at least two repositories with a wiki, stable slug ids, private file). | openwiki-noncli.test; e2e: OpenWiki and workspaces |
| WKI-012 | Ubiquitous | The system shall run the OpenWiki program only to serve its tools and to browse the wiki as a site. | e2e |
| WKI-013 | Ubiquitous | The Docs view shall have three sections — Code documentation (coverage by level, "Add inline docs to everything", document selection, docs check, most undocumented folders), Docs wiki (generate, update, ask, browse) and Workspaces — each with a one-line explanation. | e2e: OpenWiki and workspaces |
| WKI-014 | State-driven | While a wiki page cites source files changed after the page was written, the Docs wiki section shall say the wiki is out of date, name the pages and offer Update wiki. | e2e: OpenWiki and workspaces |
| WKI-015 | Ubiquitous | The proxied OpenWiki tools shall fill in `root` only for the tools whose schema has it (search, read, list, begin) and never send it to the page-job tools (submit plan, next page, inspect claims, submit page, finish), so a CLI engine can run the whole lifecycle and write the pages. | e2e: AI engines |
| WIK-DOC1 | Ubiquitous | The Inline docs view shall offer "Document all missing (N)" and "Document the selection" as clickable actions whether or not the AI is set up (without it, they open the AI settings), and a Document button per undocumented folder plus "Document all" over the list. | e2e: Docs check and Add documentation |

Back to [terms](../terms.md) · flow: [app-flows/wiki-workspaces.md](../app-flows/wiki-workspaces.md)
