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
| Playwright | `_electron`, Chromium | End-to-end tests driving the real app, and the IDE in the browser | `tests/e2e`, `ide/test` |
| electron-builder | dev | dmg + zip (arm64, x64) / nsis + zip / AppImage + tar.gz packaging, GitHub Releases (published with the installers that built and SHA256SUMS; a missing system is built and attached later by `release-missing.yml`, every 3 hours) | `package.json` `build`, `.github/workflows/release.yml` |
| Code OSS | 1.149.0 (MIT, fetched by `ide/scripts/fetch.mjs`; Node 24.22.3, pnpm 12.16) | The IDE shell: workbench, native chat view, server-web for the browser and remote (ADR 0043) | `ide/` |
| Open VSX | registry (config only) | Extension gallery of the Code OSS shell | `ide/product.overlay.json` |
| git | system binary | Source control view | `src/main/git.ts` |
| VitePress | 1.6.3 (site only) | Documentation site on GitHub Pages (published from `main`; `dev` builds only) | `site/`, `.github/workflows/pages.yml` |
| GitHub Actions | — | CI (Linux: typecheck, unit, rules:check, i18n, audit, e2e; macOS / Windows: typecheck, unit, rules:check, package smoke), release (the CI tests first, then installers on all three), Pages | `.github/workflows/` |

Not used: a bundler, a UI framework, a database, a network service. The renderer is plain ES modules. (The documentation site uses Vue through VitePress; the app does not.)

| Monaco Editor 0.52 (MIT) | Read-only code viewer; vendored AMD build loaded lazily | `renderer/js/editor.ts`, `scripts/copy-assets.mjs` |
