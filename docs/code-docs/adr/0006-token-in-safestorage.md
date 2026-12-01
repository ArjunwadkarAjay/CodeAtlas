# ADR 0006 — AI token in safeStorage, injected through the environment only
**Status:** accepted
**Context:** One token serves OpenWiki and pi; it must not leak.
**Decision:** Encrypt with Electron `safeStorage` (refuse when only obfuscation is available); keep it in main; inject only into child environments; redact output; never in argv, repos or the renderer.
**Consequences:** Linux without a keyring cannot store it (use OpenWiki's own config instead); the UI shows only "token saved".
