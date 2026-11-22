# Documenting Haskell

Covers: Haskell (`.hs`).

## Standard

- [Haddock documentation](https://haskell-haddock.readthedocs.io/)

Follow the project's existing style if it already differs from the default below, and keep one style per file.

## Where it goes

`-- |` above a declaration documents it; `-- ^` after an argument or field documents that argument. Module docs: `-- |` block before `module` in the header. Markup: `'name'` for links, `@code@`.

## Template mapping

| Part (see `../doc-standard.md`) | How in this language |
| --- | --- |
| Summary | First paragraph after `-- |`. |
| Purpose / How | Following paragraphs. |
| Inputs | `-- ^ description` after each argument type in the signature. |
| Output | `-- ^` after the result type, or prose ("Returns …"). |
| Errors | Prose; mention `Maybe`/`Either` meaning. |
| Side effects | Prose (IO actions). |
| Example | `>>> expr` lines (doctest) or `@code@`. |
| Other | `{-# DEPRECATED name "use x" #-}`, `@since 1.2`. |

## Examples

Function:

```haskell
-- | Reserve stock for an order line.
--
-- Holds @qty@ units of @sku@ until the hold expires so concurrent checkouts cannot
-- oversell. Checks free stock first, then records the hold with an expiry.
--
-- >>> reserve "AB-1042" 2
-- Just (HoldId "h_91f")
reserve
  :: Sku      -- ^ Product identifier, e.g. @"AB-1042"@.
  -> Int      -- ^ Units to hold; positive.
  -> IO (Maybe HoldId)  -- ^ The hold id, or 'Nothing' when there is not enough free stock.
```

Type / data:

```haskell
-- | A time-limited claim on stock for one order line.
data Hold = Hold
  { holdId    :: HoldId  -- ^ Unique hold id.
  , expiresAt :: UTCTime -- ^ After this the hold no longer counts.
  }
```

File / module / package:

```haskell
-- |
-- Module      : Shop.Stock
-- Description : Stock holds for checkout: create, release and expire holds.
--
-- Used by the cart and checkout handlers; depends on "Shop.Inventory.Client".
module Shop.Stock (reserve, release) where
```

## Checks

`haddock --hyperlinked-source`, `cabal haddock`, `-Wmissing-export-lists`/`-haddock` GHC flag. Code Atlas uses the generic documentation finding (`docs-missing`).

Then run `atlas_doc_check` and `atlas_findings category=docs` and fix what they report.

## Pitfalls

- `-- |` must be directly above; `-- ^` goes after the thing it documents.
- Escape `\"` and `/` in Haddock markup.
- Export lists need docs for exported names.
