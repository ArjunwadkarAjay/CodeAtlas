# Documenting Lua

Covers: Lua (`.lua`).

## Standard

- [LuaLS annotations](https://luals.github.io/wiki/annotations/)
- [LDoc](https://github.com/lunarmodules/LDoc)

Follow the project's existing style if it already differs from the default below, and keep one style per file.

## Where it goes

`---` line comments directly above the function/table (LuaLS annotations start with `---@`). File docs: a `---` block at the top of the file with `---@module` or `---@meta` for definition files.

## Template mapping

| Part (see `../doc-standard.md`) | How in this language |
| --- | --- |
| Summary | First `---` line. |
| Purpose / How | Following `---` lines. |
| Inputs | `---@param name type description`. |
| Output | `---@return type name description`. |
| Errors | Prose ("raises an error when …"); `---@return nil, string` for error-returning functions. |
| Side effects | Prose. |
| Example | `---@usage` or a fenced block in the description. |
| Other | `---@deprecated`, `---@class`, `---@field`. |

## Examples

Function:

```lua
--- Reserve stock for an order line.
---
--- Holds `qty` units of `sku` until the hold expires so concurrent checkouts cannot
--- oversell. Checks free stock first, then records the hold with an expiry.
---
---@param sku string Product identifier, e.g. "AB-1042".
---@param qty integer Units to hold; positive.
---@return string|nil id The hold id, or nil when there is not enough free stock.
---@return string? err Reason when nothing was reserved.
function M.reserve(sku, qty)
```

Type / data:

```lua
---@class Hold
---@field id string Unique hold id.
---@field expires_at integer Epoch seconds after which the hold no longer counts.
```

File / module / package:

```lua
---@module "stock"
--- Stock holds for checkout: create, release and expire holds.
--- Used by the cart and checkout scripts; depends on `inventory.client`.
```

## Checks

LuaLS diagnostics (`undefined-doc-param`, `missing-return`), `ldoc`. Code Atlas uses the generic documentation finding (`docs-missing`).

Then run `atlas_doc_check` and `atlas_findings category=docs` and fix what they report.

## Pitfalls

- Plain `--` comments are not parsed by LuaLS: use `---`.
- `---@param` names must match the function signature.
- Mark optional values with `?` (`string?`).
