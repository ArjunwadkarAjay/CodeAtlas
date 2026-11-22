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

Back to [terms](../terms.md) · flow: [app-flows/wiki-workspaces.md](../app-flows/wiki-workspaces.md)
