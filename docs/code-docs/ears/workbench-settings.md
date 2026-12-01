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
| WBS-010 | Ubiquitous | The system shall replace every native dropdown with a custom popup attached to the page body (never clipped), keeping the native select in sync for code and keyboard use. | e2e: Modern components |
| WBS-011 | Ubiquitous | The system shall show Settings in tabs (Indexing & rules, Documentation, AI assistant, Editor & terminal, About) and remember the last tab; commands can open a tab directly. | e2e: Settings tabs |
| WBS-012 | Ubiquitous | The system shall not show tool names (the wiki CLI, the structural-search engine, the agent) in UI text; they appear only in About ▸ Credits. | branding.test; e2e: Settings tabs |
| WBS-013 | Event-driven | When "Reset Graph View" is used, the system shall fit the level, clear selection, heat, highlights and review, and keep filters. | e2e: Modern components |
| WBS-014 | Ubiquitous | The system shall keep every panel tab's content reachable by scrolling in both areas at any width. | e2e: Modern components |
| WBS-015 | Event-driven | When Settings ▸ AI assistant opens, the system shall show the engine choice with which CLIs are installed, and show provider, base URL and token only for the built-in engine. | e2e: AI engines |
| WBS-016 | Event-driven | When a panel tab (Files, Code search, AI, Terminal, Inspector) is dropped on the center strip or moved there (tab right-click ▸ Move to, or the palette), the system shall show it next to the Graph tab in the center area. | e2e: Modern components |
| WBS-017 | Ubiquitous | Every panel shall keep its content reachable (scrolling, never clipped) in the bottom, right and center areas at any width; the start screen and the activity bar scroll in short windows. | e2e: Modern components |
| WBS-018 | Ubiquitous | The Findings, Design and Docs views shall start with a one-line explanation of what they show and where it comes from, split their content into sub-tabs (Findings / Rules; Overview / Layers & cycles / Hotspots & patterns / Config; Code documentation / Docs wiki / Workspaces), and explain empty results. | e2e: Findings list, Design view, OpenWiki |
| WBS-019 | Ubiquitous | The activity bar shall include Source control (Mod+Alt+6). | e2e: Editor |
| WBS-020 | Ubiquitous | Every side view shall use one frame: a title bar with the view's count, its icon actions and a ? that shows the view's explanation; 14px gutters; segmented sub-tabs that do not overflow; empty states with an icon and a sentence. | e2e: Activity bar |
| WBS-021 | Ubiquitous | Wherever a panel is moved (bottom, right or center) and however short the area, the panel shall stay inside its area and scroll; a panel's narrow layout shall follow its area's width (the areas are the size containers); the start screen shall end above an open bottom panel and scroll. | e2e: Launch, logo, theme; Modern components |
| WRK-SET1 | Event-driven | When a repository is opened for the first time (and "Offer this setup" is on), the system shall open the optional setup flow: Inline docs (coverage, document everything), Docs wiki (generate / update), Rules (discover rules and limits; the team's own rules in plain words turned into checked rules), Tests & coverage (write or set up tests, the coverage report), Done. Every step can be skipped; the flow opens once per repository and again from the project menu or "Set Up Repository…". | e2e: Set up |
| WRK-APP1 | Ubiquitous | The default appearance shall be Graphite: neutral surfaces, a near-black primary (near-white in dark) and blue only for focus and links; the accent colour shall mark only primary buttons, the selection, focus and links (no tinted washes). | e2e: Appearance |
| WRK-APP2 | Event-driven | When the developer picks a theme (Light, Dark or System), an accent preset (Graphite, Blue, Teal, Green, Orange, Rose, Indigo) or a custom colour, or a density (Comfortable, Compact) in Settings ▸ Appearance or the palette, the system shall apply it at once and save it; a custom accent shall be adjusted to stay readable (contrast ≥ 3:1 on panels, its text ≥ 4.5:1). | unit: appearance; e2e: Appearance |
| WRK-APP3 | State-driven | While the theme is System, the system shall follow the operating system's light / dark setting as it changes. | e2e: Appearance |
| WRK-APP4 | Event-driven | When the developer imports a colour scheme file (codeatlas-theme.json), the system shall validate it (version 1, hex colours, known keys, ≤ 64 KB), store it in the user data folder (never in a repository) and apply its kind, relation, proposal, severity and impact colours; Export writes the colours in use; Delete removes it. | unit: appearance; e2e: Appearance |
| WRK-APP5 | Event-driven | When the developer picks a display language (System, English, 简体中文, Español, हिन्दी, العربية, Français, Português, Русский, 日本語, Deutsch, 한국어, Bahasa Indonesia, Türkçe), the system shall translate menus, views, commands and settings without a restart, fall back to English for untranslated text, keep commands searchable in both languages, and lay out Arabic right to left while code, paths, the editor, the terminal and the graph stay left to right. | unit: appearance; e2e: Appearance |
| WRK-APP6 | Ubiquitous | When the display language is not English, the assistant shall be asked to reply in it, while code, docstrings, commit messages and repository files keep the repository's own language. | unit: appearance |

| WRK-UI1 | Ubiquitous | With no repository open, the start screen shall begin right under the top bar (no empty breadcrumb band). | e2e: Launch, logo, theme |
| WRK-UI2 | State-driven | While the centre area narrows, the view bar shall hide tab labels, then picker labels (icons stay, with tooltips), stay inside the canvas, and the side and right panels shall not make the centre narrower than the all-icons bar (MIN_CENTER). | e2e: View bar, proposals end to end |
| WRK-FLOW1 | Ubiquitous | The Flow view shall show the AI SDLC of the current work as eight stages — understand, ask, plan, implement, test, verify, document, commit — drawn as a loop (a ring of stages with arrows going round, Commit closing back to Understand for the next change, the loop's progress and the AI's activity in the middle), each with its state from the open repository, proposal, chat and working tree; clicking a stage shows its evidence and next actions beside the ring. | e2e: View bar, proposals end to end |
| WRK-FLOW2 | Event-driven | When an AI chat starts or a message is sent (and "Show the Flow view when a chat starts" is on), the centre shall switch to the Flow view at the chat's stage, unless the user left it during this chat. | e2e: AI engines |
| WRK-FLOW3 | Event-driven | When a change is started from Flow ▸ Ask, the assistant shall first ask at most three clarifying questions with defaults when the request is ambiguous; answers continue the same chat. | — |
| WRK-APP7 | Ubiquitous | With "Keep AI context files up to date" on (the default), opening a repository shall write the Code Atlas section of AGENTS.md (created when missing) and of the instruction files that exist, without asking. | e2e: Behaviour docs |


Back to [terms](../terms.md) · flow: [app-flows/workbench-settings.md](../app-flows/workbench-settings.md)
