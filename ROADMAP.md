# Roadmap

## Electron POC — conclusion

- The Electron app has been tried as a POC and looks promising; it is a working product foundation, not just a UI prototype.
- AST indexing is a strong base: multi-language parsing, incremental caches, worker parsing, and lazy loading are already implemented.
- Documentation and design standards are integrated with AST rules, change verification, and AI workflows rather than being standalone checks.
- Tests cover unit behavior, Electron end-to-end flows, rule examples, and cross-platform CI; the recent history includes fixes driven by those checks.
- Overall, the engineering foundation appears at senior-developer level. A VS Code fork should reuse this proven logic and focus the POC on host/UI integration and feature parity.

## VS Code fork decision

- [ ] Create a new branch from `dev` for a VS Code fork/spike.
- [ ] Compare the fork's desktop and web build models with Code Atlas's Electron, terminal, and renderer requirements.
- [ ] Write a short architecture decision for the fork choice and supported platforms.
- [ ] Add a minimal chat extension and verify native VS Code chat, commands, and web-host compatibility.
- [ ] Prototype the Code Atlas workbench shell in the fork before migrating feature tabs.
- [ ] Define a migration order for core screens: chat, graph, Flow, inspector, findings, rules, source control, terminal, and settings.
- [ ] Map each existing screen and control to a VS Code extension/workbench contribution before designing replacement UI.
- [ ] Reuse VS Code-native UI wherever possible: views and view containers, tree views, editors, chat, Quick Picks, input boxes, command palette, status bar, notifications, menus, settings, and keybindings.
- [ ] Avoid building separate controls or duplicate workbench chrome when a native VS Code widget or contribution point fits.
- [ ] Use a webview only for experiences that cannot be built with native extension APIs; keep it focused and integrate it with the workbench.
- [ ] For any custom UI, use VS Code theme variables, Codicons, and established spacing/typography; support light, dark, high-contrast, and web themes.
- [ ] Keep the existing Electron app buildable until the fork reaches feature parity.

## Feature parity

- [ ] Port repository setup and open-workspace settings.
- [ ] Port AI provider, model, credential, and engine settings.
- [ ] Port findings, rule configuration, graph navigation, proposals, and source control.
- [ ] Port terminal/editor behavior and workbench layout/keybindings.
- [ ] Integrate migrated features into existing VS Code views, panels, editors, and chat instead of recreating those surfaces.
- [ ] Review each custom widget against native VS Code alternatives and document why a new widget is necessary.
- [ ] Add a parity checklist and mark each ported feature with desktop/web status.
- [ ] Add one end-to-end smoke test for each migrated core workflow.

## MCP agent access

- [ ] Make the Code Atlas MCP server a complete, standalone product surface: launch it independently of Electron or the built-in agent and connect it to any MCP-compatible AI agent.
- [ ] Ensure an agent can use Code Atlas through MCP alone, without relying on UI state or a separate host-specific integration.
- [ ] Provide AST parsing and indexing, graph search/read/impact, structural queries, findings, rules, design and docs checks, and proposal workflows through MCP.
- [ ] Expose all first-party skills and supporting resources through MCP discovery: `codeatlas`, `codeatlas-docs`, `codeatlas-tests`, `codeatlas-behaviour`, and `openwiki`, plus language references, rule packs, schemas, and behavior guidance.
- [ ] Keep MCP capabilities and Plan/Agent permissions consistent with the Electron app; Plan remains read-only and edits remain scoped, snapshotted, reviewable, and revertible.
- [ ] Support MCP in VS Code chat mode with the same tools and permissions as the existing agent.
- [ ] Reject file access and writes outside the selected repository root; do not expose shell execution by default.
- [ ] Add MCP smoke tests using a generic MCP client for standalone local use, remote use, and VS Code/web-hosted clients, including tool, skill, and resource discovery.

## Remote and cloud sessions

- [ ] Add a CLI command that starts a remote Code Atlas MCP server.
- [ ] Print the server URL and a one-time connection token when the server starts.
- [ ] Show server URL, authentication status, and connected IDE/CLI clients in the CLI and Flow view.
- [ ] Add token expiry, revoke, and reconnect behavior.
- [ ] Keep token and credentials out of URLs, argv, logs, and chat history.
- [ ] Add a worktree for each remote task instead of editing the main checkout in place.
- [ ] Let the IDE and CLI attach to a remote session and review its changes.
- [ ] Let the IDE and CLI apply or revert a remote worktree after review.
- [ ] Add a remote-session integration test using a temporary repository and worktree.

## Webhooks from project-management tools

- [x] Start a remote task when a GitHub, Linear or Jira ticket gets a trigger label (or a trusted GitHub commenter writes a keyword).
- [x] Accept only signed deliveries (HMAC-SHA256, constant-time compare) and refuse replays (delivery id, stale timestamp).
- [x] Keep webhook config and secrets outside the repository (serve.yml + environment variables); no test commands from config or tickets.
- [x] Pass ticket text to the agent as untrusted data; Plan mode by default; never push or apply on the server.
- [x] Flag webhook tasks as needing review in the IDE's Remote Sessions view until a developer marks them reviewed.
- [x] Unit tests for signatures, replays, ticket parsing per provider, prompt wrapping and the HTTP routes.

## Flow and chat sessions

- [ ] Replace the plan/flow inference guesswork with explicit session state: Ask, Plan, Implement, Test, Verify, Document, or Commit.
- [ ] Update the Flow view from chat events, one stage record per chat.
- [ ] Show a session selector in the Flow view for local and remote code sessions.
- [ ] Show chat, worktree, stage, touched files, tool calls, tests, and waiting state for each selected session.
- [ ] In Plan mode, show the proposal only after the planning turn settles.
- [ ] Only Agent/Change-first sessions may make direct edits; attach the resulting edits to a proposal for review.
- [ ] When no plan exists, show the code-session flow instead of showing an empty proposal.
- [ ] Let the user switch from Plan mode to Agent mode explicitly; do not switch automatically.

## Proposal and schema display

- [ ] Add a proposal-only view that shows change intent without source-code diffs.
- [ ] Display structured fields instead of implementation code: symbol, file, action, before/after schema, and impact.
- [ ] Show the real code diff only in the existing Apply/review screen.
- [ ] Mark schema-only changes as pending, accepted, conflict, or applied.
- [ ] Prevent Apply from writing unless the proposal code still matches the file.
- [ ] Add e2e coverage for Plan-only, Agent-only, schema-only, apply, conflict, and revert flows.