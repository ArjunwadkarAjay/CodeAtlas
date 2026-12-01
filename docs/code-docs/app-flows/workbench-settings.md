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

## Use case: Follow a change through the Flow view (AI SDLC)

- **Primary actor:** developer · **Scope:** Code Atlas · **Level:** user goal
- **Screen / entry point:** View bar ▸ Flow (Ctrl/Cmd+Shift+5); opens by itself when an AI chat starts.
- **Preconditions:** a repository is open.
- **Trigger:** the developer describes a change in Flow ▸ Ask, or starts a chat.

**Main success scenario**
1. Understand shows the behaviour docs checklist and the wiki state; the developer writes or updates them if needed.
2. Ask: the developer describes the change; the assistant asks up to three questions with defaults; the developer answers.
3. Plan: the proposal appears as a tree (plan first), or the edits become a proposal (change first); Review steps through it in the Inspector.
4. Implement: Apply (no AI) or Implement with AI; the changed files are listed.
5. Test: Run tests with AI runs what the changes affect.
6. Verify: standards and docs checks of the changes.
7. Document: docs that cite the changed files are updated; AI context files are current.
8. Commit: Source control shows the changes to commit.

**Extensions**
- 2a. No questions: the assistant says so and plans or edits right away.
- 3a. The developer switches between plan first and change first in the Plan card.
- *a. No chat or proposal: the stages run on the uncommitted changes.

**Postconditions:** the change is planned, made, tested, verified, documented and ready to commit, with each stage's evidence visible.

**App logic:** `renderer/js/flow.ts` (stages from `behaviourStatus`, `wikiStatus`, `aiContextStatus`, git status, `docsForChanges`, AI events), `renderer/js/ai.ts` (`startFromFlow`, `answerFromFlow`, `chatState`, `showChangesAsProposal`, `updateDocsFor`), `shared/prompts.ts clarifyFirstPrompt`, `renderer/js/views.ts` (the `flow` view) · requirements WRK-FLOW1…3
