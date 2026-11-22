# Tech stack

| Technology | Version | Purpose | Where |
| --- | --- | --- | --- |
| Electron | 38.x | Desktop shell: sandboxed renderer, main process, IPC | `src/main`, `src/preload`, `src/renderer` |
| TypeScript | 5.6 | All code; main/CLI compile to CommonJS, renderer to ES modules | `tsconfig.*.json` |
| ast-grep napi | 0.51 + 18 `@ast-grep/lang-*` | Parsing 23 languages, rules, patterns, rewrites | `indexer/astgrep.ts`, `patterns.ts` |
| ast-grep CLI | `@ast-grep/cli` | `scan` for YAML rules (findings, relations, link sites) | `rules.ts` |
| Cytoscape + dagre | 3.30 | Graph drawing and layouts (vendored into `dist/web`) | `graphview.ts`, `scripts/copy-assets.mjs` |
| xterm.js | 5.5 | Terminal UI | `dock.ts` |
| node-pty | 1.1 | Real pseudo-terminals (N-API prebuilds); optional | `terminal.ts` |
| yaml | 2.6 | Rule and front-matter parsing | `rules.ts`, `openwiki.ts` |
| ignore | 6.0 | `.gitignore` semantics without git | `indexer/tree.ts` |
| OpenWiki | 0.9.0 (CLI, run with Node ≥ 22.22) | Wikis, `link`, workspaces, MCP for agents | `openwiki.ts` |
| pi coding agent | 1.6.0 (CLI, Node ≥ 22.19) | AI agent over JSONL RPC | `pi.ts`, `src/pi/extension.ts` |
| @resvg/resvg-js | dev | Renders the app icon PNG from SVG | `scripts/copy-assets.mjs` |
| node:test | Node built-in | Unit tests | `tests/unit` |
| Playwright | `_electron` | End-to-end tests driving the real app | `tests/e2e` |
| electron-builder | dev | dmg / nsis / AppImage packaging | `package.json` `build` |

Not used: a bundler, a UI framework, a database, a network service. The renderer is plain ES modules.

| Monaco Editor 0.52 (MIT) | Read-only code viewer; vendored AMD build loaded lazily | `renderer/js/editor.ts`, `scripts/copy-assets.mjs` |
