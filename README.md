# Code Atlas

A desktop code viewer (Electron + TypeScript) for **visualizing codebases** and
**reviewing AI-generated change proposals** on the code graph. Parsing is done by
the [`ast-index`](https://github.com/defendend/Claude-ast-index-search) CLI (30+
languages); Code Atlas adds docstrings, a full relation model, drill-down
navigation, impact analysis that runs the affected tests, cross-service linking,
an integrated terminal and file viewer, and a generated wiki + MCP server for
coding agents.

## Features

- **Drill-down graph.** Folders → files → classes → methods. Each level shows only its
  own children; edges between subtrees are rolled up and counted.
  *Double-click* a box to open it, *single-click* to inspect it, use the breadcrumb to go back up.
- **Kinds.**
  - Folders and projects: repository, package, dir, module/namespace, file.
  - Types: class, struct, interface, trait, protocol, enum, record, object, impl, type, union, table.
  - Callables: function, method, constructor, accessor, component, hook, test, macro.
  - Values: field, enum member, constant, variable, column.
- **Relations.**
  - Control flow and services: `calls`, `renders`, `instantiates`, `injects`, `throws`, `http_calls`, `messages`.
  - Types: `extends`, `implements`, `overrides`, `uses_type`.
  - Data: `reads`, `writes`, `uses`, `decorated_by`.
  - Structure and tests: `imports`, `exports`, `depends_on`, `member`, `tested_by`.

  Every relation carries a confidence: **typed**, **unique** or **ambiguous** (drawn dashed).
- **Docstrings for every language** (JSDoc/Javadoc/KDoc, Python and Elixir docstrings,
  `///` and `//` comments, `#`, `--`, Perl POD, Ruby `=begin`…). Tags such as `@param`,
  `Args:`, `:param:` and NumPy sections are parsed into structured fields.
- **Inspector.** Signature, docs, members, and every incoming/outgoing relation (click to navigate).
  It also shows the routes a symbol serves, the source, and *Open in editor*.
- **Impact analysis.** The transitive blast radius by depth (merged with `ast-index graph impact`),
  shown as a heat map on the graph, plus a risk level and the affected tests.
  **Run affected tests** picks the right command (node:test, vitest, jest, mocha, pytest, go test,
  cargo, gradle, maven, rspec, mix) and streams the output.
- **Change proposals.** `codeatlas.proposal/v1` is a plan document plus graph changes.
  Proposed adds, removes and modifications are drawn in green, red and amber. A plan view
  renders the document, and you can accept or reject each change, run the proposal's impact,
  save the reviewed proposal and export the merged view.
- **Multi-repo workspaces.**
  - A folder of separately built services is detected and each one is indexed on its own,
    or you can link any repos (`codeatlas link`).
  - Services are connected through HTTP routes, message topics and package dependencies.
  - A link is only drawn when the match is unambiguous; ambiguous matches are listed instead.
- **Integrated terminal** (xterm.js; node-pty when available, `script(1)` fallback).
  There is also a **file explorer + viewer** with syntax highlighting that jumps to the selected symbol.
- **Agent wiki** (OpenWiki-style): `codeatlas/` Markdown pages, incremental `sync`/`watch`,
  an `AGENTS.md` pointer block, workspace-scoped search, and an MCP server.

## Quick start

```bash
npm install            # also tries to rebuild node-pty for Electron (optional)
npm start              # builds (tsc) and launches the app
npm start -- path/to/repo
```

In the app: **Open repo…** a repository *or a folder of services*, then use **Load
proposal…** with [`examples/proposal.json`](examples/proposal.json) against
[`examples/sample-project`](examples/sample-project) (or click *Open sample project*).

| Shortcut | Action |
|---|---|
| double-click / Backspace | open a box / go up a level |
| `/` or Ctrl/Cmd+K | search symbols, ids, docstrings and routes |
| Ctrl/Cmd+\` | terminal |
| Ctrl/Cmd+Shift+E | file explorer and viewer |
| Ctrl/Cmd+Shift+P | proposal plan document |
| Ctrl/Cmd+Shift+S | sync index + wiki |

## CLI

```bash
npx codeatlas sync [dir]           # index + wiki + AGENTS.md (no-op when unchanged)
npx codeatlas watch [dir]
npx codeatlas link <dirs…> --name shop && npx codeatlas workspace build shop
npx codeatlas search "reserve stock"
npx codeatlas read web/lib/pricing.ts::quote
npx codeatlas impact roundCents
npx codeatlas mcp                  # MCP server: codeatlas_search / _read / _impact / _wiki
```

See [docs/WIKI_AND_AGENTS.md](docs/WIKI_AND_AGENTS.md) and
[docs/PROPOSAL_FORMAT.md](docs/PROPOSAL_FORMAT.md).

## Project layout

```
src/shared/     model, aggregation, proposals, impact, docstrings, types, IPC contract  (TS, used by all)
src/main/       Electron main: ast-index wrapper, index builder, cross-project linker,
                workspaces & registry, store/sync, wiki generator, test runner, terminal, IPC
src/preload/    the typed window.atlas bridge (contextIsolation + sandbox)
src/renderer/   UI as ES modules: graph (Cytoscape + dagre), filters, inspector, plan view, dock
src/cli/        codeatlas CLI, query layer, MCP server
schema/         proposal JSON Schema
examples/       polyglot sample project (TS + Python + Go services), proposal, CI workflow
tests/          unit (node:test) and end-to-end (Playwright + Electron)
```

Build output goes to `dist/node` (CommonJS: main, preload, CLI) and `dist/web`
(ES modules + assets for the renderer).

## Development

```bash
npm run typecheck
npm test                                  # unit tests
xvfb-run -a npm run test:e2e -- --shots out/   # end-to-end on the sample project (needs a display)
npm run dist                              # electron-builder: dmg / nsis / AppImage
```

**Security.** The renderer runs sandboxed with `contextIsolation` and a strict CSP. Every
privileged action goes through an allow-listed IPC channel, and file access is restricted
to the opened repositories. Test commands are planned in the main process from test file
paths (or your configured template), never taken from proposal content. All processes are
spawned without a shell.
