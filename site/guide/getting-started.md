# Getting started

## Install

Download the installer for your system from the
[releases page](https://github.com/ArjunwadkarAjay/CodeAtlas/releases):

| System | Installer | Archive |
| --- | --- | --- |
| macOS, Apple silicon | `CodeAtlas-<version>-mac-arm64.dmg` | `CodeAtlas-<version>-mac-arm64.zip` |
| macOS, Intel | `CodeAtlas-<version>-mac-x64.dmg` | `CodeAtlas-<version>-mac-x64.zip` |
| Windows | `CodeAtlas-<version>-win-x64.exe` | `CodeAtlas-<version>-win-x64.zip` |
| Linux | `CodeAtlas-<version>-linux-x86_64.AppImage` | `CodeAtlas-<version>-linux-x64.tar.gz` |

`SHA256SUMS.txt` on the same page lists the checksum of every file. If a system's row in the release
notes says *not built yet*, its installer is added automatically once a build machine is free (retried
every 3 hours); until then you can run Code Atlas from source
(below). The Linux files do not run on macOS or Windows (and the other way round).

::: tip Unsigned builds
Until signing is set up the apps are unsigned. On macOS, the first launch is blocked: open
**System Settings ▸ Privacy & Security** and choose **Open Anyway** for Code Atlas (on older
macOS, right-click the app ▸ **Open**). On Windows, SmartScreen shows **More info ▸ Run anyway**.
On Linux, make the AppImage executable (`chmod +x CodeAtlas-*.AppImage`).
:::

### From source

```bash
git clone https://github.com/ArjunwadkarAjay/CodeAtlas.git
cd CodeAtlas
npm install
npm start                    # or: npm start -- path/to/your/repo
```

Node.js 22 or newer and git are needed.

## Open a repository

Choose **Open Repository or Folder…** (Ctrl/Cmd+O) and pick a folder. Code Atlas indexes it
(nothing is written into the folder) and shows the top level of the graph. A folder that holds
several projects opens as one graph with links between the projects.

Try the bundled sample: `examples/sample-project` (a TypeScript web app with Python and Go
services) and the proposal `examples/proposal.json`.

## First steps

1. **Drill in.** Double-click a box to open it; Backspace goes up. Click a node to see its
   docs, relations, findings and source in the Inspector.
2. **Search.** Press `/` (or Ctrl/Cmd+K) for symbols, ids, docstrings and routes.
3. **Impact.** In the Inspector, run **Impact** to see what depends on a node and run the
   affected tests.
4. **Findings.** Open Findings (Ctrl/Cmd+Alt+3) for missing docs, design problems and your own
   rules.
5. **Command palette.** Ctrl/Cmd+Shift+P lists every command and setting.

## Set up the AI assistant

Open **Settings ▸ AI assistant**:

- **Built-in agent:** choose a provider (OpenAI, Anthropic, Gemini, OpenRouter, an
  OpenAI-compatible gateway, Ollama, …), a model and your API token. The token is stored with
  the OS keychain and given only to the agent process.
- **A local CLI:** Claude Code, Gemini CLI or OpenCode, using their own login — no key in
  Code Atlas.

Everything else (the graph, findings, design analysis, code search, the editor and git)
works without AI.

## Large repositories

Code Atlas times every indexing phase; the status bar shows the total and its tooltip the phases (slowest first). For a large repository:

- Files are parsed on several threads, and only changed files are parsed and checked by rules again.
- Vendored, generated and minified code (`node_modules/`, `vendor/`, `dist/`, `build/`, `*.min.js`, lockfiles…) is listed but not indexed. Change this in Settings ▸ Indexing ▸ *Shown but not indexed*; design.yml `ignore` is added.
- Documentation rules on *Auto* cover only the public API above 5,000 files.
- Opening a repository you indexed before draws its folders and files at once, then loads the symbols folder by folder (the one you open first) and attaches findings and the design report; nothing is re-indexed unless files, rules or settings changed.
- Changing only rules, `codeatlas/rules.yml` or design.yml re-runs the rules and the design analysis on the stored graph, without re-parsing.
- With auto-sync on, edits are picked up from file-watcher events without walking the tree again.
- The first time you open a repository, its folders and files show at once, then the graph, then findings and design.
- Teams can share the parse cache from CI, so each contributor parses only their own changes:

```bash
codeatlas cache export parse-cache.gz        # in CI, on main
codeatlas cache import parse-cache.gz        # locally, before opening the repository
```
