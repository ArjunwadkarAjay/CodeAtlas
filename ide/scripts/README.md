# ide/scripts — build the Code OSS shell

Node scripts (no dependencies beyond Node) that fetch, prepare, build, run and upgrade Code Atlas on Code OSS. Every command runs without a shell; upstream builds with its own Node 24 and pnpm, downloaded into `~/.cache/codeatlas-ide` (ADR 0043).

| Script | What it does |
| --- | --- |
| `lib.mjs` | Shared paths (`IDE`, `ROOT`, `UP`, `PIN`), `run`, `log`, the Node 24 + pnpm tool environment, `copyDir` |
| `fetch.mjs` | Shallow-clones the pinned tag into `ide/.upstream` and checks the commit |
| `prepare.mjs` | Resets the checkout, installs dependencies, removes Copilot, overlays `product.json` / `product.overrides.json`, applies `ide/patches`, copies in the extension (localized by `l10n.mjs`, with the Codicon font for its webviews), the engine and the icons (`--target web` builds native modules for the server's Node) |
| `build.mjs` | `gulp compile` of the client and every built-in extension |
| `build-extension.mjs` | Compiles `ide/extensions/codeatlas` against upstream's `vscode.d.ts` |
| `web.mjs` | Starts server-web (connection token from a file, upstream's test extensions disabled) |
| `parity.mjs` | Collects every item of the Electron app (commands, channels, EARS rows, e2e specs, tools, settings, strings), checks `parity/parity.json`, and with `--write` adds new items as todo and regenerates `ide/PARITY.md` |
| `contributions.mjs` | Generates the extension's `codeatlas.*` settings from the engine's `AppSettings` (types, allowed values, defaults, doc comments) into its `package.json`; `--check` fails when they are out of date |
| `l10n.mjs` | Localizes the prepared extension from the app's i18n catalogs: `%key%` manifest placeholders with `package.nls.json` and `package.nls.<locale>.json`, and `l10n/bundle.l10n.<locale>.json` for runtime strings; `--report` prints the coverage per language |
| `upgrade.mjs` | Checks every patch against another tag; `--write` pins it |

## Depends on / used by
Depends on `ide/upstream.json`, `ide/product.overlay.json`, `ide/patches`, the root build (`dist/`). Used by the root `ide:*` npm scripts.
