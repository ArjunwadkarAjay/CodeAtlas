# ADR 0003 — Rules are ast-grep YAML with Code Atlas metadata
**Status:** accepted
**Context:** Findings, custom graph relations, cross-project links and missing-docs checks all need per-language matching users can extend.
**Decision:** Use standard ast-grep rule YAML; `metadata.codeatlas.kind` (finding | relation | link) selects the effect; `languages:` expands one rule to several grammars with invalid kinds dropped; bundled rules live in `rules/`, project rules in `codeatlas/rules/`.
**Consequences:** Rules are portable to plain ast-grep; one broken rule is reported without stopping the scan; behaviour differs slightly per grammar.
