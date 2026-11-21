# Code Atlas — QA end-to-end report

Run: 2026-11-21T19:56:59.886Z · linux · Electron (Playwright)

| Feature | Result | Checks | Time |
| --- | --- | --- | --- |
| Launch, logo, theme | ✅ pass | 3 checks | 1.8s |
| Activity bar, side views, command palette | ✅ pass | 4 checks | 0.7s |
| Settings dialog | ✅ pass | 2 checks | 0.1s |
| no console errors (empty) | ✅ pass | 0 checks | 0.0s |
| Indexing: full tree, .gitignore, dotfiles | ✅ pass | 4 checks | 1.5s |
| Graph navigation and filters | ✅ pass | 5 checks | 9.1s |
| Inspector, impact and tests | ✅ pass | 4 checks | 0.4s |
| Findings and docs rules | ✅ pass | 4 checks | 1.6s |
| Patterns (ast-grep) | ✅ pass | 4 checks | 0.7s |
| Proposals: overlay, review, plan, unload | ✅ pass | 5 checks | 0.2s |
| Terminal | ✅ pass | 2 checks | 0.3s |
| Movable panels and layout persistence | ✅ pass | 3 checks | 0.9s |
| OpenWiki and workspaces | ✅ pass | 3 checks | 0.7s |
| AI agent (pi): plan, apply, revert, errors | ✅ pass | 3 checks | 1.6s |
| no console errors (repo) | ✅ pass | 0 checks | 0.0s |
| Layout restored after restart | ✅ pass | 2 checks | 0.3s |
| no console errors (relaunch) | ✅ pass | 0 checks | 0.0s |

## Checks

### Launch, logo, theme
- header logo 22px and empty-state logo 96px are rendered
- theme toggles light ↔ dark and the logo follows the theme
- launching without a repository stays on the start screen

### Activity bar, side views, command palette
- each activity item opens its side-bar view
- side bar hides via the active item and toggles with Mod+B
- palette finds commands (Mod+Shift+P) and opens Keyboard Shortcuts with 58 commands
- a rebound shortcut is saved to settings and works; reset restores defaults

### Settings dialog
- settings list AI providers, mask the token and offer "Show hidden files"
- token refused without a keyring (no obfuscated storage); never sent back to the UI

### no console errors (empty)

### Indexing: full tree, .gitignore, dotfiles
- every non-ignored file is a node; committed-then-ignored and dotfiles are hidden
- "Show hidden files" (palette) + re-index shows .gitignore
- turning it off hides dotfiles again
- Mod+R re-index picks up an added function and its removal

### Graph navigation and filters
- double-click drills in, breadcrumbs follow, Backspace goes up
- layout commands switch the graph layout
- kind chips hide and show node kinds
- strongest vs all links (3 → 7 edges)
- Mod+P search jumps to and selects a symbol

### Inspector, impact and tests
- inspector shows docstring and relations
- inspector Wiki section lists the OpenWiki page citing the file
- impact analysis lists dependents; affected tests run and pass
- "View file" opens the viewer with the symbol highlighted

### Findings and docs rules
- Findings view: Docs category and project-rule chips
- Docs chip toggles ✎ badges on 2 boxes
- inspector finding shows the rule fix as a diff
- docs rules off / on (settings + re-index) removes and restores docs findings

### Patterns (ast-grep)
- pattern search lists matches and highlights them on the graph
- an invalid YAML rule reports an error instead of crashing
- rewrite preview shows the diff; apply writes the file (reverted with git)
- rule lab tests a pattern on a snippet and prints the syntax tree

### Proposals: overlay, review, plan, unload
- invalid proposal JSON is rejected with an error
- overlay: {"removed":1,"modified":1,"added":4}; every change listed in the Proposals view
- a change can be rejected in review
- plan document renders (Mod+Alt+P) and proposal impact paints heat
- Unload removes the proposal and every colour / heat it drew

### Terminal
- Mod+` opens a shell in the repo and runs commands (pty)
- a second terminal tab opens and can be killed

### Movable panels and layout persistence
- Files tab moves to the right panel next to the Inspector
- dragging the Patterns tab onto the right strip moves it
- Mod+J / Mod+Alt+B toggle the bottom and right panels

### OpenWiki and workspaces
- OpenWiki view offers generate / update / chat / visualize / link
- workspace from the OpenWiki registry opens as one graph with 1 cross-repo links
- an accepted AI link is saved and drawn (resolution "ai") when the workspace loads

### AI agent (pi): plan, apply, revert, errors
- "Document missing" → pi uses atlas tools → proposal drawn on the graph
- Auto mode edit is snapshotted, shown as a diff and reverted
- a provider failure is shown in the AI tab instead of hanging

### no console errors (repo)

### Layout restored after restart
- tab placement and the open side view survive a restart
- "Reset Layout" restores the default arrangement

### no console errors (relaunch)
