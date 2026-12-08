# Code Atlas IDE (Code OSS)

Code Atlas also runs as an IDE built on **Code OSS 1.149** — the open-source core of VS Code — with VS Code's own UI: the activity bar, tree views, Problems, Test Explorer, Source Control, the integrated terminal, Settings and the **native chat view**, where `@codeatlas` is the default agent (GitHub Copilot is removed). Only the graph views, Code Search and Flow are drawn in webviews, in the theme's colours. Extensions come from Open VSX.

The engine is the same as the desktop app's — ast-grep indexing, findings, rules (`codeatlas/rules/`, `codeatlas/rules.yml`), design, proposals, the docs check and the pi / ACP agents — so both share one index.

## Build and run
```bash
npm run ide:fetch      # the pinned Code OSS tag into ide/.upstream
npm run ide:prepare    # overlay, patches, the Code Atlas extension and engine
npm run ide:build
npm run ide:web -- --folder /path/to/repo    # open http://127.0.0.1:8080
```
On a remote machine, run `ide:web` there with `--host` and open the printed URL; the connection token is read from a file, never from the command line. Desktop development builds run `ide/.upstream/scripts/code.sh`.

## Where things are
| In the desktop app | In the IDE |
| --- | --- |
| Graph, Canvas, Wheel, Districts | "Code Atlas: Show Graph" (an editor tab) and its view bar |
| Findings, Rules, Design, Tests, Docs, Code Search, Proposals | activity bar views; findings are also in Problems and as squiggles with quick fixes |
| AI tab | VS Code's chat: Ask plans a proposal, Edit / Agent changes files; `/propose`, `/agent`, `/fix`, `/docs`, `/tests`, `/design`, `/find`, `/wiki` |
| Document / Fix / Write tests with AI | the same commands (editor context menu, view title bars, palette): they open the chat with the request |
| Flow | the Flow view (one row per chat, with a badge for the chats waiting for you) |
| Settings ▸ AI assistant | "Code Atlas: AI Assistant: Engine, Provider and Token…" (the key goes to VS Code's secret storage) |
| Editor, Source control, Terminal | VS Code's own |

## Remote sessions and webhooks
`codeatlas serve` runs agents on a server, each task in its own git worktree; the IDE's **Remote Sessions** view (or `codeatlas sessions`) attaches with a one-time pairing token, reviews a task's changes in the multi-diff, and applies or reverts them. With `--webhooks`, a GitHub, Linear or Jira ticket labelled `codeatlas` starts a Plan task flagged **needs review** — deliveries must be signed, ticket text is treated as untrusted, and nothing is pushed or applied without you. See [CLI and MCP](/reference/cli).

## Parity
Every command, setting, requirement and end-to-end check of the desktop app is mapped to the IDE in `ide/PARITY.md` (an IDE contribution, a native VS Code feature, or dropped with a reason); the IDE's own browser end-to-end suite (`npm run ide:test`) proves each migrated workflow.
