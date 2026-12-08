# EARS — AI Agent

pi coding agent: Plan and Auto modes, documentation tasks, cross-repo link suggestions.

EARS patterns: **Ubiquitous** "The system shall …"; **Event-driven** "When …"; **State-driven** "While …"; **Unwanted** "If … then …"; **Optional** "Where …". Code: `src/main/pi.ts`, `src/pi/extension.ts`, `src/renderer/js/ai.ts`, `skills/codeatlas`.

| ID | EARS type | Requirement | Verified by |
| --- | --- | --- | --- |
| AIA-001 | Ubiquitous | The system shall run pi in RPC mode with the Code Atlas extension, with provider, model and token passed only in the child environment. | pi.test: launch |
| AIA-002 | State-driven | While in Plan mode, the system shall give the agent read-only tools and no edit or shell tools. | pi.test: plan mode |
| AIA-003 | Event-driven | When the agent submits a proposal, the system shall validate it and draw it on the graph. | pi.test; e2e: AI |
| AIA-004 | State-driven | While in Auto mode, the system shall snapshot each file before its first change and show diffs afterwards. | pi.test: auto mode; e2e: AI |
| AIA-005 | Event-driven | When the user reverts one file or all, the system shall restore the snapshots and re-index. | pi.test; e2e: AI |
| AIA-006 | Event-driven | When the user asks to document findings, the system shall send them with the language's documentation conventions. | e2e: AI |
| AIA-007 | Event-driven | When the agent suggests cross-repo links, the system shall persist only the links the user accepts and draw them as `ai` edges. | openwiki.test: AI cross-repo links; e2e: OpenWiki |
| AIA-008 | Unwanted | If the provider fails, the system shall show the error in the AI tab. | e2e: AI |
| AIA-009 | Ubiquitous | The system shall never include the token in events, argv or logs. | pi.test |
| AIA-010 | Event-driven | When a symbol, file or folder has no docs, the Inspector shall offer "Add documentation" (and "Update documentation" when the docs check found them stale), running the assistant in the configured Add-docs mode; without a provider it shall open Settings ▸ AI assistant. | e2e: Folder docs, Docs check |
| AIA-011 | Event-driven | When an Auto run settles and docs sync is not off, the system shall run the docs check on the run's snapshots and show a Docs check card ("Update docs" per required item; a note for no-logic-change); with "autofix" it shall ask the assistant to update them. | docscheck.test; e2e: Docs check |
| AIA-012 | Event-driven | When "Document Everything Missing…" is confirmed, the system shall work through folders, then files, then symbols in Auto mode in batches, re-index between batches, stop when nothing is missing, no progress is made or the user stops it. | e2e: Folder docs |
| AIA-013 | Ubiquitous | The assistant shall have a read-only query session (no edit or shell tools) whose only answer is `atlas_submit_query`, accepted only when the query parses and runs on the repository. | query.test; e2e: Describe a search |
| AIA-014 | Ubiquitous | The assistant shall load the `codeatlas-docs` skill (house doc standard and a reference per language) and call `atlas_doc_check` before finishing code changes. | skills.test |
| AIA-015 | Optional | Where the engine is Claude Code, Gemini CLI or OpenCode, the system shall run every AI feature (assistant, docs, design review, code search) through that CLI over ACP with its own login, and ask for no key. | acp.test; e2e: AI engines |
| AIA-016 | Ubiquitous | The system shall give every engine the same Code Atlas tools, as an MCP server started per session with the session's root, mode and output folder. | acp.test |
| AIA-017 | State-driven | While a CLI engine runs in Plan or query mode, the system shall refuse edit and shell permissions and reject file writes; in Auto mode it shall allow edits and still refuse shell commands. | acp.test; e2e: AI engines |
| AIA-018 | Event-driven | When a CLI engine changes files in Auto mode (through the app or directly on disk), the system shall snapshot each file's previous content so the diff and revert work. | acp.test; e2e: AI engines |
| AIA-019 | Unwanted | If the chosen CLI is not installed or not signed in, the system shall say how to install it or sign in, and offer the built-in engine with an API key. | manual |
| AIA-020 | Ubiquitous | The system shall save every chat (messages, tool calls, proposals, changes) per repository as a JSON-lines file in the app data folder, never in the repository. | chats.test |
| AIA-021 | Event-driven | When the user starts a new chat, opens one from the picker or History, renames or deletes it, the system shall do so while other chats' agents keep running. | e2e: AI engines |
| AIA-022 | Event-driven | When a saved chat is continued with a fresh agent, the system shall give the agent the earlier conversation once. | chats.test |
| AIA-023 | Event-driven | When the user picks a model in the chat, the system shall switch that chat's engine to it (Settings ▸ Model is the default for new chats, with the engine's listed models as suggestions). | e2e: AI engines |
| AIA-024 | Ubiquitous | The chat log shall scroll on its own, follow new messages only while at the end, and offer "↓ Latest" otherwise. | e2e |
| AIA-025 | Ubiquitous | The composer's modes shall be named Propose (read-only; a proposal with the code of every change) and Agent (edits files); the propose instructions and `atlas_propose` shall require code for every code change. | e2e: AI agent |
| AIA-026 | Event-driven | When the user chooses Apply on a proposal, the system shall compute the file edits from the accepted changes' own code (diff, before/after, new symbol, removal) without the AI, show every file with its counts and a side-by-side diff plus the conflicts and the changes without code, and write nothing until Apply. | applycode.test; e2e: Apply a proposal |
| AIA-027 | Unwanted | If a change's code no longer matches the file, the system shall report it as a conflict and not write it; a file changed on disk since it was read shall not be overwritten. | applycode.test |
| AIA-028 | Event-driven | After Apply, the system shall offer Undo (restore every written file, delete created ones when unchanged) and, when changes had no code or conflicted, Implement the other N with AI (Agent mode, told which changes are already applied). | e2e: Apply a proposal |
| AIA-029 | Ubiquitous | An empty chat shall show what the assistant does, suggested prompts and the recent chats of the repository; the composer shall show the selected node as removable context, the mode, the model and a send / stop button. | e2e: AI agent |
| AIA-030 | Event-driven | When the user starts a task (fix findings together or one by one, add or update docs, Document everything, implement a proposal with AI, a design review, wiki generate / ask), the system shall open a new chat titled by the task; an empty new chat is reused. | e2e: AI engines |
| AIA-031 | State-driven | While a chat's agent is working, the system shall keep it running when the user opens or starts another chat, mark it working in the picker, the recent chats and the history button, and route its events to its own history. | e2e: AI engines |
| AIA-032 | Ubiquitous | A fix task shall show the findings grouped by rule (title, severity, count, locations) in its chat, and the prompt shall list them grouped by rule with each rule's note once. | prompts.test; e2e: AI engines |
| AIA-033 | State-driven | While a fix queue or Document everything runs in a chat that is not shown, the system shall keep sending its turns to that chat and offer Show on the queue strip. | e2e: AI engines |
| AIA-034 | Event-driven | When an Agent run that changed files ends (not aborted) and Settings ▸ Standards ▸ After the assistant edits code is not Off, the system shall check the changed files against the rules (the files before the session vs now) and design.yml (the index before vs after the edits) and show the findings the edits added in that chat, grouped by rule, or that the changes meet the standards. | standards.test; e2e: AI engines |
| AIA-035 | State-driven | While the setting is Check and ask me, the standards card shall offer Fix as per standards (the same chat fixes them) and Ignore; a chat that is not shown is marked with news. | e2e: AI engines |
| AIA-036 | State-driven | While the setting is Check and fix automatically, the system shall ask the same chat to fix the new findings, up to 2 rounds in a row (reset when the user writes), then leave the decision to the user. | e2e: AI engines |
| AIA-037 | Ubiquitous | The system shall snapshot every file an Agent turn changes outside the app (shell, formatter) however the repository path is spelled — through a symlink (macOS /var → /private/var) or a Windows short name — by comparing real paths; the docs and standards checks of the changes shall find the changed files the same way. | unit: checkpoint |
| AIA-038 | Event-driven | When a client runs `codeatlas mcp` (stdio) or `codeatlas mcp --http`, the system shall serve one catalogue: every agent tool (atlas_*) and the older codeatlas_* tools, the skills, rule packs and proposal schema as resources, and each skill as a prompt. | mcp.test |
| AIA-039 | State-driven | While the MCP server runs in plan mode (the default), it shall offer no editing tool; in auto mode it shall add atlas_rewrite. | mcp.test |
| AIA-040 | Unwanted behaviour | If a tool argument names a path outside the repository, then the MCP server shall refuse the call. | mcp.test |
| AIA-041 | Unwanted behaviour | If an HTTP MCP request lacks the bearer token, names an unknown session or comes from a non-local browser origin, then the server shall refuse it (401, 404, 403). | mcp.test |
| AIA-042 | Ubiquitous | In Code Atlas on Code OSS, VS Code's MCP clients shall find the Code Atlas MCP server of each workspace folder (`codeatlas.mcpMode`). | browser check; IDE e2e (P10) |
| AIA-043 | Ubiquitous | The core service shall keep one session state per chat — mode, stage, note, waiting, stages passed, touched files, recent tool calls, last test run, proposal — moved by the chat's events and by explicit user actions, and send it to every client (`ai:session`, `ai:sessions`). | session.test; e2e: AI engines |
| AIA-044 | State-driven | While a Plan turn runs, the system shall hold back its proposal and show it once the turn settles, the chat then waiting for the review. | session.test; e2e: AI engines (Plan only) |
| AIA-045 | Ubiquitous | A chat's mode shall change from Plan to Agent only on the user's action or their "plan, then implement" setting, never by itself; only Agent sessions edit files. | session.test; e2e: AI engines (Agent only) |
| AIA-046 | State-driven | While a chat has no proposal, the Flow shall show its code session (edits, checks, tests), not an empty proposal. | session.test |

Back to [terms](../terms.md) · flow: [app-flows/ai-agent.md](../app-flows/ai-agent.md)
