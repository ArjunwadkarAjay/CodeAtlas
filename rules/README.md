# rules

Bundled ast-grep rules, loaded by the indexer and the rule scan.

| Folder | What it holds |
| --- | --- |
| `lang/` | Language packs: how symbols, references, imports and base types are found per language |
| `docs/` | Missing-documentation rules (TypeScript/JavaScript, Python, Go, Java, Kotlin, C#, Rust) |
| `links/` | HTTP route/client and message producer/consumer rules for cross-project links |
| `design/` | Design smell rules (TypeScript, Python, Go / Java), some tagged with CWE / ISO 5055 |
| `standards/<pack>/` | Standards packs, off by default (`enable: [<pack>]` in a project's `codeatlas/rules.yml`): `security/` is vendored from ast-grep-essentials (Apache-2.0, see its NOTICE) by `scripts/vendor-rules.mjs`, tagged with CWE and OWASP Top 10:2025 |

Project rules live in a repository's `codeatlas/rules/`. See `docs/RULES.md`.
