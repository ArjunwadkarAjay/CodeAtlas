# Security policy

## Supported versions

Security fixes go into the latest release.

## Reporting a vulnerability

Please do not open a public issue. Report it privately through GitHub:
**Security ▸ Report a vulnerability** on this repository. Include the version, your OS, the
steps to reproduce and what an attacker could do. You will get an answer within a week.

## How Code Atlas protects you

- The renderer is sandboxed (context isolation, no Node integration, a strict CSP); it talks to
  the main process only through a typed list of IPC channels.
- File access is limited to the folders you open. The editor writes only on Save, inside the
  opened folder, never into `.git`, and refuses to overwrite a file that changed on disk.
- AI tokens are stored with the OS keychain (Electron `safeStorage`) and passed to the agent
  only through its process environment — never on the command line, in logs, in the renderer
  or in a repository.
- External programs (git, ast-grep, the AI engines, test runners) run without a shell, with
  arguments as arrays. Test commands come from detection or Settings, never from AI output.
- Git runs with prompts disabled and uses your own credential helper or SSH agent; Code Atlas
  stores no git credentials.

See [`docs/code-docs/security-review.md`](docs/code-docs/security-review.md) for the review.
