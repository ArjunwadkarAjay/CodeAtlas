# ide/patches — the only changes to upstream source

Numbered `git` patches applied to the Code OSS checkout by `prepare` with a three-way merge. The budget is five (checked by `tests/unit/ide-scripts.test.ts`); each file starts with a "Code Atlas patch NNNN" title and a "Why:" paragraph, then the diff. Patched lines carry a `Code Atlas patch NNNN` comment.

| Patch | Why |
| --- | --- |
| `0001-chat-no-copilot-setup` | No Copilot setup, sign-in or entitlement checks when `defaultChatAgent` has no entitlement URL |
| `0002-server-webview-endpoint` | Webviews served by this server on their own origin, never from vscode-cdn.net |
| `0003-chat-local-harness-default` | New chats use the local harness, so the Code Atlas participant answers |

To re-create one: edit the file in `ide/.upstream`, then write the header followed by `git diff HEAD -- <files>`. `npm run ide:upgrade -- <tag>` checks them against a newer tag.

## Depends on / used by
Applies to the checkout pinned in `ide/upstream.json`; used by `ide/scripts/prepare.mjs` and `upgrade.mjs`. Decision: ADR 0043.
