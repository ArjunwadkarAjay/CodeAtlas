# ide/parity — every Electron feature, accounted for in the IDE

The Electron app is retired only when every one of its features has a home in the Code OSS shell (ADR 0043).

| File | Purpose |
| --- | --- |
| `electron-commands.json` | Snapshot of every command in the Electron app's registry. The e2e spec "Parity snapshot" fails when the live registry differs; `CODEATLAS_UPDATE_PARITY=1 npm run test:e2e` rewrites it |

Next: `parity.json` maps each command, IPC channel, EARS row, e2e spec, agent tool, setting and string to an IDE id, a native VS Code replacement, or a reason it is dropped; `tests/unit/parity.test.ts` fails on any gap.

## Depends on / used by
Written by `tests/e2e/app.e2e.ts`; used by the parity check.
