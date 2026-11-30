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

## Change the appearance and the language

**Actor:** developer. **Trigger:** Settings ▸ Appearance, or the palette (Appearance: Theme / Accent Colour / Density / Import Colour Scheme, Change Display Language…).

1. The developer picks Light, Dark or System; the window follows at once (System tracks the OS setting).
2. The developer picks an accent swatch or a custom colour; the preview shows a primary button, a selection, a link and a focus ring.
3. The developer picks Compact to fit more rows.
4. The developer imports a `codeatlas-theme.json`; the graph's kind and relation colours and the proposal colours change; Export writes the colours in use as a starting file.
5. The developer picks a language; menus, views and settings change without a restart (Arabic: right to left).

**Extensions**

- 4a. The file is invalid (not JSON, a non-hex colour, an unknown key, over 64 KB): it is refused with the reason; nothing changes.
- 5a. A text has no translation yet: it shows in English.

**Postconditions:** `settings.appearance` holds theme, accent, density, scheme and language; schemes live in `<userData>/themes`.

**App logic:** `appearance.ts` sets `data-theme`, `data-accent` (or inline variables for a custom colour), `data-density` and the scheme's variables, calls `palette.setScheme`, then restyles the graph and the editor; `i18n.ts` loads the catalog and translates the DOM (exact strings and `{n}` templates), skipping code, paths and chat messages; `shared/theme.ts` validates schemes and computes contrast; `main/themes.ts` stores them.
