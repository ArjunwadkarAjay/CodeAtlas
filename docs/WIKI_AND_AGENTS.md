# Wikis, workspaces and agents

Code Atlas keeps the **code graph** (ast-grep). Repository **wikis** use LangChain's
[OpenWiki](https://github.com/langchain-ai/openwiki) format and tools, but **the AI engine
you chose in Settings writes and reads them** — OpenWiki needs no model or key of its own.

| Concern | Owner | Where it lives |
| --- | --- | --- |
| Code graph, findings, link sites | Code Atlas (`codeatlas sync`) | `~/.cache/codeatlas/<repo hash>/index.json` (nothing written into the repo) |
| Repository wiki | the AI engine, through OpenWiki's tools | `<repo>/openwiki/` (committed) |
| Workspaces (which repos belong together) | Code Atlas, in OpenWiki's registry format | `~/.openwiki/wiki-workspaces.json` (or `$OPENWIKI_CONFIG_DIR`) |
| Merged, cross-linked workspace graph | Code Atlas | `~/.cache/codeatlas/workspaces/<workspace id>/index.json` |

## How the wiki works without the OpenWiki CLI

OpenWiki ships an MCP server (`openwiki mcp`) and an agent skill: the agent researches and
writes the pages, OpenWiki keeps run state, the page queue, claims, indexes and provenance.
For each AI session Code Atlas starts that server and offers its tools next to the `atlas_*`
tools, on every engine (built-in, pi CLI, Claude Code, Gemini CLI, OpenCode):

| Tools | Modes | What they do |
| --- | --- | --- |
| `openwiki_search`, `openwiki_read`, `openwiki_list_workspaces`, `openwiki_list_wikis` | all | search the wiki (or the workspace's wikis) and read sections |
| `openwiki_begin`, `openwiki_submit_plan`, `openwiki_next_page`, `openwiki_inspect_page_claims`, `openwiki_submit_page`, `openwiki_finish` | Auto | the resumable page-job lifecycle that generates or updates pages |

`root` is filled in with the repository. The skill (`skills/openwiki/SKILL.md`, vendored from
OpenWiki, MIT) is loaded by pi and readable by every engine through `atlas_guide "openwiki"`.

| Wiki view action | How it runs |
| --- | --- |
| Generate wiki / Update wiki | the AI engine in Auto mode, following the page-job lifecycle |
| Ask the wiki… | the AI engine: `openwiki_search` → `openwiki_read` → checked against the code |
| Browse as a site | `openwiki visualize` — the only action that runs the OpenWiki program |
| Link repositories… | in the app: name + at least two repositories that have a wiki (`openwiki/.last-update.json`) |
| Workspaces | open the merged graph · ⟳ rebuild · **use** (active workspace) · × remove — written by the app |

The OpenWiki program is still started in the background to serve its tools (and for Browse as a
site). It needs **Node.js 22.22 or newer**; Code Atlas uses an installed `openwiki`, else
`npx -y openwiki@0.9.0`. For CI/CD, `codeatlas wiki <args…>`, `codeatlas link` and
`codeatlas workspace use|current|clear` still forward to the OpenWiki CLI.

## Wiki ↔ graph

OpenWiki pages cite their sources in front matter (`sources: [{resource: repo://path}]`). For the selected node, the inspector shows a **Wiki** section listing every page that cites the node's file, or any file below a folder. Clicking a page opens it in the file viewer.

## Workspaces

1. Generate a wiki in each repository.
2. Open **Wiki ▾ → Link repositories…**, name the workspace (such as `Payments`) and tick the repositories.
3. The view lists the workspace; opening it builds the merged Code Atlas graph:
   - each member repo is synced if it has no index yet;
   - the repos are merged into one graph;
   - cross-repo HTTP, topic and package links are found with the ast-grep link rules (unique matches only; ambiguous ones are listed, not drawn).

Search scope in the CLI and MCP follows OpenWiki's rules:

- a repo in no workspace searches itself;
- a repo in one workspace searches that workspace;
- a repo in several workspaces uses its active workspace (**use** in the Wiki view), otherwise the result is `workspace_required`.

## For agents

- **OpenWiki's MCP server** (`openwiki mcp`; in Code Atlas sessions it is started for you) provides `openwiki_search`, `openwiki_read`, `openwiki_list_workspaces` and `openwiki_list_wikis`.
- **Code Atlas MCP** (`codeatlas mcp`, stdio; `codeatlas mcp --http` for Streamable HTTP) serves one catalogue:
  - every tool the built-in agent has (`atlas_search`, `atlas_read`, `atlas_impact`, `atlas_findings`, `atlas_grep`,
    `atlas_propose`, `atlas_tests`, `atlas_guide`, …). `--mode plan` (the default) is read-only and changes go into
    proposals; `--mode auto` adds `atlas_rewrite`. Paths outside the repository are refused.
  - the skills, rule packs and proposal schema as resources (`codeatlas://skills/codeatlas/SKILL.md`, …), and each
    skill as a prompt.
  - Over HTTP every request sends `Authorization: Bearer <token>`: `CODEATLAS_MCP_TOKEN`, or a token generated once
    and kept in the user cache (`~/.cache/codeatlas/mcp-token`, owner-only). The token never goes in a URL.
  - In Code Atlas on Code OSS, VS Code's own MCP clients get this server automatically (setting `codeatlas.mcpMode`).
- The older read-only tools stay in the same catalogue:
  - `codeatlas_search`, `codeatlas_read` and `codeatlas_impact` for the graph;
  - `codeatlas_pattern_search`, `codeatlas_rule_search`, `codeatlas_test_rule` and `codeatlas_syntax_tree` for ast-grep;
  - `codeatlas_findings`, which includes missing-docs findings;
  - `codeatlas_list_workspaces`;
  - `codeatlas_wiki`, which maps a node to the OpenWiki pages that document it.
