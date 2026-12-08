# ide/test

The browser end-to-end suite of Code Atlas on Code OSS (server-web, Chromium via Playwright).

| File | Purpose |
| --- | --- |
| `e2e.mjs` | One check per migrated workflow on a temporary git copy of `examples/sample-project` (never the original): branded boot without Copilot, index status, Findings + Problems, Rules, graph views and lenses, Inspector, Proposals (load, review, verify), Tests, Design, Docs, Code Search, native Source Control, Settings, the standards check, New Project Rule, chat (`@codeatlas` plan and agent with a fake LLM), Flow, AI actions, MCP, remote session (attach, start, review, apply) and a signed webhook that becomes a task flagged for review, and no page errors |
| `report.md` | The last run's results (generated) |
| `screenshots/` | One screenshot per check (generated, not committed) |

Run: `npm run ide:fetch && npm run ide:prepare && npm run ide:build`, then `npx tsc -p tsconfig.test.json && npm run ide:test` (`CODEATLAS_PI` set to the built-in agent's `cli.js`; `--keep` keeps the temporary folder, `--port` picks the ports). CI runs it in the `ide` job of `.github/workflows/ci.yml`.

Depends on: `ide/scripts/web.mjs`, `dist/node/cli/codeatlas.js` (serve), `dist/test/tests/fixtures/fake-llm.js`. Used by: CI, the parity map (`ide/parity/parity.json` "verifiedBy").
