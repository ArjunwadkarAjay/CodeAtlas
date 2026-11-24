# Code Atlas — QA end-to-end report

Run: 2026-11-24T09:36:45.743Z · linux · Electron (Playwright)

| Feature | Result | Checks | Time |
| --- | --- | --- | --- |
| Launch, logo, theme | ✅ pass | 3 checks | 1.8s |
| Activity bar, side views, command palette | ✅ pass | 4 checks | 0.9s |
| Settings dialog | ✅ pass | 2 checks | 0.2s |
| no console errors (empty) | ✅ pass | 0 checks | 0.0s |
| Indexing: full tree, .gitignore, dotfiles | ✅ pass | 4 checks | 2.7s |
| Graph navigation and filters | ✅ pass | 5 checks | 9.5s |
| Inspector, impact and tests | ✅ pass | 4 checks | 1.6s |
| Findings and docs rules | ✅ pass | 4 checks | 1.5s |
| Patterns (ast-grep) | ✅ pass | 4 checks | 0.8s |
| Proposals: overlay, review, plan, unload | ✅ pass | 5 checks | 0.3s |
| Proposal review stepper (seq) and hover cards | ✅ pass | 8 checks | 3.1s |
| Modern components: select, search popup, overflow, reset view, icons | ✅ pass | 5 checks | 22.4s |
| Settings tabs and native wording | ✅ pass | 4 checks | 0.9s |
| Design view: health, layers, overlays, edge descriptions | ✅ pass | 6 checks | 1.7s |
| Docs check and Add documentation entry points | ✅ pass | 3 checks | 0.4s |
| Terminal | ✅ pass | 2 checks | 0.3s |
| Movable panels and layout persistence | ✅ pass | 3 checks | 1.0s |
| OpenWiki and workspaces | ✅ pass | 4 checks | 1.3s |
| AI agent (pi): plan, apply, revert, errors | ✅ pass | 3 checks | 2.8s |
| Folder docs: hover summary, Add documentation, Document Everything order | ✅ pass | 4 checks | 2.4s |
| Describe a search in English (Code search) | ✅ pass | 3 checks | 1.7s |
| AI engines: a local CLI (ACP) runs the assistant, edits and code search | ✅ pass | 9 checks | 3.7s |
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
- palette finds commands (Mod+Shift+P) and opens Keyboard Shortcuts with 98 commands
- a rebound shortcut is saved to settings and works; reset restores defaults

### Settings dialog
- settings list AI providers, mask the token and offer "Show hidden files"
- token refused without a keyring (no obfuscated storage); never sent back to the UI

### no console errors (empty)

### Indexing: full tree, .gitignore, dotfiles
- every file is visible by default: dotfiles, and git-ignored folders (listed, not parsed or expanded)
- "Hide Git-Ignored Files" and "Hide Dotfiles" (palette) + re-index hide them
- turning them off shows everything again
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

### Proposal review stepper (seq) and hover cards
- loading a proposal starts the review at the change with the lowest seq (c2, not file-order c1)
- Alt+→ walks all 7 changes in seq order and stops at the end
- Alt+← and [ go back; Alt+Shift+←/→ jump to first / last
- an edge change frames both ends and the Inspector shows "#2 · add_edge"
- X rejects and A accepts the current change, each moving on to the next
- Proposed changes are listed in seq order with #n badges and the current one marked
- hovering a node shows signature, docstring, relations and the proposal change; it disappears on leave
- "Toggle Hover Cards" turns them off and on

### Modern components: select, search popup, overflow, reset view, icons
- custom dropdown: opens on body, keyboard picks, native value and change event stay in sync
- search results are visible above every panel (not clipped by the top bar)
- Files, Code search, AI and Inspector never clip content (sideways or at the bottom) in the bottom, right or center area, narrow and wide
- breadcrumbs use chevron icons
- Reset view clears selection and heat and fits the graph (button and command)

### Settings tabs and native wording
- Settings has five tabs, deep-links from the palette, and switch rows lay out cleanly
- a Documentation setting saves; the About tab shows the version and open-source credits
- the last open tab is remembered
- no tool names in visible text or tooltips

### Design view: health, layers, overlays, edge descriptions
- Design view shows the architecture health grade (A) with what costs points
- "Create design.yml from the Structure…" writes codeatlas/design.yml after confirmation
- layer violations from design.yml are listed and become Design findings
- overlays colour the graph by layer and by coupling, and turn off
- the Inspector shows a folder's layer and coupling (Ca, Ce, I, A, D)
- a link is explained in words from both ends' docs and the code: "quote calls applyDiscount with (subtotal, discount) to apply a discoun…"

### Docs check and Add documentation entry points
- docs check: local rename is "no logical change", changed logic and a new symbol need docs
- the Docs check card lists what to update and what needs nothing
- an undocumented symbol offers "Add documentation" in the Inspector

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
- "Link Repositories…" creates a workspace in the app, in the wiki registry format (no wiki program)

### AI agent (pi): plan, apply, revert, errors
- "Document missing" → pi uses atlas tools → proposal drawn on the graph
- Auto mode edit is snapshotted, shown as a diff and reverted
- a provider failure is shown in the AI tab instead of hanging

### Folder docs: hover summary, Add documentation, Document Everything order
- a folder README becomes the folder documentation (index doc with its source)
- "docs-folder-missing" flags undocumented folders only
- "Add documentation" on a folder writes its README through the assistant and the index picks it up
- "Document Everything Missing…" works through folders and ends

### Describe a search in English (Code search)
- without an AI provider the description box is disabled with a "Set up AI" link
- the description became a tested pattern: editor filled, explanation shown, matches listed
- "Save as project rule…" writes codeatlas/rules/<id>.yml only after confirmation

### AI engines: a local CLI (ACP) runs the assistant, edits and code search
- Settings ▸ AI assistant: engine "Claude Code" is detected; provider, base URL and token rows are hidden (its own login is used)
- Plan mode on the CLI engine: Code Atlas tools over MCP, edits refused, the proposal is drawn on the graph
- the chat's model picker lists the engine's models and switches the model
- chats are saved: "+ New" starts another, History reopens the earlier one with its messages
- Auto mode: the agent's writes (through the app and directly on disk) show as diffs and revert
- code search in English runs on the CLI engine without any API key
- "Ask the wiki" runs on the engine and calls OpenWiki's own search tool (no wiki program, no key)
- "Generate wiki" runs the engine in Auto mode through OpenWiki's page-job lifecycle
- "Fix with AI" on a finding sends it (rule, message, location, suggested fix) to the engine

### no console errors (repo)

### Layout restored after restart
- tab placement and the open side view survive a restart
- "Reset Layout" restores the default arrangement

### no console errors (relaunch)
