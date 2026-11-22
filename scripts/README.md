# scripts

Build and install helpers run by npm; none of them is part of the shipped app.

| File | What it does |
| --- | --- |
| `copy-assets.mjs` | Copies the renderer assets to `dist/web` and renders the app icon (PNG) from the SVG |
| `rebuild-pty.mjs` | Makes the terminal's native module usable in Electron (prebuilds, exec bit, rebuild fallback) |
| `brand-electron.mjs` | macOS dev only: patches the Electron bundle's name and icon so the dock shows Code Atlas |

Run through `npm install` (postinstall), `npm run build` and `npm start`. They only touch `node_modules`, `dist` and `build`.
