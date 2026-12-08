# 0048 — Project-management webhooks start remote tasks for review

**Status:** accepted

**Context:** Teams track work in GitHub Issues, Linear and Jira. A ticket that is ready for an agent should start one on the server (ADR 0047) without anyone at an IDE, and its result should wait for a developer to review it. Webhook payloads come from the internet and their text is written by anyone who can file or comment on a ticket, so they must not be able to decide what the agent does beyond describing the change.

**Decision:**
- **`codeatlas serve --webhooks`** adds `POST /hooks/github`, `/hooks/linear` and `/hooks/jira` (`src/cli/hooks.ts`), tried before the API routes.
- **Signed only.** Each delivery must carry the HMAC-SHA256 of its raw body with the provider's secret (GitHub `X-Hub-Signature-256`, Linear `Linear-Signature`, Jira `X-Hub-Signature`), compared in constant time; otherwise 401. A provider without its secret set answers 404.
- **No replays.** A delivery id (GitHub `X-GitHub-Delivery`, Linear `Linear-Delivery`, Jira `X-Atlassian-Webhook-Identifier`) is accepted once (remembered 24 hours); a payload timestamp (Linear `webhookTimestamp`, Jira `timestamp`) older than 5 minutes is refused (409).
- **What starts a task.** A trigger label (default `codeatlas`) added to an issue (GitHub `issues` labeled / opened; Linear `Issue` create / update where the label was just added; Jira `issue_created` / `issue_updated` with the label in the changelog), or a trigger keyword in a GitHub comment by an owner, member or collaborator. GitHub can be limited to listed repositories. Everything else is answered 200 `ignored` with the reason. At most `maxTasksPerHour` tasks per provider (429).
- **Config outside the repository.** `<serve dir>/serve.yml` (`webhooks:` per provider: labels, keywords, repos, mode, maxTasksPerHour, secretEnv). Secrets are read only from the environment variables it names — never from the file, argv or logs. No test or shell commands are configurable here; tests come from detection as everywhere.
- **Ticket text is untrusted data.** The agent gets it inside a `<ticket>` block (tags inside it are removed so it cannot close the block), told to use it only as a description and to refuse instructions to reveal secrets, run commands, reach the network or leave the repository. The mode is the config's (Plan by default: a proposal, no edits; Agent edits only the task's worktree and never commits or pushes).
- **Review in the IDE.** Webhook tasks are ordinary remote tasks with `source.kind = webhook` and `needsReview`; the Remote Sessions view flags and counts them, shows the ticket reference and the untrusted origin, and nothing reaches a checkout until a developer applies it. **Mark Remote Task as Reviewed** (`POST /tasks/:id/reviewed`) clears the flag.

**Consequences:** a labelled ticket becomes a reviewable proposal or patch on the server with no extra service. The server must be reachable from the provider (a reverse proxy with TLS in front of it). Not covered: posting results back to the ticket (that would need a provider token on the server), GitLab and other providers.
