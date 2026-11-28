# EARS — Terminal & Files

Integrated terminals (backend chain) and the file explorer/viewer.

EARS patterns: **Ubiquitous** "The system shall …"; **Event-driven** "When …"; **State-driven** "While …"; **Unwanted** "If … then …"; **Optional** "Where …". Code: `src/main/terminal.ts`, `src/renderer/js/dock.ts`.

| ID | EARS type | Requirement | Verified by |
| --- | --- | --- | --- |
| TRM-001 | Event-driven | When the user opens a terminal, the system shall start a shell in the repository. | terminal.test; e2e: Terminal |
| TRM-002 | Ubiquitous | The system shall try backends in order: node-pty, python pty, script (Linux), pipes. | terminal.test: order |
| TRM-003 | Unwanted | If an interactive shell's backend fails at once, the system shall switch to the next backend and show why. | terminal.test |
| TRM-004 | Ubiquitous | The system shall keep a one-off command's exit code and not retry it. | terminal.test |
| TRM-005 | Event-driven | When the user opens a file, the system shall show it in the Monaco code viewer (language from the file name, find, folding) with the requested lines highlighted and scrolled into view. | e2e: Inspector |
| TRM-006 | State-driven | While the user hides git-ignored files, files in other ignore files or dotfiles (Settings ▸ Indexing), the explorer and the graph shall not list them; otherwise every file is listed and git-ignored ones are dimmed. | rules.test; e2e: Indexing |
| TRM-007 | Ubiquitous | The system shall restrict file access to the opened repositories. | — |
| TRM-008 | Event-driven | When the user edits a file in the editor, the system shall mark it unsaved (header, tab, explorer) and write nothing until Save (Mod+S, Save, Save All). | e2e: Editor |
| TRM-009 | Unwanted | If the file changed on disk since it was opened, the system shall not overwrite it on Save but offer Compare, Reload from disk or Overwrite. | e2e: Editor |
| TRM-010 | Event-driven | When a file is saved, the system shall re-index incrementally and refresh source control. | e2e: Editor |
| TRM-011 | Unwanted | If the window closes with unsaved files, the system shall ask before discarding them. | manual |
| TRM-012 | Ubiquitous | The editor shall save only text files up to 4 MB inside the opened root, never inside `.git`. | — |
| TRM-013 | Ubiquitous | A diff shall be side by side even in a narrow panel (long lines wrap, no sticky header), with a Side by side / Inline switch that is remembered. | e2e: Editor |
| TRM-014 | Ubiquitous | Files shall be the first side view (activity bar, Mod+Shift+E): the explorer of the open repository; clicking a file opens it in the Editor panel, wherever that panel is (bottom, right or center). | e2e: Activity bar |
| TRM-015 | Event-driven | When the user clicks the project button in the top bar (name and branch, like an editor's title), the system shall show the project's path, files, symbols, indexed commit and main languages, with Open repository, Re-index, Load index and the recent repositories and workspaces; Escape or a click outside closes it. | e2e: Activity bar |

Back to [terms](../terms.md) · flow: [app-flows/terminal-files.md](../app-flows/terminal-files.md)
