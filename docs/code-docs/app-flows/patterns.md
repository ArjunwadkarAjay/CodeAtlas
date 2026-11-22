# App flow — Patterns

Structural search, YAML rules, rewrite preview/apply, rule lab.

Cockburn style, user-goal level. Short on purpose.

## Use case: Search and rewrite code structurally

- **Primary actor:** Developer
- **Scope:** Patterns tab
- **Level:** User goal
- **Stakeholders and interests:** Developer wants a safe codebase-wide edit
- **Preconditions:** A repository is open
- **Trigger:** Developer opens Patterns (Mod+Shift+F)

**Main success scenario**

1. The developer types a pattern such as `($A / $B).toFixed($N)`.
2. The system lists matches and highlights nodes.
3. The developer adds a rewrite and previews the diffs.
4. The developer applies it; the system writes files and re-indexes.

**Extensions**

- 2a. The rule is invalid: an error is shown.
- 4a. The developer cancels: nothing is written.

**Postconditions:** Files are changed only after an explicit apply (undo with git).

**App logic:** `searchProject` (patterns.ts) uses ast-grep napi; rewrites reuse the same templates.

Requirements: [ears/patterns.md](../ears/patterns.md) · [terms](../terms.md)
