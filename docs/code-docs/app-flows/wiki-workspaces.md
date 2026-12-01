# App flow — Wiki & Workspaces

OpenWiki CLI for wikis and workspaces; merged cross-repo graphs; accepted AI links.

Cockburn style, user-goal level. Short on purpose.

## Use case: Document repositories and work across them

- **Primary actor:** Developer
- **Scope:** Wiki view
- **Level:** User goal
- **Stakeholders and interests:** Developer wants docs and a cross-service picture
- **Preconditions:** Node ≥ 22.22 is available
- **Trigger:** Developer opens the OpenWiki view

**Main success scenario**

1. The developer generates each wiki (`openwiki --init`) in a terminal tab.
2. The developer links repositories (`openwiki link`).
3. The developer opens the workspace; the system merges the graphs.
4. The developer asks the AI for missing cross-repo links and accepts some.

**Extensions**

- 1a. Node is missing: the view says what to install.
- 4a. Accepted links are saved and drawn as `ai` edges next time.

**Postconditions:** The workspace graph is cached; AI links persist in `~/.codeatlas/links`.

**App logic:** `openwiki.ts` runs the CLI and reads its registry; `workspaces.ts` merges and applies AI links.

Requirements: [ears/wiki-workspaces.md](../ears/wiki-workspaces.md) · [terms](../terms.md)

## Use case: Write and keep the behaviour docs

- **Primary actor:** developer · **Scope:** Code Atlas (Docs view, AI chat) · **Level:** user goal
- **Stakeholders and interests:** developers want the business rules written down; assistants need them as context; reviewers want docs that match the code.
- **Screen / entry point:** Docs ▸ Wiki (Wiki brief, Behaviour docs, AI context files cards); Setup ▸ Docs wiki; palette "Write Behaviour Docs with AI", "Create Wiki Brief", "Update AI Context Files".
- **Preconditions:** a repository is open; for writing, the AI engine is set up.
- **Trigger:** the developer opens the repository, generates the wiki or asks for behaviour docs.

**Main success scenario**
1. The repository opens; `openwiki/INSTRUCTIONS.md` is written with the behaviour brief (no question; an existing brief is kept).
2. The developer presses Write behaviour docs with AI; an Agent chat writes `openwiki/behaviour/` (business, terms, C4 L1/L2, EARS, app flows) through the wiki lifecycle.
3. The checklist turns complete.
4. The developer presses Update AI context files; AGENTS.md gets the Code Atlas section.
5. Later an Agent run changes `web/lib/pricing.ts`; the chat lists the behaviour docs and wiki pages citing it; the developer presses Update them and the same chat updates them.

**Extensions**
- 1a. A brief exists: Create is replaced by Edit; Reset to default asks first.
- 2a. Parts are incomplete: Fill gaps sends only those parts.
- 5a. Wiki and behaviour docs is set to Update them: the chat updates them without asking (once per set of changes).

**Postconditions:** the brief, the behaviour docs and the AI context section are in the repository; docs that cite changed code are updated or listed.

**App logic:** `shared/behaviour.ts` (brief, `checkBehaviour`, `agentsBlock`, `upsertBlock`, `docsCiting`), `main/openwiki.ts` (`readBrief`, `writeBrief`, `behaviourStatus`, `aiContextStatus`, `writeAiContext`, `docsForChanges`), `main/ipc.ts` (after-run `wikiSync`), `renderer/js/wiki.ts` (cards), `renderer/js/ai.ts` (`writeBehaviourDocs`, `onWikiSync`, `BEHAVIOUR_CONTEXT`), `shared/prompts.ts`, `skills/codeatlas-behaviour/SKILL.md` · requirements WIKI-BEH1…6
