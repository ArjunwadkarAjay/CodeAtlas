---
name: codeatlas-docs
description: Write, fix and keep documentation in step with code. Use when symbols, files or folders lack docs, when code changes may make docs stale, or before finishing any code change. Follows the house doc standard with a per-language reference.
---

# Code docs

Every symbol (function, class, type), file and folder gets documentation in the house standard (`references/doc-standard.md`): summary, purpose, how (1-3 lines), inputs, output, errors, side effects, example. Folders use `references/folder-readme.md`.

## Workflow

1. Find gaps: `atlas_findings` with `category=docs`, and `atlas_doc_check` for changes made so far.
2. Read the symbol and what it relates to (`atlas_read`, graph relations). Never document behaviour you have not read.
3. Open only the matching language file in `references/languages/<language>.md` (typescript covers tsx and javascript; json, yaml, hcl, nix, sql, html, css, bash included).
4. Write the docs in that language's native format, filled from the standard's template. Keep it short and factual.
5. Re-run `atlas_doc_check` / `atlas_findings category=docs` and fix what remains.

## When you change code

- Update the docs in the same change.
- Before finishing run `atlas_doc_check`. Fix every `docs-required` item.
- For `no-logic-change` items (formatting, comments, local renames, small refactors) do not edit the docs. Say in your summary: "No docs change: no logical change, small refactor."
- Docs-only edits must never change behaviour or formatting of code.
- Never invent behaviour, parameters or errors. If unsure, read the code or say what is unknown.

## Folders

A folder's docs are its `README.md` (or the language's package doc: Go `doc.go`, Java `package-info.java`, Python `__init__.py` docstring, Rust `mod.rs`/`lib.rs` `//!`). Base it on the folder's real contents.
