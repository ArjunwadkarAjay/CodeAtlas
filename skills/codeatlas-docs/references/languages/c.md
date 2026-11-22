# Documenting C

Covers: C (`.c`, `.h`).

## Standard

- [Doxygen — documenting the code](https://www.doxygen.nl/manual/docblocks.html)

Follow the project's existing style if it already differs from the default below, and keep one style per file.

## Where it goes

Put the doc in the **header** above the declaration (and above the definition for static functions): `/** … */` with Doxygen commands. File docs: `/** @file … */` at the top of each file.

## Template mapping

| Part (see `../doc-standard.md`) | How in this language |
| --- | --- |
| Summary | `@brief` one sentence. |
| Purpose / How | Description paragraph after the brief. |
| Inputs | `@param[in] name description` (`[out]`, `[in,out]`). |
| Output | `@return description` (list special values, e.g. `-1` on error). |
| Errors | `@retval value meaning` per code; mention `errno`. |
| Side effects | Description; ownership of pointers ("caller frees"). |
| Example | `@code … @endcode`. |
| Other | `@note`, `@warning`, `@see`, `@deprecated`. |

## Examples

Function:

```c
/**
 * @brief Reserve stock for an order line.
 *
 * Holds @p qty units of @p sku until the hold expires so concurrent checkouts cannot
 * oversell. Checks free stock first, then records the hold with an expiry.
 *
 * @param[in] sku  Product identifier, e.g. "AB-1042" (not NULL).
 * @param[in] qty  Units to hold; > 0.
 * @param[out] id  Receives the hold id (caller provides 32 bytes).
 * @retval 0   Reserved.
 * @retval -1  Not enough free stock, or invalid arguments (see errno).
 * @note Writes one row to the holds table.
 */
int stock_reserve(const char *sku, unsigned qty, char id[32]);
```

Type / data:

```c
/**
 * @brief A time-limited claim on stock for one order line.
 *
 * Created by stock_reserve(); ends when released or at @c expires_at.
 */
typedef struct hold {
    char id[32];       /**< Unique hold id. */
    time_t expires_at; /**< After this the hold no longer counts. */
} hold_t;
```

File / module / package:

```c
/**
 * @file stock.h
 * @brief Stock holds for checkout: reserve, release and expire holds.
 *
 * Used by the cart and checkout code; depends on client.h for HTTP calls.
 */
```

## Checks

Doxygen with `WARN_IF_UNDOCUMENTED = YES`, `EXTRACT_ALL = NO`; clang `-Wdocumentation`. Code Atlas uses the generic documentation finding (`docs-missing`).

Then run `atlas_doc_check` and `atlas_findings category=docs` and fix what they report.

## Pitfalls

- Document the header, not only the `.c` file.
- State ownership and lifetime of every pointer.
- Use `/**<` for trailing member docs.
