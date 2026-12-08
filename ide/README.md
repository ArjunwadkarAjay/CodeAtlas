# ide — Code Atlas on Code OSS

The Code Atlas IDE built on Code OSS (the MIT source of VS Code). Upstream is fetched, never committed or hand-edited; everything Code Atlas adds lives here (ADR 0043).

## What is here
| Path | Purpose |
| --- | --- |
| `upstream.json` | The pinned Code OSS tag and commit, and the Node and pnpm versions it builds with |
| `product.overlay.json` | Top-level `product.json` keys Code Atlas replaces: names and ids, Open VSX gallery, `defaultChatAgent` → Code Atlas |
| `patches/` | Numbered upstream patches (budget 5); each starts with why it exists |
| `extensions/codeatlas/` | The built-in Code Atlas extension: chat participant, views, commands, graph webview |
| `parity/`, `PARITY.md` | Every Electron feature mapped to the IDE (`parity.json`), the command snapshot, and the generated report |
| `scripts/` | `fetch`, `prepare`, `build`, `web`, `upgrade`, `build-extension` |
| `test/` | The browser end-to-end suite (`e2e.mjs`) and its report |
| `.upstream/` | The fetched checkout (gitignored) |

## How it works
`prepare` resets the checkout, installs its dependencies, removes GitHub Copilot Chat (`extensions/copilot`), overlays `product.json` (and writes the same keys to `product.overrides.json`, which a development web client reads), applies the patches, and copies in the extension plus a copy of the engine (`dist/node`, `rules/`, `skills/`, `schema/`, with its own `npm install`). The engine is the same core service the Electron app uses (`src/core`, ADR 0042), so both share one index.

Patches (budget 5):
- `0001` no Copilot setup or sign-in (empty `entitlementUrl`).
- `0002` webviews served by this server on their own origin (`<hash>.localhost`; other hosts need a wildcard DNS name), never from vscode-cdn.net.
- `0003` new chats use the local harness, so `@codeatlas` answers (upstream otherwise starts them on the Copilot agent host).

`build` runs upstream's `gulp compile` (the fast build needs the removed Copilot folder). `web` starts server-web with upstream's test extensions disabled (`vscode-api-tests` registers a default chat participant); arguments after `--` go to the server (for example `--disable-workspace-trust`).

## Run and test
```bash
npm run ide:fetch                  # clone the pinned tag into ide/.upstream
npm run ide:prepare                # -- --target web: native modules for the server's Node (no Electron headers needed)
npm run ide:build                  # compile client, built-in extensions and Code Atlas
npm run ide:web -- --folder <repo> # browser: http://127.0.0.1:8080 (token in ~/.codeatlas/web-token)
npm run ide:upgrade -- 1.150.0     # check every patch against a newer tag; --write to pin it
npx tsc -p tsconfig.test.json && npm run ide:test   # browser e2e (fake LLMs, codeatlas serve) → ide/test/report.md
```
Desktop (development): after `ide:build`, run `ide/.upstream/scripts/code.sh` (needs the Electron headers from electronjs.org, so prepare without `--target web`).

Linux build prerequisites (as for VS Code): `build-essential g++ libx11-dev libxkbfile-dev libsecret-1-dev libkrb5-dev python-is-python3`.

## Upgrading upstream
1. `npm run ide:upgrade -- <tag>` lists each patch as ok or FAIL.
2. Fix failing patches against the new tag: in `ide/.upstream` at that tag, edit the file, then write the patch as its "Why" header followed by `git diff HEAD -- <files>` (prepare's three-way apply stages earlier patches, so diff against `HEAD`).
3. `npm run ide:upgrade -- <tag> --write`, delete `ide/.upstream`, then fetch, prepare, build and test.

## Depends on / used by
Depends on the root build (`dist/node`, `dist/web`) and `src/core`. Next: the browser e2e suite (`test/`, `npm run ide:test`) and its CI job.
