# ADR 0008 — Hide everything `.gitignore` matches, and dotfiles by default
**Status:** accepted
**Context:** Users saw ignored and tracked-but-ignored files, and dotfiles like `.gitignore`, which cluttered the graph.
**Decision:** Use `git check-ignore --no-index` on real paths (or the `ignore` package without git); hide dotfiles unless "Show hidden files" is on; the setting is part of the sync key.
**Consequences:** Cleaner graph; a committed-then-ignored file disappears; hidden config files need the toggle.
