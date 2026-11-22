# ADR 0009 — Terminal backend chain
**Status:** accepted
**Context:** macOS `script(1)` fails with a socket as stdin ("tcgetattr/ioctl: Operation not supported on socket"); node-pty 1.0 needed a compiler.
**Decision:** node-pty ≥ 1.1 (N-API prebuilds), then a python3 `pty` bridge, then `script` on Linux only, then pipes; fall back on early failure; `CODEATLAS_TERM_BACKEND` forces one for tests.
**Consequences:** A real pty almost everywhere; python3 is the fallback dependency; only node-pty supports live resize.
