# ADR 0022 — Fixing findings one by one runs as a queue in one chat
**Status:** accepted
**Context:** Users want to fix a category of findings either all at once or one at a time with a separate, reviewable change per finding.
**Decision:** "Fix together" sends one prompt with the selection. "Fix one by one" runs a renderer-side queue bound to one chat: one Auto-mode turn per finding, waiting for that chat's `settled` event (so switching chats does not break it), then a re-index and a check whether the finding is still there (by rule, file and node or text, since lines move). A strip above the composer shows progress with Skip and Stop.
**Consequences:** The queue lives in the renderer and stops if the window closes. Each turn checkpoints separately, so each fix has its own diff and revert. A finding that moved to another node counts as fixed; one the agent declined counts as not fixed.
