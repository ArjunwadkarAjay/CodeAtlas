# src/preload

The only bridge between the sandboxed renderer and the main process.

| File | What it does |
| --- | --- |
| `preload.ts` | Exposes the typed `window.atlas` API; channel names mirror `src/shared/ipc.ts`; handlers are in `src/core/service.ts` |

Adding a channel means changing all three files together. The renderer gets no Node access.
