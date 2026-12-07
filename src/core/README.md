# core — the host-neutral Code Atlas service

Every feature of the app as one table of channels, so the Electron app, the Code OSS extension and `codeatlas serve` behave the same.

## What is here
| File | Purpose |
| --- | --- |
| `service.ts` | `createCore(host)`: registers every channel of `src/shared/ipc.ts` (index, files, proposals, rules, design, git, AI, wiki, tests, terminals, settings) and returns `invoke` / `channels` / `dispose` |
| `options.ts` | `syncOptions(settings)`: the index and rule options every host passes to the store |

## How it works
A host (`HostEnv`) supplies settings, a secret store, the user data folder, an event sink and optional dialogs. Handlers validate input, keep file access inside opened repositories and plan test commands themselves. Events (`index:progress`, `ai:event`, …) go to `host.emit`.

## Public API
`createCore(host): CoreService`, `HostEnv`, `SecretStore`, `DialogOptions`, `syncOptions`, `visibility`.

## Depends on / used by
Depends on `src/main/*` engine modules and `src/shared/*`. Used by `src/main/ipc.ts` (Electron), `ide/extensions/codeatlas` (Code OSS) and `src/cli/serve.ts`.

## Run and test
`npm test` runs `tests/unit/core.test.ts` (the service without Electron, on a temp copy of the sample project).
