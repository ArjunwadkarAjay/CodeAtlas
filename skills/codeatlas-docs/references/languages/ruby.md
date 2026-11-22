# Documenting Ruby

Covers: Ruby (`.rb`, `.rake`).

## Standard

- [YARD](https://yardoc.org/)
- [RDoc](https://ruby.github.io/rdoc/)

Follow the project's existing style if it already differs from the default below, and keep one style per file.

## Where it goes

`#` comment lines directly above `def`, `class` or `module` (YARD tags start with `@`). File docs: a leading comment block (below the magic comments). Markdown in YARD.

## Template mapping

| Part (see `../doc-standard.md`) | How in this language |
| --- | --- |
| Summary | First line of the comment. |
| Purpose / How | Following paragraph. |
| Inputs | `@param name [Type] description`. |
| Output | `@return [Type] description`. |
| Errors | `@raise [ErrorClass] when …`. |
| Side effects | Prose or `@note`. |
| Example | `@example` with indented code. |
| Other | `@deprecated`, `@see`, `@since`, `@yield`. |

## Examples

Function:

```ruby
# Reserves stock for an order line.
#
# Holds +qty+ units of +sku+ until the hold expires so concurrent checkouts cannot
# oversell. Checks free stock first, then records the hold with an expiry.
#
# @param sku [String] product identifier, e.g. "AB-1042"
# @param qty [Integer] units to hold; positive
# @return [String, nil] the hold id, or nil when there is not enough free stock
# @raise [ArgumentError] if qty is not positive
# @note Writes one row to holds; calling it twice holds twice.
# @example
#   Stock.reserve("AB-1042", 2) #=> "h_91f"
def reserve(sku, qty)
```

Type / data:

```ruby
# A time-limited claim on stock for one order line.
#
# Created by {Stock.reserve}; ends when released or at +expires_at+.
class Hold
```

File / module / package:

```ruby
# Stock holds for checkout: create, release and expire holds.
#
# Used by the cart and checkout controllers; depends on Inventory::Client.
```

## Checks

`yard stats --list-undoc`, `yard doc`, RuboCop `Style/Documentation`. Code Atlas uses the generic documentation finding (`docs-missing`).

Then run `atlas_doc_check` and `atlas_findings category=docs` and fix what they report.

## Pitfalls

- A blank line between comment and `def` detaches the doc.
- Magic comments (`# frozen_string_literal: true`) are not docs.
- Use `@param` types in brackets.
