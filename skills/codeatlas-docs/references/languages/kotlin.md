# Documenting Kotlin

Covers: Kotlin (`.kt`, `.kts`).

## Standard

- [KDoc](https://kotlinlang.org/docs/kotlin-doc.html)

Follow the project's existing style if it already differs from the default below, and keep one style per file.

## Where it goes

A `/** … */` block above the declaration (above annotations). Markdown is supported; link with `[Name]`. File docs: a block above `package` with `@file:` annotations below it (or a README for the package).

## Template mapping

| Part (see `../doc-standard.md`) | How in this language |
| --- | --- |
| Summary | First paragraph, first sentence. |
| Purpose / How | Following Markdown paragraphs. |
| Inputs | `@param name description` (also `@property` for constructor properties). |
| Output | `@return description`. |
| Errors | `@throws ExceptionType when …`. |
| Side effects | Prose. |
| Example | `@sample` or a fenced code block. |
| Other | `@see`, `@since`, `@suppress`. |

## Examples

Function:

```kotlin
/**
 * Reserves stock for an order line.
 *
 * Holds [qty] units of [sku] until the hold expires so concurrent checkouts cannot
 * oversell. Checks free stock first, then records the hold with an expiry.
 *
 * @param sku product identifier, e.g. `"AB-1042"`
 * @param qty units to hold; a positive integer
 * @return the hold id, or `null` when there is not enough free stock
 * @throws IllegalArgumentException if [qty] is not positive
 */
fun reserve(sku: String, qty: Int): String? {
```

Type / data:

```kotlin
/**
 * A time-limited claim on stock for one order line.
 *
 * Created by [reserve]; ends when released or at [expiresAt].
 *
 * @property id unique hold id
 * @property expiresAt epoch milliseconds after which the hold no longer counts
 */
data class Hold(val id: String, val expiresAt: Long)
```

File / module / package:

```kotlin
/**
 * Stock holds for checkout: create, release and expire holds.
 * Used by the cart and checkout screens; depends on the inventory client.
 */
package com.example.stock
```

## Checks

Dokka (`dokkaHtml`), detekt `UndocumentedPublicClass/Function`. Code Atlas rule id: `docs-kotlin-declaration`.

Then run `atlas_doc_check` and `atlas_findings category=docs` and fix what they report.

## Pitfalls

- Constructor properties need `@property`, not `@param`, to appear on the property.
- A comment above an annotation is still attached; a comment between annotation and declaration is not.
- Use `[name]` links, not `{@link}`.
