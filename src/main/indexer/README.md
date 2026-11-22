# src/main/indexer

Turns a folder into the Code Atlas index: files, folders, symbols, relations, findings and docs.

| File | What it does |
| --- | --- |
| `project.ts` | Indexes one project: lists files, parses with caching, resolves, builds, scans rules |
| `workspace.ts` | Folders of several projects: detects them and merges their indexes under repository nodes |
| `tree.ts` | Lists files and folders honouring `.gitignore` and hidden-file settings |
| `astgrep.ts`, `langs.ts` | Language packs: extract symbols, references, imports and base types per language |
| `resolve.ts` | Resolves references to symbols with a confidence tier |
| `build.ts` | Builds the normalized index from raw facts (nodes, edges, docs, folder docs) |
| `links.ts` | Cross-project links: HTTP routes and clients, message topics, packages |
| `attach.ts` | Attaches rule scan results and docs findings (symbols and folders) to the index |

Entry points: `indexProject` (project.ts) and `indexFolder` (workspace.ts). Depends on `../rules.ts` and `src/shared/`. Tested in `tests/unit` (astgrep, build, links, workspace).
