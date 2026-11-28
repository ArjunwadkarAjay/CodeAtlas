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
| RUL-016 | Event-driven | When a bundled rule, a project rule (`codeatlas/rules/`), `codeatlas/rules.yml`, `codeatlas/design.yml`, an extra rules folder or the app's indexing code changes, the system shall re-index on the next sync even if no source file changed, and say why (rules changed / app updated). | ruleset.test |
| RUL-017 | Ubiquitous | Every bundled finding rule shall carry `examples.bad` and `examples.good`; `npm run rules:check` shall fail when a rule does not flag its bad example or flags its good one. | ruleset.test |
| RUL-018 | Ubiquitous | The Findings view shall show the total, the count per category, and "Rules ran: N (M with matches)", and explain an empty result. | e2e: Findings list |
| RUL-019 | Event-driven | When the user groups findings (category, rule, file) and checks findings or groups, the system shall show a selection bar with Fix together, Fix one by one, Add docs (for docs findings) and Clear. | e2e: Findings list |
| RUL-020 | Event-driven | When the user chooses "Fix one by one", the system shall work through the selection in one chat, one turn per finding, re-index after each and mark it fixed / not fixed / skipped, with Skip and Stop, also while another chat is shown. | e2e: AI engines |
| RUL-021 | Event-driven | When the user expands a finding, the system shall show the rule behind it: origin (Default, Project, Extra folder, Built-in check), file, message, note, YAML, examples and matches, with Customize, Edit, Refine with AI, Turn off/on and a severity choice. | e2e: Findings list |
| RUL-022 | Ubiquitous | A project rule with the id of a default rule shall replace it; `codeatlas/rules.yml` `disabled` shall drop a rule's findings (YAML rules and built-in checks) and `severity` shall override its severity, per project (each sub-project uses its own `codeatlas/`). | ruleset.test; e2e: Findings list |
| RUL-023 | Unwanted | If an edited or AI-refined rule does not parse or does not run on the project, the system shall refuse to save it and show why; nothing is written without the user's confirmation. | ruleset.test |
| RUL-024 | Ubiquitous | The CLI (`codeatlas rules [id]`) and the agent tool `atlas_rules` shall list the same rule set with origins, overrides and disabled state. | manual |
| RUL-025 | Ubiquitous | The Findings view shall show counts by severity and category pills (both filter the list and the graph), a search box, and by default one group per kind of problem with a plain-language title, its count, Fix with AI and About this rule; rows show only what is specific (symbol, file:line). | e2e: Findings list |
| RUL-026 | Ubiquitous | The Rules tab shall group rules by category, give each an on / off switch, its severity, its source in words (Bundled, Analysis, Project, Extra) and its match count, and open a detail with why it matters, the rule, Customize / Edit / Refine with AI / Turn off / severity and its YAML. | e2e: Findings list |
| RUL-027 | Event-driven | When the user runs Check Uncommitted Changes Against Standards, the system shall show the rule findings the uncommitted changes add (vs git HEAD) with a Fix that starts a task chat. | standards.test |
| RUL-028 | Event-driven | When SARIF 2.1.0 reports of other analyzers are found (Settings, or *.sarif in the repository root, codeatlas/reports, reports, build/reports), the system shall show their results as findings of category "Other analyzers" on the innermost symbol, with rule ids `<tool>:<rule>` that rules.yml can disable or re-grade; it shall not run the analyzers. | health.test |

Back to [terms](../terms.md) · flow: [app-flows/rules-findings.md](../app-flows/rules-findings.md)
