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

Back to [terms](../terms.md) · flow: [app-flows/patterns.md](../app-flows/patterns.md)
