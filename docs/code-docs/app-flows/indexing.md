# App flow — Indexing

Turn a folder into the code graph: every non-ignored file, symbols, references, imports, links.

Cockburn style, user-goal level. Short on purpose.

## Use case: Open a repository and see everything that matters

- **Primary actor:** Developer
- **Scope:** Code Atlas
- **Level:** User goal
- **Stakeholders and interests:** Developer wants one map of the code; Teammates want it not to touch the repo
- **Preconditions:** A folder exists
- **Trigger:** Developer chooses Open repository…

**Main success scenario**

1. The developer opens a folder (Mod+O).
2. The system lists every non-ignored file and folder.
3. The system parses source files with ast-grep, resolves references and detects projects, links and rules.
4. The system draws the top level of the graph and shows stats in the status bar.

**Extensions**

- 2a. The folder holds several projects: each is indexed separately and merged.
- 2b. A file is ignored or a dotfile: it is left out.
- 3a. A rule or grammar fails: the problem is listed, indexing continues.

**Postconditions:** The index is cached in the user cache; nothing is written into the repository.

**App logic:** Walk the tree (`tree.ts`) → extract facts per file with YAML packs (`astgrep.ts`) → resolve (`resolve.ts`) → build nodes/edges (`build.ts`) → scan rules (`rules.ts`) → link projects (`links.ts`).

Requirements: [ears/indexing.md](../ears/indexing.md) · [terms](../terms.md)
