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
