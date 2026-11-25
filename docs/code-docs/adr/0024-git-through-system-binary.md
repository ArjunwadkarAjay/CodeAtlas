# ADR 0024 — Source control through the system git, without a shell
**Status:** accepted
**Context:** Users want VS Code-like git (status, stage, commit, branches, pull / push, diffs, history) without leaving the app, using their existing credentials.
**Decision:** `src/main/git.ts` spawns the system `git` with an argument array (no shell), paths after `--`, revisions and branch names validated (`check-ref-format`), and `GIT_TERMINAL_PROMPT=0` so a missing credential fails with a message instead of hanging. One IPC channel (`gitOp`) dispatches a fixed list of operations. Pull is fast-forward only; the first push sets the upstream. Blame, stash, conflict resolution, amend and tags are out of scope.
**Consequences:** Works with any credential helper or SSH agent the user has; nothing is stored by the app. The app depends on git being installed (the view says so when it is not). Output parsing relies on porcelain v2, which is stable across git versions.
