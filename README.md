# Code Atlas

A **visual-first coding IDE** · [Documentation](https://arjunwadkarajay.github.io/CodeAtlas/) · [Download](https://github.com/ArjunwadkarAjay/CodeAtlas/releases).

Code Atlas parses your codebase with
[ast-grep](https://ast-grep.github.io/) (23 languages) into a drill-down graph:
folders → files → classes → methods. You read, search, document and change the
code from that graph, with an integrated terminal and file viewer.

An AI agent ([pi](https://github.com/earendil-works/pi)) uses the same graph to
plan or make changes. LangChain's [OpenWiki](https://github.com/langchain-ai/openwiki)
CLI keeps a documentation wiki and links repositories into workspaces.

## Features

- **Graph of the whole tree.** Every file and folder not excluded by `.gitignore` is a
  node, including empty folders and non-source files. Symbols come from ast-grep
  language packs (`rules/lang/*.yml`). Relations come from the syntax tree, with
  confidence tiers:
  - relations: calls, imports, extends, implements, overrides, instantiates, renders,
    uses_type, reads/writes, throws, decorated_by, tested_by, http_calls, messages,
    depends_on, …
  - confidence: typed, unique, ambiguous.

  Double-click drills in, and every edge between subtrees is rolled up with counts.
  Kind, relation, confidence and findings chips filter the view.
- **Hover cards.** Resting on a box or edge describes it: kind, location, signature, docstring, contents, relation counts, findings and any proposal change on it.
- **Inspector.** Single-click a node to see:
  - its signature, parsed docstring, relations in and out, ambiguous candidates and source;
  - rule findings with fix previews;
  - the OpenWiki pages that cite its file;
  - **impact analysis**, which follows dependents by depth and runs the affected tests.
- **Rules and findings** (ast-grep YAML). Bundled rules:
  - **docs rules** flag files, classes, functions and methods without docstrings
    (TS/JS, Python, Go, Java, Kotlin, C#, Rust, plus a fallback for every other language);
  - **link rules** find HTTP routes and clients and message producers and consumers
    across services.

  - **design rules** flag code smells per language; the design analysis adds cycles, layers and
    size limits.

  Add your own in `codeatlas/rules/`: findings with `fix`, custom graph relations, or link
  sites. A project rule with a default rule's id replaces it, and `codeatlas/rules.yml` turns
  rules off or changes their severity. **Findings ▸ Rules** lists every rule (default, project,
  built-in) with its state; each finding shows the rule behind it, which you can customize or
  refine with AI. Every bundled rule carries examples checked by `npm run rules:check`.
- **Fix findings in bulk.** Group findings by category, rule or file, check a group, and fix them
  with AI **together** (one prompt) or **one by one** (a queue in one chat, one reviewable change
  per finding, with Skip and Stop).
- **Docs that stay in sync.** Every symbol, file and folder is documented in one house
  template (summary, purpose, how, inputs, output, errors, side effects, example), with a
  reference per language in `skills/codeatlas-docs/`. **Add documentation** (Inspector) and
  *Document Everything Missing…* write it with the AI; the docs check compares changed
  code with its docs (after AI edits or for uncommitted changes) and says when a change
  needs no doc edit. Folders are documented by README or package doc and shown on hover.
- **Tests view.** Coverage, files tested, test cases, described tests and tests without
  assertions; tests per layer (design.yml) and per module with the untested files; every test file
  with its cases and what each checks; the tests of a file in the Inspector; describe tests with AI.
- **False positives.** Mark a finding the rule got wrong (or let the assistant flag it); it is
  hidden and the rule can be improved from it with AI.
- **Design view (architecture health).** A score and grade with what costs points; dependency
  cycles between files and folders; layer rules from `codeatlas/design.yml`; coupling per folder
  (Ca, Ce, instability, abstractness, distance); hotspots (long functions, many parameters, large
  classes and files, high fan-out); design patterns recognised from structure (Strategy, Factory,
  Builder, Singleton, Observer, Repository, Decorator, Composite, Adapter, Facade, Command,
  Template Method, Visitor, Dependency Injection) with their participants; design smell rules per
  language. Overlays colour the graph by coupling, layer, cycles, hotspots or patterns; the AI can
  explain the design, suggest refactorings as a proposal, or draft an ADR. **Design ▸ Config**
  shows the design.yml in effect (default or project per value), edits it with validation, and
  can **generate it with AI** (layers with descriptions, limits with reasons).
- **Links explained in words, without AI.** Each link reads as a sentence from both ends' docs and
  the code at the reference: "quote calls applyDiscount with (sub, discount) to apply a discount".
- **Use the AI you already have.** Settings ▸ AI assistant ▸ Engine: Claude Code, Gemini CLI or
  OpenCode run every AI feature with their own login and plan (no key in the app), driven over the
  Agent Client Protocol with Code Atlas's tools as an MCP server; or the built-in assistant with an
  API key.
- **Describe it in English.** Code search turns a description into a tested pattern or
  rule; save it as a project rule.
- **Code search tab.** Structural search with ast-grep patterns or full YAML rules, with
  rewrite preview and apply. It includes a rule lab (test a rule on a snippet, show the
  syntax tree). Matches light up on the graph.
- **AI tab (pi agent).**
  - **Propose** mode: the assistant investigates read-only and returns a
    [proposal](docs/PROPOSAL_FORMAT.md) with the code of every change. The proposal is drawn
    on the graph so you can review it change by change; **Apply** then writes the reviewed
    code to the files without the AI (diff review, hash-checked, undo).
  - **Agent** mode: the assistant edits files. Every edit is snapshotted, shown as a diff and
    can be reverted.
  - Chats look like VS Code's: an empty chat shows your recent chats and suggested prompts;
    the composer holds the mode, the model and the selected node as context.
  - **Document missing (N)** sends the docs findings of a subtree to the agent.
  - In workspaces, **Suggest cross-repo links** proposes service links the rule linker
    could not make. Accepted links are kept.
- **Fix findings with AI.** Any rule or design finding can be fixed by the AI engine: one
  finding, everything under a node, or every finding the Findings filters show.
- **Chats with history.** Every AI chat is saved per repository; start several, switch between
  them, reopen one from History and continue, rename or delete it, and pick the model per chat.
- **All files visible.** Dotfiles and git-ignored files are shown by default (ignored ones are not
  parsed); Settings can hide git-ignored files, files in other ignore files and dotfiles.
- **Panels anywhere.** Files, Code search, AI, Terminal and Inspector can sit at the bottom, on the
  right, or in the center next to the graph (drag the tab, or right-click it ▸ Move to).
- **Docs wiki and workspaces.** Generate, update and ask the repository wiki (OpenWiki
  format) with your AI engine through OpenWiki's own tools — no separate wiki key; only
  *Browse as a site* runs the OpenWiki program. Link repositories into workspaces in the
  app; a workspace opens as one merged, cross-linked graph.
- **Folders of services.** A folder with several projects (git repos or manifests) is
  indexed project by project and merged. HTTP calls, message topics and package
  dependencies are linked across projects, but only on unique matches.
- **Terminal and editor.** A VS Code-like dock with terminals (node-pty, or a python /
  `script(1)` fallback), a file explorer and a Monaco editor: Mod+S saves (never auto-save),
  unsaved files are marked, a save over a file changed on disk offers Compare / Reload /
  Overwrite, and changed lines are marked against git.
- **Source control.** Stage, unstage, discard, commit, branches, fetch / pull / push,
  side-by-side diffs and file history, with your own git and credentials.

## Quick start

```bash
npm install            # also tries to rebuild node-pty for Electron (optional)
npm start              # builds (tsc) and launches the app
npm start -- path/to/repo
```

Open the sample project, [`examples/sample-project`](examples/sample-project) (a TS web
app plus Python and Go services). Try **Load proposal…** with
[`examples/proposal.json`](examples/proposal.json).

**AI and wiki.** Set a provider, model and API token in **Settings → AI provider**:
OpenAI, Anthropic, Gemini, OpenRouter, an OpenAI-compatible gateway or Ollama, and
others.
- The token is encrypted with the OS keychain.
- It is passed to OpenWiki and pi only through their process environment.
- OpenWiki and pi need **Node.js ≥ 22.22** on `PATH`. They are used from `PATH` when
  installed (`npm i -g openwiki @earendil-works/pi-coding-agent`), otherwise run
  through a pinned `npx`.

| Shortcut | Action |
|---|---|
| double-click / Backspace | open a box / go up a level |
| `/` or Ctrl/Cmd+K | search symbols, ids, docstrings and routes |
| Ctrl/Cmd+\` | terminal |
| Ctrl/Cmd+Shift+E | Files (explorer); a file opens in the Editor panel |
| Ctrl/Cmd+Shift+F | patterns (ast-grep) |
| Ctrl/Cmd+Shift+P | proposal plan document |
| Ctrl/Cmd+Shift+S | sync the index |
| Alt+→ / Alt+← (or `]` / `[`) | next / previous proposal change in review order (`seq`) |
| `A` / `X` | accept / reject the current change and go on |
| Ctrl/Cmd+Shift+P | command palette (every command and setting) |

## CLI

```bash
npx codeatlas sync [dir]                 # index into ~/.cache/codeatlas (no-op when unchanged)
npx codeatlas search "reserve stock"     # scope: repo, or its OpenWiki workspace
npx codeatlas read web/lib/pricing.ts::quote
npx codeatlas impact roundCents
npx codeatlas grep 'fetch($URL, $$$)' --lang ts
npx codeatlas rewrite '($A / $B).toFixed($N)' --to 'formatCents($A)' --lang ts [--apply]
npx codeatlas scan --category docs       # findings (missing docs, project rules)
npx codeatlas docs-check --base HEAD    # did the docs change with the code?
npx codeatlas design src/main            # architecture health (exit 1 on layer violations)
npx codeatlas init-rules                 # codeatlas/rules/example.yml
npx codeatlas wiki --update              # → openwiki --update
npx codeatlas link                       # → openwiki link
npx codeatlas workspace build Payments   # merged graph of an OpenWiki workspace
npx codeatlas mcp                        # MCP (stdio): the agent's tools, skills and rule packs; --mode auto edits
npx codeatlas mcp --http --port 7333     # the same over Streamable HTTP (bearer token)
```

See also:
- [docs/code-docs/](docs/code-docs/README.md): terms, EARS requirements, app flows, architecture, HLD/LLD and ADRs (read first when changing code; see also [AGENTS.md](AGENTS.md));
- [docs/WIKI_AND_AGENTS.md](docs/WIKI_AND_AGENTS.md): OpenWiki, workspaces, the AI token and MCP;
- [docs/AI_AGENT.md](docs/AI_AGENT.md): the pi agent;
- [docs/RULES.md](docs/RULES.md): ast-grep rules;
- [docs/PROPOSAL_FORMAT.md](docs/PROPOSAL_FORMAT.md): the proposal format.

## Project layout

```
src/shared/     model, aggregation (levels, badges, findings), proposals, impact, docstrings, diff, IPC contract
src/main/       Electron main
  indexer/      ast-grep indexer: languages, packs, extraction, resolver, tree (.gitignore), workspaces, links
  rules.ts      ast-grep scan rules → findings / relations / link sites;  patterns.ts: search, rewrite, rule lab
  openwiki.ts   OpenWiki CLI runner, env, registry, page → source map;  workspaces.ts: merged graphs, AI links
  pi.ts         pi agent RPC client, snapshots / revert;  secrets.ts: encrypted token;  store.ts: index cache
src/pi/         pi extension: atlas_* tools for the agent
src/preload/    the typed window.atlas bridge (contextIsolation + sandbox)
src/renderer/   UI (ES modules): graph (Cytoscape + dagre), filters, inspector, dock (files, terminal,
                patterns, AI), wiki menu, plan view
src/cli/        codeatlas CLI, query layer, ast-grep tools, MCP server
rules/          bundled rules: lang/ (language packs), docs/ (missing docs), links/ (HTTP, topics)
skills/         agent skill for pi (codeatlas)
examples/       polyglot sample project with project rules, proposal
tests/          unit (node:test, incl. pi with a fake model) and end-to-end (Playwright + Electron)
```

Build output goes to `dist/node` (CommonJS: main, preload, CLI, pi extension) and
`dist/web` (ES modules and assets for the renderer).

## Development

```bash
npm run typecheck
npm test                                        # unit tests (pi tests need CODEATLAS_PI or pi on PATH)
xvfb-run -a npm run test:e2e -- --shots out/    # end-to-end on the sample project (needs a display)
npm run rules:check                             # every bundled rule flags its bad example and not its good one
npm run dist                                    # electron-builder: dmg + zip / nsis + zip / AppImage + tar.gz
```

**CI and releases.** Every push and pull request runs the tests on Linux (all checks and the
end-to-end suite), macOS and Windows (typecheck, unit tests, rule self-tests and a packaging
smoke build). Push a tag `vX.Y.Z` matching `package.json` and the Release workflow runs the same
tests, then builds the installers — macOS dmg + zip (arm64, x64), Windows NSIS + zip, Linux
AppImage + tar.gz — and publishes a GitHub Release with the installers that were built and `SHA256SUMS.txt`
(a system that could not build is marked *not built yet* and is added automatically: the
*Release: add missing builds* workflow retries it every 3 hours; signed when the signing
secrets are set). Run it by hand (Actions ▸ Release) to get the installers as artifacts only. See [CHANGELOG.md](CHANGELOG.md), [CONTRIBUTING.md](CONTRIBUTING.md) and
[SECURITY.md](SECURITY.md).

**Documentation site.** [`site/`](site/) (VitePress) is published from `main` to
<https://arjunwadkarajay.github.io/CodeAtlas/> by `.github/workflows/pages.yml` (pushes to `dev` only check
that it builds). One-time setup: Settings ▸ Pages ▸ Build and deployment ▸ Source: **GitHub Actions**.

**Security.**
- **Renderer:** runs sandboxed with `contextIsolation` and a strict CSP. Every privileged
  action goes through an allow-listed IPC channel, and file access is restricted to the
  opened repositories.
- **AI token:** encrypted with `safeStorage`; storing it is refused when only obfuscation
  is available. It never reaches the renderer, repositories, argv or logs, and child
  output is redacted.
- **Test commands:** come only from detection or your settings, never from proposal or AI
  content.
- **Processes:** spawned without a shell.
- **The agent:** has no shell tool. Auto-mode edits are snapshotted and revertible.
