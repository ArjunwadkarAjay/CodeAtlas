# App flows — Remote sessions

## Use case: Run an agent on a server and apply its work
- **Actor:** developer with a server (build machine, cloud VM) that has the repository and the AI credentials
- **Goal:** the agent works on the server; the developer reviews and applies the result locally
- **Scope:** `codeatlas serve`, `codeatlas sessions`, the IDE's Remote Sessions view
- **Trigger:** the developer wants a change made without tying up their machine

### Main flow
1. On the server: `CODEATLAS_AI_TOKEN=… codeatlas serve --root repo` prints the URL and a one-time pairing token.
2. In the IDE: **Code Atlas: Attach Remote Session…** asks for the URL and the pairing token (hidden input); the server appears in Remote Sessions.
3. **Start Remote Task…**: the developer describes the change and picks Plan or Agent; the server adds a worktree at HEAD and runs the agent there.
4. The task shows its stage and note (e.g. *implement — 1 file(s) changed*).
5. **Review** opens the task's changes against this checkout in VS Code's multi-diff (a Plan task opens its proposal in the Proposals view).
6. **Apply** asks for confirmation, then applies the patch three-way; Source Control shows the changes.

### Alternative flows
- **CLI:** `codeatlas sessions attach <url>` (the pairing token from `CODEATLAS_PAIRING_TOKEN` or stdin), `sessions start "…" --mode auto`, `sessions list`, `sessions apply <task>`, `sessions revert <task>`.
- **The code moved on:** Apply reports that the patch does not apply and changes nothing.
- **Revert:** **Revert Remote Task** (or `sessions revert`) takes the patch back out; files and index are as before.
- **Reconnect:** the client renews its session token before it expires; an expired or revoked session asks to attach again.
- **Revoke:** the operator types `revoke <id>` on the server, or a client calls `DELETE /clients/:id`.
- **Clean up:** **Remove Remote Task** removes the task and its worktree.

**Postconditions:** only the developer's explicit Apply changes their checkout; the server's checkout is never edited.

**App logic:** `src/cli/serve.ts` (Auth, startServe, coreRunner), `src/cli/remote.ts` (RemoteClient, applyTask, revertTask), `src/main/git.ts` (worktreeAdd, worktreeRemove, diffBetween, applyPatch), `views/sessions.ts`; ADR 0047.
