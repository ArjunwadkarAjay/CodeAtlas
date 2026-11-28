# AI agent (pi)

The **AI** tab runs the [pi coding agent](https://github.com/earendil-works/pi)
(`@earendil-works/pi-coding-agent`) in RPC mode, in the open repository, or for a
workspace graph in its first repository. Code Atlas loads its own pi extension and
skill, so the agent works through the same graph, ast-grep engine, findings and wiki
as the UI.

```
pi --mode rpc --no-session -e dist/node/pi/extension.js --skill skills/codeatlas \
   --tools <per mode> [--provider <p> --model <m>]
```

- **Runtime.** pi needs Node.js ≥ 22.19. Code Atlas runs the first of these that is
  available:
  1. the `CODEATLAS_PI=/path/to/cli.js` override;
  2. `pi` on `PATH`;
  3. a local package;
  4. `npx -y @earendil-works/pi-coding-agent@1.6.0`.
- **Model.** The provider, model and token come from **Settings → AI provider**, the
  same settings OpenWiki uses.
  - The token is passed only as the provider's API-key environment variable.
  - With an *OpenAI-compatible* provider, Code Atlas writes its own pi agent dir
    (`<userData>/ai/pi-agent/models.json`) with
    `apiKey: "$OPENAI_COMPATIBLE_API_KEY"`, so the key never lands on disk.
  - With no provider set, pi uses its own login and configuration.

## Engines

Settings ▸ AI assistant ▸ **Engine** picks what runs every AI feature:

| Engine | How it runs | Login |
| --- | --- | --- |
| Built-in assistant | bundled agent over JSON-lines RPC | provider + token in Settings |
| pi CLI | the bundled (or installed) pi with its own configuration | your pi login and models (`pi`, then `/login`) |
| Claude Code | `claude-agent-acp` (npx `@agentclientprotocol/claude-agent-acp` unless installed), using your installed `claude` | your Claude Code login (plan or API key) |
| Gemini CLI | `gemini --acp` | your Gemini CLI login (Google account or key) |
| OpenCode | `opencode acp` | the providers you signed in to in OpenCode |

CLI engines get the same tools as the built-in agent: the app starts an MCP server (`agent-mcp.js`)
for each session. Plan and code-search sessions are read-only (the app refuses edit and shell
permissions and file writes); Auto allows edits but never shell commands. Every change an engine
makes in Auto mode is snapshotted (writes through the app, and a git checkpoint around each turn for
direct writes), so the diff and revert work the same. Install the CLI and sign in once in a
terminal (`claude`, `gemini`, `opencode auth login`); Settings shows which are found.
`CODEATLAS_ACP_CLAUDE` / `_GEMINI` / `_OPENCODE` override an engine's command.

## Tools

| Tool | Mode | What it does |
| --- | --- | --- |
| `atlas_search` / `atlas_read` / `atlas_impact` | both | Graph search, node details and relations, blast radius with tests to run |
| `atlas_findings` | both | Rule findings, including missing docs (`category: "docs"`) |
| `atlas_grep` / `atlas_rule_search` / `atlas_test_rule` | both | ast-grep pattern search, YAML rules, rule lab and syntax tree |
| `atlas_wiki` | both | OpenWiki pages: search by words, read a page, or pages citing a file |
| `atlas_propose` | both | Submit a `codeatlas.proposal/v1` proposal, validated and drawn on the graph |
| `atlas_propose_links` | both | Submit cross-repo links for the open workspace |
| `openwiki_search`, `openwiki_read`, `openwiki_list_workspaces`, `openwiki_list_wikis` | all | OpenWiki's own wiki search and section reading (from its MCP server) |
| `openwiki_begin` … `openwiki_finish` | auto | OpenWiki's page-job lifecycle: generate or update the wiki |
| `atlas_guide` | both | The working guides (how to use the tools, the docs standard, language references) — how CLI engines get the skills |
| `atlas_design` | both | Architecture health: cycles, layer violations, coupling per folder, hotspots, design patterns (optionally for one folder) |
| `atlas_discover` | both | What fits this codebase: stack, calibrated health limits, conventions, rules the docs and wiki state (with file and line), commit conventions |
| `atlas_history` | both | Fix-like commits with their files and trimmed diffs, to find mistakes fixed more than once |
| `atlas_submit_rules` | Discover | Submit rules for Discover; each must flag its `examples.bad`, not its `examples.good`, run on the repository and not be noise |
| `atlas_doc_check` | both | Did the docs of every changed symbol change too? Verdicts: docs required, docs updated, no logical change (leave the docs alone) |
| `atlas_submit_query` | query session only | Submit a pattern or rule written from an English description; accepted only if it parses and runs |
| `atlas_run_tests` | auto | Run test files with the detected runner |
| `atlas_rewrite` | auto | Apply an ast-grep rewrite across files |
| `read`, `grep`, `find`, `ls` | both | pi built-ins |
| `edit`, `write` | auto | pi built-ins (snapshotted) |

There is no `bash` tool in either mode.

## Modes

The composer has two modes (internally `plan` and `auto`).

**Propose** is read-only: the assistant decides the change and finishes with `atlas_propose`.
Every change that changes code carries its exact code — a unified diff (preferred), the
`before` / `after` of a replacement, or the `after` of a new symbol.
1. The proposal appears in the proposal list and on the graph: added, changed and
   removed nodes and edges.
2. Review it change by change (accept or reject) in the inspector and the plan document.
3. **Apply** writes the accepted changes' code to the files **without the AI**: a dialog lists
   every file with its added / removed lines and a side-by-side diff, the changes whose code
   no longer matches (conflicts) and the changes without code. Nothing is written until you
   press Apply; every file is hash-checked first; **Undo** restores them. Changes without
   code (or that conflicted) can then go to the AI with **Implement the other N with AI**.
   **Implement with AI** is still there when you prefer the assistant to do all of it.

**Agent** edits files.
1. Before the first change to a file (`edit`, `write` or `atlas_rewrite`), the extension
   snapshots it.
2. When the run settles, the tab lists every changed file with its diff. You can
   **Revert** one file or **Revert all**.
3. The repository is re-indexed, and the files the agent touched stay highlighted on
   the graph.

## Chats

- **A chat per task.** Every AI task started from the app (fix findings, add docs, design
  review, fix as per standards, wiki work) opens its own chat, named after the task. A chat
  that is still running keeps running when you start another; the chat list shows which are
  busy, and any chat can be reopened and continued.
- **Findings in a chat** are grouped by rule, with the files and lines under each.
- **Standards after each Agent run.** The changed files are checked against the project's
  rules and design.yml; new findings show in that chat with *Fix as per standards* and
  *Ignore* (Settings ▸ Standards can fix them automatically or turn the check off).
- Chats are saved per repository and survive restarts; the model can be picked per chat.

## Documentation work

Docs rules (see [RULES.md](RULES.md)) flag symbols without documentation.
1. Select a node. The inspector's **Findings** list then offers **Document this** for
   the node itself and **Document missing (N)** for everything below it.
2. Either button sends those findings to the agent with the language's doc conventions,
   in the current mode: a proposal in Propose, direct edits in Agent.

**Add documentation.** A symbol, file or folder without docs shows **Add documentation** in
the Inspector (and the hover card says "click to add"). It runs in the Add-docs mode from
Settings ▸ Documentation: *Write it now* (Auto) or *Propose it first* (Plan). Folders get a
`README.md` (or the language's package doc). **Update documentation** appears when the docs
check found the docs stale. Palette commands: *Document Selected Symbol* (Mod+Alt+D),
*Document Missing Under Selection*, *Document Everything Missing…* (folders, then files,
then symbols, in batches, with a Stop button) and *Check Docs for Uncommitted Changes*.

**Docs stay in step.** The agent follows the `codeatlas-docs` skill
(`skills/codeatlas-docs/`: the house template and a reference per language). After an Auto
run settles, the app runs the docs check on the run's snapshots and shows a **Docs check**
card (Settings ▸ Documentation: *Check and tell me*, *Check and fix*, *Off*). Verdicts:
- **docs required**: new symbol without docs, or signature/logic changed and the doc did not;
- **docs updated**: the doc changed with the code;
- **no logical change**: formatting, comments or local renames only; no docs edit is needed.

The same engine serves `codeatlas docs-check [--base HEAD]`, the MCP tool
`codeatlas_docs_check` and uncommitted changes in the app. It is a heuristic: reordering
statements counts as a logic change, and files without a grammar are skipped.

**Describe a search in English.** Code search ▸ *Describe…* (or *Find Code by
Description…*) starts a short read-only session (no edit or shell tools). The agent tests a
query and submits it with `atlas_submit_query`; the editor is filled, an explanation and
the match count appear, and *Refine*, *Explain* and *Save as project rule…* follow.
Saving writes `codeatlas/rules/<id>.yml` only after you confirm.

**Design review.** The Design view and the palette offer *Explain Design of Selection*,
*Suggest Refactoring for Selection* (a proposal, each change naming the principle it applies)
and *Draft ADR for Selection*; all start from `atlas_design`.

## Cross-repo links

With a workspace graph open (Wiki ▾ → a workspace), **Suggest cross-repo links** gives
the agent:
- every link site (routes, HTTP clients, topic producers and consumers);
- the matches the rule linker refused as ambiguous;
- unresolved imports;
- the existing links.

The agent verifies candidates and submits them with `atlas_propose_links`, with evidence
on both sides.
1. You tick the links to keep.
2. They are saved to `~/.codeatlas/links/<workspace>.json`.
3. They are added as edges (`resolution: "ai"`) whenever that workspace graph loads, for
   both the app and the CLI and MCP. Rule-based links are never replaced.

## Testing

`tests/unit/pi.test.ts` and the e2e test drive the real pi CLI against a scripted fake
OpenAI-compatible model (`tests/fixtures/fake-llm.ts`). They cover Plan mode producing a
proposal and Auto mode producing an edit, a diff and a revert. Set
`CODEATLAS_PI=…/pi-coding-agent/dist/bundle/cli.js` (or put `pi` on `PATH`) to run them;
otherwise they are skipped.
