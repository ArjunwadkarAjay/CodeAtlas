# App flow — Add or update docs

Cockburn style, user-goal level. Short on purpose.

## Use case: Add documentation to an undocumented symbol, file or folder

- **Primary actor:** Developer
- **Scope:** Inspector, AI tab
- **Level:** User goal
- **Stakeholders and interests:** Maintainer wants every symbol, file and folder documented in the house template
- **Preconditions:** An index exists; an AI provider is set
- **Trigger:** Developer selects a node showing "No docstring found" (or "No documentation found") and chooses Add documentation, or runs "Document Selected Symbol"

**Main success scenario**

1. The assistant starts in the configured Add-docs mode (Auto by default).
2. It reads the node and its relations, loads the `codeatlas-docs` skill and the language reference.
3. It writes the docs in the language's native format (a README for folders) and runs the docs check.
4. The app shows the diff, re-indexes, and the finding disappears.

**Extensions**

- 1a. No provider: a toast opens Settings ▸ AI assistant.
- 1b. Add-docs mode is "Propose it first": a proposal is drawn for review.
- 3a. The docs check lists docs-required items: the assistant fixes them.

**Postconditions:** Edits are snapshotted and revertible.

## Use case: Keep docs in step with code changes

- **Trigger:** An Auto run settles, or the developer runs "Check Docs for Uncommitted Changes"
1. The system compares each changed symbol with its base (snapshots or git HEAD).
2. The Docs check card lists docs-required items, items updated with the code, and items with no logical change (formatting, comments, local renames: no docs change).
3. "Update docs" asks the assistant to fix the docs-required items; with docs sync "autofix" this happens automatically.

## Use case: Document everything missing

- **Trigger:** "Document Everything Missing…" and confirmation
1. The assistant works through folders, then files, then symbols in batches, re-indexing between batches.
2. A progress list shows each level; Stop ends the run.
3. It ends when no docs findings remain or no progress is made.

**App logic:** `ai.ts` (`addDocs`, `showDocsCheck`, `documentEverything`), `docscheck.ts`, `dirdoc.ts`.

Requirements: [ears/ai-agent.md](../ears/ai-agent.md) · [ears/rules-findings.md](../ears/rules-findings.md) · [terms](../terms.md)
