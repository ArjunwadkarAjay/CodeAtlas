# Documenting Bash and shell

Covers: Bash (`.sh`, `.bash`, `.zsh`).

## Standard

- [Google Shell Style Guide — comments](https://google.github.io/styleguide/shellguide.html#s4-comments)
- [shdoc](https://github.com/reconquest/shdoc)

Follow the project's existing style if it already differs from the default below, and keep one style per file.

## Where it goes

A `#` comment block above each function (shdoc tags start with `@`). File docs: a header comment right after the shebang with the purpose, usage and requirements.

## Template mapping

| Part (see `../doc-standard.md`) | How in this language |
| --- | --- |
| Summary | `# @description` first line (or the first comment line). |
| Purpose / How | Following comment lines. |
| Inputs | `# @arg $1 string description` (and `@option`, environment variables under "Globals"). |
| Output | `# @stdout what it prints`, `# @exitcode 0 …`. |
| Errors | `# @exitcode 1 when …`, `# @stderr …`. |
| Side effects | `# Globals:` / "Writes files …". |
| Example | `# @example` with indented commands. |
| Other | `# @see`, `# @set`. |

## Examples

Function:

```bash
# @description Reserve stock for an order line.
#   Holds QTY units of SKU until the hold expires so concurrent checkouts cannot oversell.
# @arg $1 string Product identifier, e.g. AB-1042.
# @arg $2 int Units to hold; positive.
# @stdout The hold id.
# @exitcode 0 Reserved.
# @exitcode 1 Not enough free stock.
# @exitcode 2 Invalid arguments.
# @example
#   id=$(stock::reserve AB-1042 2)
stock::reserve() {
```

Type / data:

```bash
# Hold files live in $STOCK_DIR/holds/<id>; each file is the epoch-seconds expiry.
# (Shell has no types: document the data layout where it is defined.)
```

File / module / package:

```bash
#!/usr/bin/env bash
#
# stock.sh — create, release and expire stock holds for checkout.
#
# Usage: stock.sh reserve SKU QTY | release ID | expire
# Requires: bash 4+, curl, jq. Environment: STOCK_DIR (default ./holds).
```

## Checks

`shellcheck`, `shfmt`, `shdoc` to render. Code Atlas uses the generic documentation finding (`docs-missing`).

Then run `atlas_doc_check` and `atlas_findings category=docs` and fix what they report.

## Pitfalls

- Say what the function prints vs returns (stdout vs exit code).
- List every global variable read or written.
- Quote examples exactly as they should be run.
