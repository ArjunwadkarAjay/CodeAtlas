# Behaviour docs

The docs wiki explains the code. The **behaviour docs** explain what the system does, in the domain's words, for people and for the assistant. They live in the same wiki, under `openwiki/behaviour/`:

| File | What it holds |
| --- | --- |
| `business/<domain>.md` | Business rules (Rule · Detail · Where in code), invariants, calculations, edge cases |
| `terms.md` | **Domains** table for the whole project, then a **Terms (cross-repo)** table explaining the codebase's words |
| `c4-context.md` | C4 level 1 — system context: a Mermaid diagram and a short note |
| `c4-containers.md` | C4 level 2 — containers (apps, services, stores, queues): a Mermaid diagram and a note |
| `ears/<domain>.md` | Requirements in EARS form: ID · Pattern · Requirement · Verified by |
| `app-flows/<domain>.md` | Use cases in Cockburn's fully-dressed form: actor, scope, screen, preconditions, trigger, main success scenario, extensions, postconditions, app logic |
| `README.md` | The index |

## The wiki brief (OpenWiki's INSTRUCTIONS.md)

OpenWiki reads a brief you own, `openwiki/INSTRUCTIONS.md`, on every generate and update, and never rewrites it. Code Atlas's default brief asks the wiki to keep the behaviour docs. It is the default in **Settings ▸ Documentation ▸ Wiki brief**:

- It is written **without asking** when a repository opens (Settings ▸ Documentation ▸ *Keep AI context files up to date*) and on Generate wiki, never over an existing brief. **Docs ▸ Wiki ▸ Wiki brief ▸ Edit** opens it; **Reset to default** replaces an edited one (after asking).
- **Generate wiki** adds it first when a repository has none (it asks). An existing brief is never overwritten.
- Choose *OpenWiki default* to add no brief.

## Writing them

**Docs ▸ Wiki ▸ Behaviour docs** shows a checklist — business logic, terms, C4 level 1 and 2, requirements, app flows, every domain covered — with what is missing or incomplete:

- **Write behaviour docs with AI** — the assistant finds the domains from the code, its docs and READMEs and writes every file through the wiki.
- **Fill gaps** — only the parts that are not complete.

From the command line or CI:

```bash
codeatlas behaviour-check          # exit 1 when a part is missing or incomplete (--json)
```

Requirements written in `ears/` feed **Tests ▸ Suggested** ("requirements nothing verifies") and rule discovery.

## Kept in sync with the code

- Agent and Propose prompts ask the assistant to read the domain's behaviour docs before changing behaviour and to update them in the same change.
- After an Agent run, the chat lists the behaviour docs and wiki pages that cite the changed files, with **Update them** — or updates them right away (*Settings ▸ Documentation ▸ After the assistant edits code: wiki and behaviour docs*).
- **Check docs for my changes** lists them for uncommitted changes too.

## AI context files

**Docs ▸ Wiki ▸ AI context files ▸ Update AI context files** writes one section between `<!-- CODEATLAS:START -->` and `<!-- CODEATLAS:END -->` into `AGENTS.md` (created when missing) and into `CLAUDE.md`, `GEMINI.md` and `.github/copilot-instructions.md` when they exist. It tells any coding assistant where the behaviour docs are, to read them first, to update them, the wiki and the inline docs with behaviour changes, and to run the docs checks. The rest of each file — including OpenWiki's own block — is kept.

```bash
codeatlas ai-context            # show the section and which files have it
codeatlas ai-context --write    # write it
```
