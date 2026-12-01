# skills

Instructions the AI agent loads.

| Folder | What it covers |
| --- | --- |
| `codeatlas/` | Using the graph and tools: reading, impact, proposals, writing queries |
| `openwiki/` | Searching, reading and generating the repository wiki with OpenWiki's tools (vendored from OpenWiki, MIT) |
| `codeatlas-docs/` | Writing and maintaining docs: the house template and one reference per language (`references/languages/`) |
| `codeatlas-tests/` | Writing tests for business rules and coverage from the index, inline docs, the docs wiki and the requirements; setting up tests in a repository without any |

Passed to the agent by `src/main/pi.ts`. A unit test checks that every supported language has a reference.
