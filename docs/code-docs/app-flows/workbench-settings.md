# App flow — Workbench, Settings & Security

Activity bar, panels, layout persistence, command palette, keybindings, settings, token storage, IPC security.

Cockburn style, user-goal level. Short on purpose.

## Use case: Arrange the workspace and drive it from the keyboard

- **Primary actor:** Developer
- **Scope:** Workbench
- **Level:** User goal
- **Stakeholders and interests:** Developer wants a VS Code-like layout
- **Preconditions:** The app is open
- **Trigger:** Developer presses Mod+Shift+P

**Main success scenario**

1. The palette lists commands and settings.
2. The developer runs "Show Findings" or toggles a panel.
3. The developer drags tabs and resizes panels.
4. The developer rebinds a key in Keyboard Shortcuts (Mod+Alt+K).
5. The developer sets the AI provider and token in Settings.

**Extensions**

- 4a. A combination clashes: the editor marks it.
- 5a. No keyring: the token is refused, not stored weakly.

**Postconditions:** Layout, keybindings and settings are saved and restored on restart.

**App logic:** `commands.ts` registers every feature once; the dispatcher resolves keys; `layout.ts` saves layout debounced into settings.

Requirements: [ears/workbench-settings.md](../ears/workbench-settings.md) · [terms](../terms.md)
