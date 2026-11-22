# Folder and package docs

Every folder that holds files gets a short doc inside the codebase, so people and tools see what it is when they hover or open it.

## Where it goes
1. `README.md` in the folder (works everywhere), **or** the language-native package doc when the folder is a package:
   - Go: package comment in `doc.go` (`// Package x ...`)
   - Java: `package-info.java` (Javadoc on the package)
   - Python: module docstring in `__init__.py`
   - Rust: `//!` at the top of `mod.rs` / `lib.rs`
   - TS/JS: header comment in `index.ts` plus a README for non-package folders
   - Elixir: `@moduledoc` on the main module; Haskell: module header; Scala: `package.scala`
2. Prefer one source. If a README exists and the package doc is only one line, keep the README as the long form.

## Template (README)
```markdown
# <folder name> — <one-line purpose>

<Why it exists and what it owns, 1–2 sentences.>

## What is here
| Path | Role |
| --- | --- |
| `file.ts` | one line |
| `sub/` | one line |

## How it works
<1–3 lines: the flow or the main idea.>

## Public API / entry points
- `symbol` — one line

## Depends on / used by
- depends on: `../other/`, external service X
- used by: `../app/`

## Run and test
`<command>`
```

## Rules
- Describe what is true now; read the folder's files (and `atlas_read` on them) before writing.
- Keep it under ~40 lines; link to deeper docs instead of copying them.
- Update it when files are added, removed or change role (the docs check reports changed code, not folders: review the table).
- Never document generated, vendored or ignored folders.
