# App flow — Rules & Findings

ast-grep YAML rules: findings (incl. missing docs), custom relations, link sites.

Cockburn style, user-goal level. Short on purpose.

## Use case: Find and fix missing docs and rule violations

- **Primary actor:** Developer
- **Scope:** Findings view
- **Level:** User goal
- **Stakeholders and interests:** Maintainer wants consistent docs and project rules
- **Preconditions:** An index exists
- **Trigger:** Developer opens Findings

**Main success scenario**

1. The system lists severity, category (Docs, rules) and rule chips.
2. The developer filters; boxes show ⚑ / ✎ counts.
3. The developer selects a node and reads its findings with fix previews.
4. The developer asks the AI to document missing items.

**Extensions**

- 1a. Docs mode is off: no docs findings.
- 3a. A finding is in a file not in the graph: it is dropped.

**Postconditions:** Findings are part of the index and update on re-index.

**App logic:** Rules run through `ast-grep scan`; matches become findings, relations or link sites (`rules.ts`, `attach.ts`).

Requirements: [ears/rules-findings.md](../ears/rules-findings.md) · [terms](../terms.md)
