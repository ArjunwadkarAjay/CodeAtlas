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
| WIKI-BEH1 | Ubiquitous | The default wiki brief (Settings ▸ Documentation ▸ Wiki brief = Code Atlas behaviour docs) shall be written as `openwiki/INSTRUCTIONS.md` — OpenWiki's user-owned brief — without asking — when a repository opens (with "Keep AI context files up to date" on) and by Generate wiki — when the repository has none; an existing brief shall never be overwritten (Reset to default asks first). | unit: behaviour; e2e: Behaviour docs |
| WIKI-BEH2 | Ubiquitous | The brief shall ask the wiki to keep behaviour docs in `openwiki/behaviour/`: business logic per domain, `terms.md` (Domains table and Terms (cross-repo) table), C4 level 1 and level 2 diagrams (Mermaid flowchart + note), EARS requirements per domain and Cockburn app flows per domain (actor, screen, trigger, main success scenario, extensions, postconditions, app logic). | unit: behaviour |
| WIKI-BEH3 | Ubiquitous | The Docs ▸ Wiki tab shall show the behaviour-docs checklist (business logic, terms, C4 L1, C4 L2, EARS, app flows, every domain covered) with what is missing or incomplete, and offer "Write behaviour docs with AI" and "Fill gaps"; `codeatlas behaviour-check` shall give the same checklist (exit 1 when not complete). | unit: behaviour; e2e: Behaviour docs |
| WIKI-BEH4 | Event-driven | When an Agent run changes files that wiki pages or behaviour docs cite (and Settings ▸ Documentation ▸ wiki and behaviour docs is not Off), the chat shall list those docs with "Update them" (or update them in the same chat when set to Update them); "Check docs for my changes" shall list them too. | e2e: AI engines |
| WIKI-BEH5 | State-driven | While the repository has behaviour docs, every Agent and Propose prompt shall ask the assistant to read the domain's behaviour docs before changing behaviour and to update them in the same change. | e2e: AI engines |
| WIKI-BEH6 | Event-driven | When the developer runs "Update AI context files", the system shall write the Code Atlas section (behaviour docs, keeping docs in sync, docs checks, tools) between `<!-- CODEATLAS:START/END -->` markers into AGENTS.md (created when missing) and into CLAUDE.md, GEMINI.md and .github/copilot-instructions.md when they exist, keeping the rest of each file; writing again changes nothing. | unit: behaviour; e2e: Behaviour docs |


Back to [terms](../terms.md) · flow: [app-flows/wiki-workspaces.md](../app-flows/wiki-workspaces.md)
