# Wikis, workspaces and agents

Code Atlas keeps the **code graph** (ast-grep). For repository **wikis** and
**workspaces of linked repositories**, it runs LangChain's
[OpenWiki](https://github.com/langchain-ai/openwiki) CLI itself rather than
reimplementing it.

| Concern | Owner | Where it lives |
| --- | --- | --- |
| Code graph, findings, link sites | Code Atlas (`codeatlas sync`) | `~/.cache/codeatlas/<repo hash>/index.json` (nothing written into the repo) |
| Repository wiki | OpenWiki (`openwiki --init` / `--update`) | `<repo>/openwiki/` (committed) |
| Workspaces (which repos belong together) | OpenWiki (`openwiki link`) | `~/.openwiki/wiki-workspaces.json` (or `$OPENWIKI_CONFIG_DIR`) |
| Merged, cross-linked workspace graph | Code Atlas | `~/.cache/codeatlas/workspaces/<workspace id>/index.json` |

## Running OpenWiki

OpenWiki needs **Node.js 22.22 or newer** on `PATH`; `CODEATLAS_NODE=/path/to/node` overrides which Node is used. Code Atlas then runs the first of these that is available:

1. an `openwiki` package installed next to the app;
2. `openwiki` on `PATH` (`npm i -g openwiki`);
3. `npx -y openwiki@0.9.0`, which downloads once and is cached by npm.

It is not bundled because it is about 330 MB of dependencies.

In the app, the **Wiki ▾** toolbar menu (and the *Wiki* menu bar entry) offers these commands. Interactive ones run in a terminal tab of the dock, so OpenWiki's own prompts and TUI work:

| Action | Command |
| --- | --- |
| Generate wiki | `openwiki --init` in the open repository |
| Update wiki | `openwiki --update` |
| Ask the wiki | `openwiki`, the interactive chat |
| Visualize | `openwiki visualize` |
| Link repositories… | `openwiki link`, OpenWiki's workspace manager, started in the parent folder of the open repository |
| Workspaces | Open the merged code graph · ⟳ rebuild it · **use**, which runs `openwiki workspace use <name>` for this repository |
| Agent integration | `openwiki integrations install <host>` |

From the terminal, `codeatlas wiki <args…>`, `codeatlas link` and `codeatlas workspace use|current|clear` forward to the same CLI.

## AI provider and token

Open **Settings → AI provider**. These settings are shared by OpenWiki and the pi agent.

- **Provider:** one of OpenWiki's provider ids (OpenAI, Anthropic, Gemini, OpenRouter, OpenAI-compatible, Mistral, …). Leave it on *OpenWiki's own configuration* to keep using `~/.openwiki/.env`.
- **Model id and base URL:** both optional. A base URL is required for OpenAI-compatible gateways such as LiteLLM, Ollama or LM Studio.
- **API token:**
  - It is encrypted with Electron `safeStorage` (the OS keychain, DPAPI or libsecret) and stored in the app's user-data folder.
  - On Linux without a keyring, Code Atlas refuses to store the token rather than keep it in an obfuscated form.
  - The token is never sent to the renderer, never written to a repository and never put on a command line.
  - It is injected only into the environment of the child process, as `OPENWIKI_PROVIDER`, `OPENWIKI_MODEL_ID`, `<PROVIDER>_API_KEY` and `<PROVIDER>_BASE_URL`. Terminal output is redacted.
  - `OPENWIKI_TELEMETRY_DISABLED=1` is always set.

## Wiki ↔ graph

OpenWiki pages cite their sources in front matter (`sources: [{resource: repo://path}]`). For the selected node, the inspector shows a **Wiki** section listing every page that cites the node's file, or any file below a folder. Clicking a page opens it in the file viewer.

## Workspaces

1. Generate a wiki in each repository.
2. Open **Wiki ▾ → Link repositories…** and create a workspace such as `Payments` in OpenWiki's manager.
3. Close the manager. The menu lists the workspace, and opening it builds the merged Code Atlas graph:
   - each member repo is synced if it has no index yet;
   - the repos are merged into one graph;
   - cross-repo HTTP, topic and package links are found with the ast-grep link rules (unique matches only; ambiguous ones are listed, not drawn).

Search scope in the CLI and MCP follows OpenWiki's rules:

- a repo in no workspace searches itself;
- a repo in one workspace searches that workspace;
- a repo in several workspaces uses its active workspace (`openwiki workspace use`), otherwise the result is `workspace_required`.

## For agents

- **OpenWiki's MCP server** (`openwiki mcp`, installed with `openwiki integrations install <host>`) provides `openwiki_search`, `openwiki_read`, `openwiki_list_workspaces` and `openwiki_list_wikis`.
- **Code Atlas MCP** (`codeatlas mcp`) provides:
  - `codeatlas_search`, `codeatlas_read` and `codeatlas_impact` for the graph;
  - `codeatlas_pattern_search`, `codeatlas_rule_search`, `codeatlas_test_rule` and `codeatlas_syntax_tree` for ast-grep;
  - `codeatlas_findings`, which includes missing-docs findings;
  - `codeatlas_list_workspaces`;
  - `codeatlas_wiki`, which maps a node to the OpenWiki pages that document it.
