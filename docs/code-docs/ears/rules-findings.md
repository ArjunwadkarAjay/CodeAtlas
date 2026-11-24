# EARS — Rules & Findings

ast-grep YAML rules: findings (incl. missing docs), custom relations, link sites.

EARS patterns: **Ubiquitous** "The system shall …"; **Event-driven** "When …"; **State-driven** "While …"; **Unwanted** "If … then …"; **Optional** "Where …". Code: `src/main/rules.ts`, `src/main/indexer/attach.ts`, `rules/{docs,links}/*`.

| ID | EARS type | Requirement | Verified by |
| --- | --- | --- | --- |
| RUL-001 | Ubiquitous | The system shall load rules from bundled `rules/links` and `rules/docs`, `<repo>/codeatlas/rules`, the extra rules directory and `sgconfig.yml`; earlier sources win on duplicate ids. | rules.test |
| RUL-002 | Ubiquitous | The system shall expand `languages:` rules per grammar and drop branches whose node kinds the grammar lacks. | astgrep.test: sanitizeRule |
| RUL-003 | Unwanted | If a rule cannot be parsed, the system shall report it and continue with the other rules. | rules.test: a broken rule |
| RUL-004 | Ubiquitous | The system shall attach each finding to the innermost enclosing node of its file, preferring the named symbol for docs findings. | rules.test: indexing attaches findings |
| RUL-005 | State-driven | While docs mode is "public", the system shall flag only public API (Go exported, Python non-underscore, Rust pub, no private/protected). | rules.test: docs rules |
| RUL-006 | State-driven | While docs mode is "off", the system shall produce no docs findings. | rules.test; e2e: Findings |
| RUL-007 | Ubiquitous | The system shall never report missing docs in test code. | rules.test |
| RUL-008 | Ubiquitous | For languages without docs rules, the system shall derive missing-docs findings from the docstring extractor. | rules.test: fallback |
| RUL-009 | Event-driven | When a rule has a `fix`, the system shall show it as a diff preview on the finding. | e2e: Findings |
| RUL-010 | Event-driven | When a relation rule matches, the system shall add an edge with resolution `rule:<id>`. | astgrep.test |
| RUL-011 | Ubiquitous | The system shall resolve a folder's documentation from its README, else the language's package doc (Go `doc.go`, Java `package-info.java`, Python `__init__.py`, Rust `mod.rs`/`lib.rs`, TS/JS `index.*`, Scala `package.scala`), and attach it to the `dir`, `package` and `repository` node with its source. | dirdoc.test |
| RUL-012 | State-driven | While docs mode is "on", the system shall report `docs-folder-missing` for every folder with source files and no folder docs; in "public" mode only top-level source folders; in "off" mode none; never dotfolders, test, generated or vendored folders. | dirdoc.test; e2e: Folder docs |
| RUL-013 | Event-driven | When code changes, the system shall compare each changed symbol's signature, logic fingerprint and doc against its base (AI-edit snapshots or git HEAD) and report docs-required, docs-updated, no-logic-change or removed. | docscheck.test; e2e: Docs check |
| RUL-014 | Ubiquitous | The system shall show docs coverage by level (repositories, folders, files, symbols) in the status bar. | e2e: Folder docs |
| RUL-015 | Event-driven | When the user chooses "Fix with AI" on a finding, "Fix with AI" / "Fix all with AI" on a node, "Fix shown findings with AI…" in Findings or the palette commands, the system shall send those findings (rule, message, why, location, suggested fix; docs excluded) to the AI engine, which edits (reviewable, revertible) or proposes first per Settings, runs affected tests and re-checks the findings. | e2e: AI engines |

Back to [terms](../terms.md) · flow: [app-flows/rules-findings.md](../app-flows/rules-findings.md)
