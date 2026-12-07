# ide/parity — every Electron feature, accounted for in the IDE

The Electron app is retired only when every one of its features has a home in the Code OSS shell (ADR 0043).

| File | Purpose |
| --- | --- |
| `parity.json` | Every Electron item → `{ status: todo / ide / native / dropped, to, why, verifiedBy }`. `ide` names a Code Atlas contribution (checked against the extension's `package.json`), `native` the VS Code feature that replaces it, `dropped` needs a reason |
| `electron-commands.json` | Snapshot of every command in the Electron app's registry. The e2e spec "Parity snapshot" fails when the live registry differs; `CODEATLAS_UPDATE_PARITY=1 npm run test:e2e` rewrites it |

`node ide/scripts/parity.mjs --write` adds new items as todo and regenerates `ide/PARITY.md`; `tests/unit/parity.test.ts` fails when an item is unmapped, an `ide` entry names nothing the extension contributes, or the report is out of date. The Electron app is retired when no entry is todo.

## Depends on / used by
Written by `tests/e2e/app.e2e.ts`; used by the parity check.
