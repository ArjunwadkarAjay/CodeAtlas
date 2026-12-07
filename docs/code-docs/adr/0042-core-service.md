# 0042 — One host-neutral core service for every shell

**Status:** accepted

**Context:** Code Atlas moves onto a Code OSS shell (ADR 0043) and gains a server (`codeatlas serve`), while the Electron app stays until the new shell reaches parity. All three must behave the same: same index, same findings, same rules, same agent permissions. The handlers lived inside `src/main/ipc.ts`, bound to `ipcMain`, Electron dialogs, `app.getPath` and the one window.

**Decision:**
- The handlers moved unchanged to `src/core/service.ts`. `createCore(host)` registers them in a table keyed by the `src/shared/ipc.ts` channel names and returns `invoke(channel, ...args)`, `channels()` and `dispose()`.
- The host (`HostEnv`) supplies settings, a `SecretStore`, the user data folder, version and packaged flag, `emit` for events, and optional dialogs, `openPath` and a `changed` callback. Hosts without dialogs get "cancelled".
- `src/main/ipc.ts` is now a thin Electron adapter: it builds the host from Electron and serves every channel over `ipcMain`.
- `src/core/options.ts` `syncOptions(settings)` is the one place settings become index and rule options, so every host syncs the same stored index with the same options (a different option set would make the hosts rebuild each other's index).

**Consequences:** a new feature is one channel in the core plus a client in each shell; parity can be checked by channel name. The Electron behaviour and its e2e suite are unchanged. `tests/unit/core.test.ts` runs the service with no Electron at all.
