# ADR 0011 — VS Code-style workbench and a single command registry
**Status:** accepted
**Context:** The toolbar was crowded; features needed discoverability and keyboard access.
**Decision:** Activity bar + side views + two movable panel areas + status bar; every feature is a command in `commands.ts` with an optional key; the renderer dispatches keys (menu accelerators are display only); layout and keybindings persist in settings.
**Consequences:** Palette and shortcuts editor come for free; menu items map to command ids; panels can be rearranged and restored.
