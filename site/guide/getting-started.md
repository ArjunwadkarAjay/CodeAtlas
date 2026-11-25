# Getting started

## Install

Download the installer for your system from the
[releases page](https://github.com/ArjunwadkarAjay/CodeAtlas/releases):

| System | File |
| --- | --- |
| macOS (Apple silicon or Intel) | `Code Atlas-<version>-mac-arm64.dmg` / `-x64.dmg` |
| Windows | `Code Atlas-<version>-win-x64.exe` |
| Linux | `Code Atlas-<version>-linux-x86_64.AppImage` |

::: tip Unsigned builds
Until signing is set up, macOS asks you to confirm the first launch (right-click the app ▸
**Open**) and Windows SmartScreen shows **More info ▸ Run anyway**.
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
