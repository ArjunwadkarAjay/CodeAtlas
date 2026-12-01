# Security review — release 0.2.0

What was checked before the first public release, how, and the result. Re-run this list
for every release that adds an IPC channel, a child process or a write path.

| Area | Check | Result |
| --- | --- | --- |
| Renderer isolation | `BrowserWindow` uses `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`; navigation and new windows are blocked (external links open in the browser). | ✅ `src/main/main.ts` |
| Content Security Policy | `default-src 'self'; script-src 'self'; connect-src 'none'; object-src 'none'; base-uri 'none'`; inline styles only. Monaco and xterm are loaded from the app bundle. | ✅ `src/renderer/index.html` |
| IPC surface | Every channel is listed once in `src/shared/ipc.ts` and mirrored in the preload; handlers treat every argument as `unknown` and validate it. | ✅ |
| File reads | `readSource` / `listDir` resolve through `Roots.resolve`, which refuses paths outside the opened repositories. | ✅ `src/main/ipc.ts` |
| File writes | Only on an explicit user action: editor Save (`fileWrite`: inside the opened root, not `.git`, text ≤ 4 MB, refused on a hash mismatch unless the user chose Overwrite), rule and design.yml saves (`codeatlas/` of a project folder checked by `projectDir`), applying a rewrite, AI Auto mode (snapshots + revert). | ✅ |
| Project folder argument | Rules, design config and git calls take a project folder; `projectDir` accepts only the opened repository or a folder inside it. | ✅ |
| Child processes | git, ast-grep, the AI engines, test runners and the wiki site run with `spawn`/`execFile` and argument arrays — no shell. Git: paths after `--`, revisions and branch names validated, prompts disabled. | ✅ `src/main/git.ts`, `rules.ts`, `pi.ts`, `acp.ts`, `tests/runner.ts` |
| Test commands | Come from detection or Settings, never from proposals or AI output. | ✅ `src/main/tests/runner.ts` |
| AI token | Stored with `safeStorage`; given to the agent only in its environment; never in argv, logs (redacted), the renderer or a repository. | ✅ `src/main/secrets.ts`, `openwiki.ts` (`redact`) |
| AI tools | Plan and query sessions have no edit or shell tools; Auto mode edits are snapshotted and revertible; rule and design drafts are validated and written only after the user saves. | ✅ `src/main/pi.ts` (tool lists), `src/pi/extension.ts` |
| Untrusted repository content | Rule YAML and design.yml from a repository are parsed with `yaml` (no code execution); ast-grep runs them as patterns. A repository's `sgconfig.yml` may add rule folders inside it only. | ✅ |
| Dependencies | `npm audit --omit=dev --audit-level=high` runs in CI. At review time one moderate advisory (yaml, deeply nested documents → stack overflow) was fixed by upgrading. | ✅ CI |
| Updates and signing | No auto-update in this release. macOS / Windows signing and notarization use repository secrets in the release workflow; without them builds are unsigned and the release notes say so. | ⚠️ unsigned until secrets are set |

## Known limits

- A malicious repository can make indexing slow (very large or deeply nested files); limits on
  file size and tree size keep the app responsive but do not make it immune.
- The AI engines run with the user's own permissions in Auto mode; Code Atlas restricts their
  tools, but a local CLI engine (Claude Code, Gemini CLI, OpenCode) also enforces its own settings.
