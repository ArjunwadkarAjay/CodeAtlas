# Documenting Java

Covers: Java (`.java`).

## Standard

- [How to Write Doc Comments for the Javadoc Tool](https://www.oracle.com/technical-resources/articles/java/javadoc-tool.html)
- [Javadoc reference (JDK)](https://docs.oracle.com/en/java/javase/21/javadoc/javadoc.html)

Follow the project's existing style if it already differs from the default below, and keep one style per file.

## Where it goes

A `/** … */` block above the class, method or field (above annotations). Package docs: `package-info.java`. Use HTML sparingly; prefer `{@code …}` and `{@link …}`.

## Template mapping

| Part (see `../doc-standard.md`) | How in this language |
| --- | --- |
| Summary | First sentence of the block (ends at the first period+space). |
| Purpose / How | Following paragraphs (`<p>` is optional in modern Javadoc). |
| Inputs | `@param name description`. |
| Output | `@return description`. |
| Errors | `@throws ExceptionType when …`. |
| Side effects | Prose or `@apiNote`. |
| Example | `<pre>{@code … }</pre>` or `@snippet` (JDK 18+). |
| Other | `@since`, `@deprecated` (with `@Deprecated`), `@see`. |

## Examples

Function:

```java
/**
 * Reserves stock for an order line.
 *
 * <p>Holds {@code qty} units of {@code sku} until the hold expires so concurrent
 * checkouts cannot oversell. Checks free stock first, then records the hold.
 *
 * @param sku product identifier, e.g. {@code "AB-1042"}
 * @param qty units to hold; a positive integer
 * @return the hold id, or {@code null} when there is not enough free stock
 * @throws IllegalArgumentException if {@code qty} is not positive
 * @apiNote writes one row to {@code holds}; calling it twice holds twice
 */
public String reserve(String sku, int qty) {
```

Type / data:

```java
/**
 * A time-limited claim on stock for one order line.
 *
 * <p>Created by {@link StockService#reserve}; ends when released or at {@code expiresAt}.
 */
public final class Hold {
```

File / module / package:

```java
/**
 * Stock holds for checkout: creating, releasing and expiring holds.
 *
 * <p>Used by the cart and checkout services; depends on {@code inventory.client}.
 */
package com.example.stock;
```

## Checks

`javadoc -Xdoclint:all`, Checkstyle `JavadocMethod`/`MissingJavadocMethod`. Code Atlas rule id: `docs-java-declaration`.

Then run `atlas_doc_check` and `atlas_findings category=docs` and fix what they report.

## Pitfalls

- `@param` names must match the signature exactly (doclint errors).
- The first sentence becomes the summary in listings: make it complete.
- Do not leave `@return` empty on non-void methods or add it to void ones.
- Escape `<`, `>` and `&` or use `{@code}`.
