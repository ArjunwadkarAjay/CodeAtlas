# Source Control — app flows

VS Code-like git through the system git binary.

Cockburn style, user-goal level. Short on purpose.

## Use case: Review, commit and push a change

- **Primary actor:** Developer
- **Scope:** Source Control view, editor
- **Level:** User goal
- **Preconditions:** The opened folder is in a git repository
- **Trigger:** Developer opens Source Control (activity bar, Mod+Alt+6)

**Main success scenario**

1. The system lists conflicts, staged changes and changes with status letters, and the branch with ↑ahead ↓behind.
2. The developer clicks a change; the system shows a side-by-side diff with HEAD.
3. The developer stages files (+) and writes a message.
4. The developer commits (Mod+Enter); the system commits the staged changes and clears the message.
5. The developer pushes; the system pushes (setting the upstream the first time).

**Extensions**

- 3a. Nothing staged: Commit asks, then stages everything.
- 3b. Discard (↶): the system asks, then restores the file (or deletes a new file).
- 4a. The editor has unsaved files: the system warns that they are not part of the commit.
- 5a. Git needs credentials: the push fails with git's message and a hint (credential helper, SSH key, or run it once in the terminal).
- 5b. Pull is fast-forward only: a diverged branch fails with git's message.

**Postconditions:** The repository has the commit; the view shows a clean tree.

**App logic:** `scm.ts` renders the view and calls `gitOp(root, project, op, args)`; `ipc.ts` checks the project folder and dispatches to `git.ts`, which spawns `git` with an argument array, `GIT_TERMINAL_PROMPT=0`, and paths after `--`.

## Use case: Edit a file and save it

- **Primary actor:** Developer
- **Scope:** Files panel (editor)
- **Level:** User goal
- **Trigger:** Developer opens a file (explorer, Inspector, a finding)

**Main success scenario**

1. The system opens the file editable, with change marks against HEAD.
2. The developer edits; the system marks the file unsaved.
3. The developer saves (Mod+S); the system checks the file on disk is unchanged, writes it, re-indexes and refreshes Source Control.

**Extensions**

- 3a. The file changed on disk: the system offers Compare, Reload from disk or Overwrite.
- 3b. The window closes with unsaved files: the system asks Keep editing / Discard changes.

**App logic:** `editor.ts` keeps one Monaco model per file with its saved version and disk hash; `dock.ts` `saveFile` calls `fileWrite(root, rel, text, expectedHash)`, which writes only inside the opened root.

Requirements: [ears/source-control.md](../ears/source-control.md) · [terms](../terms.md)
