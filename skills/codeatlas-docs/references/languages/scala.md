# Documenting Scala

Covers: Scala (`.scala`, `.sc`).

## Standard

- [Scaladoc style guide](https://docs.scala-lang.org/style/scaladoc.html)

Follow the project's existing style if it already differs from the default below, and keep one style per file.

## Where it goes

`/** … */` above the definition (above annotations). Wiki-style markup; link with `[[Name]]`. Package docs in `package.scala` (`/** … */ package object x`).

## Template mapping

| Part (see `../doc-standard.md`) | How in this language |
| --- | --- |
| Summary | First sentence. |
| Purpose / How | Following paragraphs. |
| Inputs | `@param name description` (`@tparam T …`). |
| Output | `@return description`. |
| Errors | `@throws ExceptionType when …`. |
| Side effects | Description; `@note`. |
| Example | `@example` with a `{{{ … }}}` code block. |
| Other | `@see`, `@since`, `@deprecated`. |

## Examples

Function:

```scala
/** Reserves stock for an order line.
  *
  * Holds `qty` units of `sku` until the hold expires so concurrent checkouts cannot
  * oversell. Checks free stock first, then records the hold with an expiry.
  *
  * @param sku product identifier, e.g. "AB-1042"
  * @param qty units to hold; a positive integer
  * @return the hold id, or `None` when there is not enough free stock
  * @throws IllegalArgumentException if `qty` is not positive
  * @note writes one row to `holds`; calling it twice holds twice
  */
def reserve(sku: String, qty: Int): Option[HoldId]
```

Type / data:

```scala
/** A time-limited claim on stock for one order line.
  *
  * Created by [[reserve]]; ends when released or at `expiresAt`.
  *
  * @param id unique hold id
  * @param expiresAt epoch milliseconds after which the hold no longer counts
  */
final case class Hold(id: HoldId, expiresAt: Long)
```

File / module / package:

```scala
/** Stock holds for checkout: create, release and expire holds.
  *
  * Used by the cart and checkout services; depends on the inventory client.
  */
package object stock
```

## Checks

`scaladoc` (`sbt doc`), scalafix/Scalastyle `ScalaDocChecker`. Code Atlas uses the generic documentation finding (`docs-missing`).

Then run `atlas_doc_check` and `atlas_findings category=docs` and fix what they report.

## Pitfalls

- Align the leading `*` under the first `*` (Scaladoc style).
- Use `[[Name]]` links, not `{@link}`.
- Case class params are documented with `@param` on the class.
