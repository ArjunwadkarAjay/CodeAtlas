# ide/extensions/codeatlas — the built-in Code Atlas extension

Code Atlas inside Code OSS. It runs in the workspace extension host (on the server in the browser), starts the engine through the core service (`src/core`, ADR 0042) from the copy that `prepare` puts in `core/`, and contributes Code Atlas to the native workbench.

| File | Purpose |
| --- | --- |
| `package.json` | Contributions: the default chat participant (`codeatlas.chat`), the Code Atlas model vendor, proposed APIs, configuration defaults |
| `src/extension.ts` | Activation: chat first, then the engine (errors go to the "Code Atlas" output channel) |
| `src/core-host.ts` | Builds the core's host from VS Code (settings mirror, SecretStorage token, dialogs, events) |
| `src/chat/participant.ts` | `@codeatlas` in VS Code's chat view |
| `src/chat/models.ts` | The Code Atlas model in the model picker (the configured engine) |

Built by `ide/scripts/build-extension.mjs` into `out/` (gitignored); `src/`, `tsconfig.json` and this README are not copied into the checkout.

## Depends on / used by
Depends on the engine copy (`core/`, made by prepare) and upstream's `vscode.d.ts` and proposed API files. Used by the Code OSS shell as a built-in extension.
