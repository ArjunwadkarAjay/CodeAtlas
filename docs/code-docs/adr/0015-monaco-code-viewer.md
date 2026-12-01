# ADR 0015 — Monaco for the code viewer, branded dev bundle
**Status:** accepted
**Context:** The file viewer used highlight.js (BSD-3, no folding, search or line reveal). Dev runs on macOS showed "Electron" in the Dock because the stock bundle was patched in place and LaunchServices cached its name.
**Decision:** The viewer is one read-only Monaco editor (MIT), vendored as its AMD build and loaded on first use; language comes from the file name, highlighted lines are decorations, the theme is built from the app's CSS variables. `npm start` runs a branded copy of Electron.app (own executable, name, identifier and icon) from `node_modules/.cache/codeatlas`. Custom dropdown popups open inside an open modal dialog.
**Consequences:** About 13 MB more in `dist/web`; find, folding, sticky scroll and Go to line come for free; tests assert through the editor API and decorations; the stock Electron bundle stays untouched.
