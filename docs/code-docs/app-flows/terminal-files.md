# App flow — Terminal & Files

Integrated terminals (backend chain) and the file explorer/viewer.

Cockburn style, user-goal level. Short on purpose.

## Use case: Work in a terminal and read files without leaving the app

- **Primary actor:** Developer
- **Scope:** Terminal and Files panels
- **Level:** User goal
- **Stakeholders and interests:** Developer wants IDE-like tools next to the graph
- **Preconditions:** A repository is open
- **Trigger:** Developer presses Mod+`

**Main success scenario**

1. The system opens a shell in the repository.
2. The developer runs commands.
3. The developer opens Files (Mod+Shift+E), browses, and opens a file.
4. The developer moves tabs between the bottom and right panels.

**Extensions**

- 1a. node-pty is unavailable: the next backend is used and named in the tab.
- 3a. Ignored and hidden entries are not listed.

**Postconditions:** Terminals are killed on close; placement is saved.

**App logic:** `createSession` (terminal.ts) chooses the backend chain; `dock.ts` manages tab areas.

Requirements: [ears/terminal-files.md](../ears/terminal-files.md) · [terms](../terms.md)
