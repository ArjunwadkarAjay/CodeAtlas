# AGENTS.md

Code Atlas is a visual-first coding IDE: an Electron + TypeScript app that turns a codebase into a drill-down graph (ast-grep), with findings, structural search, reviewable change proposals, an AI agent (pi), OpenWiki wikis/workspaces, an integrated terminal and a VS Code-style workbench.

## Read first
**Read `docs/code-docs/` before changing code** — start with [`docs/code-docs/README.md`](docs/code-docs/README.md), then `terms.md` (domains and terms), the domain's `ears/` and `app-flows/` files, and `adr/` for decisions.

**Update it with every change** (see "Keeping it in sync" in that README): the domain's EARS and app-flow files, new terms, tech stack, architecture/HLD/LLD, and a new ADR for architectural decisions.

## Build and test
```bash
npm install
npm run typecheck
npm test                                       # unit (pi tests need CODEATLAS_PI=…/pi-coding-agent/dist/bundle/cli.js)
npm run rules:check                            # every bundled rule flags its examples.bad and not examples.good
xvfb-run -a npm run test:e2e                   # QA e2e; writes tests/e2e/report.md (Linux needs xvfb)
npm start                                      # build + launch (npm start -- path/to/repo)
```
All of typecheck, unit tests and e2e must pass before a commit. `examples/sample-project` must stay unchanged by tests (e2e works on a temp copy).

## Code map
- `src/shared/` model, level aggregation, proposals, impact, docstrings, IPC contract (used by all)
- `src/main/` Electron main: `indexer/`, `rules.ts`, `ruleset.ts`, `design.ts`, `git.ts`, `patterns.ts`, `openwiki.ts`, `workspaces.ts`, `pi.ts`, `terminal.ts`, `store.ts`, `settings.ts`, `secrets.ts`, `ipc.ts`
- `src/preload/` the typed `window.atlas` bridge (channel names are mirrored by hand)
- `src/renderer/` ES-module UI: `app.ts`, `workbench.ts`, `dock.ts`, `commands.ts`, `layout.ts`, graph/inspector/filters/findings/rules/design/patterns/ai/wiki/editor/scm
- `src/cli/` `codeatlas` CLI + MCP; `src/pi/extension.ts` tools for the agent
- `rules/` bundled ast-grep language packs, docs rules, link rules; `skills/codeatlas`, `codeatlas-docs`, `codeatlas-tests` agent skills
- `tests/unit`, `tests/e2e`, `tests/fixtures` (fake LLM)
- `site/` VitePress docs site (GitHub Pages, `.github/workflows/pages.yml`); `.github/workflows/` CI and release

## Conventions and guardrails
- New user-facing feature → a command in `commands.ts` (palette + keybinding), an EARS row, an e2e check.
- Never put the AI token in argv, logs, the renderer or a repository; it goes only into child process env.
- Test commands come from detection or settings, never from proposal/AI content; spawn without a shell.
- Write nothing into the user's repository except on an explicit user action.
- Renderer is sandboxed: add a channel to `src/shared/ipc.ts`, `src/preload/preload.ts` and `src/main/ipc.ts` together.
- Commit to `dev`; no PR unless asked.
- On macOS, `npm start` patches the dev Electron bundle (name, icon) via `scripts/brand-electron.mjs`; the app name is also set with `app.setName`.
- Docs: every symbol, file and folder follows `skills/codeatlas-docs/`; run `codeatlas docs-check` (or the app's "Check Docs for Uncommitted Changes") before committing.
- AI engines: `settings.aiEngine` picks the built-in agent (pi, API key) or a local CLI over ACP (`src/main/acp.ts`); tools reach every engine via `src/cli/agent-mcp.ts`. Add new agent tools in `src/pi/extension.ts` only.
- Docs wiki: generate / update / ask run on the AI engine with OpenWiki's MCP tools (`src/main/openwiki-tools.ts`); the OpenWiki CLI is used only for `visualize` (and in the `codeatlas` CLI for CI). Workspaces are written by `saveWorkspaces` in `openwiki.ts`.
- Rules: a project rule with a default rule's id replaces it; `codeatlas/rules.yml` disables / re-grades; every bundled finding rule needs `examples.bad` / `examples.good`. The index cache key includes rule and indexing-code hashes (ADR 0020).
- Files are written only on Save (`fileWrite`, hash-checked, inside the root) — never auto-save. Git runs through `src/main/git.ts` (no shell, paths after `--`).
