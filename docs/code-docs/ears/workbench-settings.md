# EARS — Workbench, Settings & Security

Activity bar, panels, layout persistence, command palette, keybindings, settings, token storage, IPC security.

EARS patterns: **Ubiquitous** "The system shall …"; **Event-driven** "When …"; **State-driven** "While …"; **Unwanted** "If … then …"; **Optional** "Where …". Code: `src/renderer/js/{workbench,commands,layout}.ts`, `src/main/{settings,secrets,ipc,main}.ts`, `src/preload/preload.ts`.

| ID | EARS type | Requirement | Verified by |
| --- | --- | --- | --- |
| WBS-001 | Ubiquitous | The system shall offer an activity bar, a side bar with views, a right panel, a bottom panel and a status bar. | e2e: Activity bar |
| WBS-002 | Event-driven | When an activity item is clicked, the system shall open its view, or hide the side bar if it is already showing. | e2e: Activity bar |
| WBS-003 | Event-driven | When a panel tab is dragged, the system shall reorder it or move it to the other area. | e2e: Movable panels |
| WBS-004 | Ubiquitous | The system shall persist the layout (side view, sizes, visibility, tab placement, activity order, collapsed sections). | e2e: Layout restored |
| WBS-005 | Event-driven | When Mod+Shift+P is pressed, the system shall open the command palette over all commands and common settings. | e2e: Activity bar |
| WBS-006 | Ubiquitous | The system shall let the user rebind any command, mark conflicts and reset bindings. | e2e: Activity bar |
| WBS-007 | Ubiquitous | The system shall encrypt the AI token with the OS keychain and refuse to store it when only obfuscation is available. | openwiki.test: secrets; e2e: Settings |
| WBS-008 | Ubiquitous | The system shall never send the token to the renderer, write it to a repository, or put it on a command line. | openwiki.test; pi.test |
| WBS-009 | Ubiquitous | The system shall expose Node only through the allow-listed `window.atlas` bridge with a strict CSP. | e2e: no console errors |

Back to [terms](../terms.md) · flow: [app-flows/workbench-settings.md](../app-flows/workbench-settings.md)
