# Documenting C++

Covers: C++ (`.cpp`, `.cc`, `.cxx`, `.hpp`, `.hh`).

## Standard

- [Doxygen — documenting the code](https://www.doxygen.nl/manual/docblocks.html)

Follow the project's existing style if it already differs from the default below, and keep one style per file.

## Where it goes

`/** … */` or `///` above the declaration in the header; same commands as C plus `@tparam` for templates and `@throws`. File docs: `@file`; namespaces: `@namespace`.

## Template mapping

| Part (see `../doc-standard.md`) | How in this language |
| --- | --- |
| Summary | `@brief`. |
| Purpose / How | Description paragraph. |
| Inputs | `@param[in] name …`, `@tparam T …`. |
| Output | `@return …`. |
| Errors | `@throws ExceptionType when …`; mark `noexcept` in code. |
| Side effects | Description; ownership and lifetime of references and pointers. |
| Example | `@code{.cpp} … @endcode`. |
| Other | `@note`, `@see`, `@deprecated`, `@pre`, `@post`. |

## Examples

Function:

```cpp
/**
 * @brief Reserves stock for an order line.
 *
 * Holds @p qty units of @p sku until the hold expires so concurrent checkouts cannot
 * oversell. Checks free stock first, then records the hold with an expiry.
 *
 * @param[in] sku  Product identifier, e.g. "AB-1042".
 * @param[in] qty  Units to hold; must be > 0.
 * @return The hold id, or std::nullopt when there is not enough free stock.
 * @throws std::invalid_argument if @p qty is 0.
 * @note Writes one row to the holds table; thread-safe.
 */
std::optional<HoldId> reserve(std::string_view sku, unsigned qty);
```

Type / data:

```cpp
/**
 * @brief A time-limited claim on stock for one order line.
 *
 * Created by reserve(); ends when released or at @ref expiresAt.
 */
struct Hold {
    HoldId id;                              ///< Unique hold id.
    std::chrono::system_clock::time_point expiresAt; ///< After this the hold no longer counts.
};
```

File / module / package:

```cpp
/**
 * @file stock.hpp
 * @brief Stock holds for checkout: reserve, release and expire holds.
 *
 * Used by the cart and checkout code; depends on client.hpp for HTTP calls.
 */
```

## Checks

Doxygen (`WARN_IF_UNDOCUMENTED`), clang-tidy `readability-*`, clang `-Wdocumentation`. Code Atlas uses the generic documentation finding (`docs-missing`).

Then run `atlas_doc_check` and `atlas_findings category=docs` and fix what they report.

## Pitfalls

- Document in the header; keep implementation comments out of Doxygen blocks.
- State thread-safety and exception guarantees (basic/strong/nothrow).
- Use `///<` for trailing member docs.
