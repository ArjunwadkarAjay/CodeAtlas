# EARS — Remote sessions (`codeatlas serve`)

Agents running on a server in git worktrees, paired IDEs and CLIs reviewing and applying their work (ADR 0047), and tasks started by project-management webhooks (ADR 0048). New with the Code OSS shell: not part of the Electron app's parity map.

EARS patterns: **Ubiquitous** "The system shall …"; **Event-driven** "When …"; **State-driven** "While …"; **Unwanted** "If … then …"; **Optional** "Where …". Code: `src/cli/serve.ts`, `src/cli/remote.ts`, `src/cli/sessions-cli.ts`, `src/main/git.ts`, `ide/extensions/codeatlas/src/views/sessions.ts`.

| ID | EARS type | Requirement | Verified by |
| --- | --- | --- | --- |
| RMT-001 | Event-driven | When `codeatlas serve` starts, the system shall print its URL and a one-time pairing token valid for 10 minutes (another on "pair"), and serve the Code Atlas MCP server at /mcp behind the session tokens. | serve.test |
| RMT-002 | Event-driven | When a client sends a valid pairing token in the Authorization header, the system shall return a session token that expires after 12 hours; a used, expired or unknown pairing token shall be refused, and ten failed attempts shall void every open pairing token. | serve.test |
| RMT-003 | Unwanted behaviour | If a request carries no valid session token in the Authorization header (a token in the URL does not count), or comes from a non-local browser origin, then the system shall refuse it (401, 403). | serve.test |
| RMT-004 | Event-driven | When a client refreshes its session, the system shall issue a new token and refuse the old one; when a client or the operator revokes a client, its token shall stop working and it shall leave the client list. | serve.test |
| RMT-005 | Unwanted behaviour | If a server URL is plain http to another machine, or carries credentials or a query, then the client shall refuse to send it a token. | serve.test |
| RMT-006 | Event-driven | When a client starts a task, the system shall create a git worktree of the repository at HEAD outside the repository, index it and run the agent there in the chosen mode, never in the server's or the client's checkout. | remote-session.test; manual: CLI against `codeatlas serve` |
| RMT-007 | Event-driven | When a client asks for a task, the system shall return its session state (stage, note, waiting, changed files, tests, proposal), its patch against its base, and a Plan task's proposal. | remote-session.test |
| RMT-008 | Event-driven | When the developer applies a task, the client shall apply its patch to the checkout three-way after checking it, change nothing if any part does not apply, keep it outside the repository, and revert it on request (files and index as before). | remote-session.test |
| RMT-009 | Unwanted behaviour | If the agent is started for a folder that is not an opened repository or workspace, then the system shall refuse instead of running it elsewhere. | remote-session.test (worktrees are indexed first); manual |
| RMT-010 | Ubiquitous | The Remote Sessions view shall list each attached server's tasks with their mode, stage and note, flag the ones that need review, count them and the waiting ones in its badge, and offer Review (multi-diff against this checkout), Apply (after a confirmation), Revert, the proposal, Stop and Remove; session tokens shall be kept in SecretStorage only. | browser check (attach, start, review, apply); IDE e2e (P10) |
| RMT-011 | Ubiquitous | `codeatlas sessions` shall attach (pairing token from the environment or stdin, never argv), list, start, diff, apply, revert, stop, remove and detach, keeping remotes in an owner-only file. | manual: CLI against `codeatlas serve` |
