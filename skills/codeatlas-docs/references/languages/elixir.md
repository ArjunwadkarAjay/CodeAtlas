# Documenting Elixir

Covers: Elixir (`.ex`, `.exs`).

## Standard

- [Writing documentation (Elixir)](https://hexdocs.pm/elixir/writing-documentation.html)

Follow the project's existing style if it already differs from the default below, and keep one style per file.

## Where it goes

`@moduledoc """…"""` at the top of the module and `@doc """…"""` directly above each public `def` (before `@spec`). Markdown inside. Use `@doc false` for internal functions.

## Template mapping

| Part (see `../doc-standard.md`) | How in this language |
| --- | --- |
| Summary | First paragraph, one line. |
| Purpose / How | Following Markdown paragraphs. |
| Inputs | A `## Parameters` list, or prose; pair with `@spec`. |
| Output | `## Returns` or prose; `@spec` states the type. |
| Errors | `## Errors` / "Raises `ArgumentError` when …"; `{:error, reason}` shapes. |
| Side effects | Prose. |
| Example | `## Examples` with `iex>` doctest lines. |
| Other | `@deprecated "use X"`, `@since "1.2.0"`. |

## Examples

Function:

```elixir
@doc """
Reserves stock for an order line.

Holds `qty` units of `sku` until the hold expires so concurrent checkouts cannot
oversell. Checks free stock first, then records the hold with an expiry.

## Parameters

  * `sku` - product identifier, e.g. `"AB-1042"`
  * `qty` - units to hold; a positive integer

## Returns

`{:ok, hold_id}`, or `{:error, :no_stock}` when there is not enough free stock.

## Examples

    iex> Stock.reserve("AB-1042", 2)
    {:ok, "h_91f"}
"""
@spec reserve(String.t(), pos_integer()) :: {:ok, String.t()} | {:error, :no_stock}
def reserve(sku, qty)
```

Type / data:

```elixir
@moduledoc """
A time-limited claim on stock for one order line.

Created by `Stock.reserve/2`; ends when released or at `:expires_at`.
"""
defstruct [:id, :expires_at]
```

File / module / package:

```elixir
defmodule Shop.Stock do
  @moduledoc """
  Stock holds for checkout: create, release and expire holds.

  Used by the cart and checkout controllers; depends on `Shop.Inventory.Client`.
  """
```

## Checks

`mix docs` (ExDoc), `mix test` with `doctest`, Credo `Credo.Check.Readability.ModuleDoc`. Code Atlas uses the generic documentation finding (`docs-missing`).

Then run `atlas_doc_check` and `atlas_findings category=docs` and fix what they report.

## Pitfalls

- `@doc` must come before `@spec` and the function, with no blank clauses in between.
- Doctest output must match exactly.
- Document the first clause only; multi-clause functions share one `@doc`.
