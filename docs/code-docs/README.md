# Code docs

The knowledge base for people and coding agents working on Code Atlas. Read it before changing code; update it with the change.

| File | What it holds |
| --- | --- |
| [terms.md](terms.md) | Domains table and glossary of terms used in the repo |
| [ears/](ears/) | One requirements table per domain (EARS) |
| [app-flows/](app-flows/) | One Cockburn-style use case file per domain: how the user works and how the app behaves |
| [techstack.md](techstack.md) | Technologies and versions |
| [architecture.md](architecture.md) | Processes, data flow, storage, security boundaries |
| [hld.md](hld.md) | Components and interactions (diagram), deployment |
| [lld.md](lld.md) | Module-level design |
| [adr/](adr/) | Architecture decision records |
| [review-2026-11.md](review-2026-11.md) | Integration review: how rules, inline docs, the docs check and the docs wiki connect, and what was fixed |
| [security-review.md](security-review.md) | Security checklist for a release |

Feature documentation for users lives in the parent folder: [WIKI_AND_AGENTS](../WIKI_AND_AGENTS.md), [AI_AGENT](../AI_AGENT.md), [RULES](../RULES.md), [PROPOSAL_FORMAT](../PROPOSAL_FORMAT.md).

## Keeping it in sync
- Behaviour change in a domain → update its `ears/<domain>.md` row(s) and `app-flows/<domain>.md`; keep the "Verified by" column true.
- New concept → add it to the Terms table in `terms.md`.
- New dependency or version → `techstack.md`.
- New process, storage location or boundary → `architecture.md` / `hld.md`; module detail → `lld.md`.
- Architectural decision (or reversing one) → a new numbered ADR in `adr/`; never rewrite an accepted ADR, supersede it.
- New domain → add it to the Domains table with its two files.
