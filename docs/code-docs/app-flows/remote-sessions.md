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

## Use case: A labelled ticket becomes a task to review
- **Actor:** a team member labelling a ticket; the developer who reviews it
- **Goal:** tickets ready for an agent get a proposal (or a patch) on the server, reviewed before anything changes
- **Scope:** `codeatlas serve --webhooks`, GitHub / Linear / Jira webhooks, the Remote Sessions view
- **Trigger:** the `codeatlas` label is added to a ticket (or a collaborator comments the keyword on GitHub)

### Main flow
1. The operator writes `~/.config/codeatlas/serve/serve.yml` (`webhooks: { github: { labels: [codeatlas] } }`), sets `CODEATLAS_GITHUB_WEBHOOK_SECRET` and runs `codeatlas serve --webhooks` behind https.
2. In the provider, a webhook points at `https://<server>/hooks/github` with the same secret.
3. A team member adds the label; the server checks the signature and the delivery id, reads the ticket and starts a Plan task in a worktree with the ticket as untrusted text.
4. The Remote Sessions view shows the task with a bell, its ticket reference and "from a webhook (untrusted ticket text)", counted in the badge.
5. The developer opens the proposal (or, for an Agent task, Review), then applies it or removes the task, and **Mark Remote Task as Reviewed** clears the flag.

### Alternative flows
- **Bad signature, replay, other events:** 401, 409, or 200 `ignored` with the reason; nothing starts.
- **Too many tickets:** past `maxTasksPerHour`, deliveries are refused with 429.
- **Secret not set:** the provider's route answers 404 and the server says which variable to set when it starts.

**Postconditions:** nothing is pushed or applied by the server; ticket text never chooses the mode, commands or tests.

**App logic:** `src/cli/hooks.ts` (signatureMatches, ReplayGuard, ticketOf, ticketPrompt, webhookRoutes), `src/cli/serve.ts` (startTask, routes), `src/cli/sessions-cli.ts` (runServe); ADR 0048.
