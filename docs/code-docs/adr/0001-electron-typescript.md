# ADR 0001 — Electron and TypeScript
**Status:** accepted
**Context:** The app must run local tools (parsers, terminals, git, CLIs), show a rich graph, and ship to macOS, Windows and Linux.
**Decision:** Electron with a sandboxed renderer and a typed preload bridge; all code in TypeScript; plain ES modules in the renderer, no framework or bundler.
**Consequences:** Full Node access in main; simple builds (`tsc` + copy); security depends on the IPC allow-list and CSP; bundle size is Electron's.
