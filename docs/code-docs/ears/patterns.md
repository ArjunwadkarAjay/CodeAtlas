# EARS — Patterns

Structural search, YAML rules, rewrite preview/apply, rule lab.

EARS patterns: **Ubiquitous** "The system shall …"; **Event-driven** "When …"; **State-driven** "While …"; **Unwanted** "If … then …"; **Optional** "Where …". Code: `src/main/patterns.ts`, `src/renderer/js/patterns.ts`, `src/cli/ast.ts`.

| ID | EARS type | Requirement | Verified by |
| --- | --- | --- | --- |
| PAT-001 | Event-driven | When the user runs a pattern or YAML rule, the system shall list matches (file, line, variables) and highlight enclosing nodes. | e2e: Patterns |
| PAT-002 | Unwanted | If a rule is invalid, the system shall show the error and keep working. | e2e: Patterns |
| PAT-003 | Event-driven | When a rewrite is previewed, the system shall show unified diffs and write nothing. | rules.test: pattern search; e2e: Patterns |
| PAT-004 | Event-driven | When the user applies a rewrite after confirming, the system shall write the files and re-index. | e2e: Patterns |
| PAT-005 | Event-driven | When the user tests a pattern on a snippet, the system shall list matches, or print the syntax tree; with no language chosen it shall guess one. | e2e: Patterns |
| PAT-006 | Ubiquitous | The system shall offer the same search, rewrite, scan and rule tools through the CLI and MCP. | CLI smoke; mcp |
| PAT-007 | Event-driven | When the user describes a search in English and a provider is set, the system shall write and test a pattern or rule, fill the editor, show a plain-English explanation and the match count, and run it. | e2e: Describe a search |
| PAT-008 | State-driven | While no AI provider is configured, the system shall disable the description box and link to Settings ▸ AI assistant; manual editing is unchanged. | e2e: Describe a search |
| PAT-009 | Event-driven | When the user chooses "Save as project rule…" and confirms, the system shall write `codeatlas/rules/<id>.yml` (never overwriting); without confirmation it shall write nothing. | query.test; e2e: Describe a search |
| PAT-010 | Event-driven | When the user selects Refine or Explain, the system shall change the current query from a follow-up description, or describe it in plain English. | e2e: Describe a search |
| PAT-UX1 | Ubiquitous | The Code search tab shall say what it is for (find code by its structure, change every match at once), then step 1 "Say what to find" (in words — the assistant writes the query — or as a pattern / YAML rule, with what each mode is and examples to start from), step 2 "Replace every match" (optional, previewed as diffs), and "Try a pattern on a snippet" (does it match, the syntax tree and what it is for). | e2e: Patterns |

Back to [terms](../terms.md) · flow: [app-flows/patterns.md](../app-flows/patterns.md)
