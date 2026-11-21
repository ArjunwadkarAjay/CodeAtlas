# Agent wiki, sync and workspaces

Code Atlas keeps a **generated, deterministic wiki** of every repository next to the
code, so coding agents can find their way around without reading everything. The
design follows LangChain [OpenWiki](https://github.com/langchain-ai/openwiki): a
Markdown wiki for agents, kept fresh automatically, discoverable from `AGENTS.md`,
and searchable across linked repositories (workspaces). Unlike OpenWiki it uses no
LLM: every page is derived from the ast-index code graph (symbols, docstrings,
relations), so it is cheap to regenerate on every commit.

## Layout

```
<repo>/codeatlas/
  index.md            root index (okf_version 0.2, kinds/relations, page list)
  quickstart.md       where to start: most depended-on symbols, HTTP entry points, tests
  services.md         cross-project links: HTTP routes, message topics, package deps,
                      and ambiguous matches that were NOT linked
  code/<dir>.md       one page per directory: files, every symbol with signature,
                      docstring, repo://path#Lx-Ly citation, callers/callees, tests
  log.md              sync log (newest first)
  .page-manifest.json page → body hash + generated.at (unchanged pages are not rewritten)
  .last-update.json   refreshed on every check, even when nothing changed
  .gitignore          ignores .cache/ (the graph) and .state.json (fingerprint)
```

Each page has YAML front matter (`type`, `title`, `generated: {by, at}`, `status`,
`sources`). Pages link to each other with plain Markdown links and cite code as
`repo://path#Lstart-Lend`.

## Sync

```bash
codeatlas sync            # index + wiki + AGENTS.md pointer; no-op when unchanged
codeatlas sync --force    # full rebuild
codeatlas watch           # re-sync on file changes
```

The fingerprint is the git HEAD plus `git status` (or file mtimes without git),
excluding Code Atlas' own outputs. When it changed, `ast-index update` runs
incrementally and only pages whose content changed are rewritten. In the desktop
app, **Settings → Keep the open repository in sync** does the same while you work.

`examples/ci/codeatlas-sync.yml` is a GitHub Actions workflow that runs
`codeatlas sync` on push and opens a PR with the wiki changes.

## Agent discovery

`codeatlas sync` maintains a block in `AGENTS.md` (and in `CLAUDE.md` when that file
exists) between `<!-- CODEATLAS:START -->` and `<!-- CODEATLAS:END -->`; text outside
the block is never touched. Use `--agents never` to opt out.

## Workspaces (several repositories)

```bash
codeatlas link ~/dev/storefront ~/dev/inventory-svc --name shop   # or: codeatlas link ~/dev (finds the repos)
codeatlas workspace build shop      # merge + cross-link the repos' indexes, write the workspace wiki
codeatlas workspace use shop        # active workspace when a repo belongs to several
```

The registry lives in `~/.codeatlas/registry.json` (`$CODEATLAS_CONFIG_DIR` to
move it); the merged index and workspace wiki in `~/.codeatlas/workspaces/<name>/`.
Repos keep their own wiki, can be in several workspaces and need not share a parent.

Search scope (same rules as OpenWiki): a repo in no workspace searches itself; in
one workspace, the whole workspace; in several, the active one — otherwise the
command fails with `workspace_required`.

Opening a *folder* of separately built projects in the app (or `codeatlas sync` on
it) does the same automatically: each project is indexed with its own ast-index
root and the results are linked.

## Cross-project linking

| Link | Detected from | Created when |
|---|---|---|
| `http_calls` | `fetch`/axios/`requests`/`httpx`/`http.Get`/`RestTemplate`/WebClient calls → Express/Koa/Fastify/Hono, FastAPI/Flask, Django `path()`, Go `net/http`/gin/echo/chi, Spring, ASP.NET, Rails routes | exactly one route in another project matches method + path (placeholders and a gateway prefix allowed) |
| `messages` | `publish`/`produce`/`emit`/`send({topic})` → `subscribe`/`consume`/`@KafkaListener`/`@RabbitListener`… | exactly one consumer of the topic in another project |
| `depends_on` | `package.json`, `go.mod`, `pyproject.toml`, `requirements.txt`, `Cargo.toml`, `pom.xml` | the dependency name is another project's package name |
| `imports` | unresolved imports that start with another project's package name | as above; resolved to a file when possible |

Ambiguous matches are listed (inspector, `services.md`, `codeatlas read`) but never drawn.

## Querying

```bash
codeatlas search reserve stock          # symbols ranked by name, id, docstring, signature, route
codeatlas read web/lib/pricing.ts::quote
codeatlas impact roundCents --depth 3   # blast radius + tests to run
codeatlas mcp                           # MCP server over stdio
```

MCP tools: `codeatlas_search`, `codeatlas_read`, `codeatlas_impact`,
`codeatlas_list_workspaces`, `codeatlas_wiki`. Example client config:

```json
{ "mcpServers": { "codeatlas": { "command": "codeatlas", "args": ["mcp"] } } }
```
