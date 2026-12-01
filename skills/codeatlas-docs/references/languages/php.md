# Documenting PHP

Covers: PHP (`.php`).

## Standard

- [phpDocumentor — DocBlocks](https://docs.phpdoc.org/guide/guides/docblocks.html)
- [PSR-5 (draft) PHPDoc](https://github.com/php-fig/fig-standards/blob/master/proposed/phpdoc.md)

Follow the project's existing style if it already differs from the default below, and keep one style per file.

## Where it goes

A `/** … */` DocBlock directly above the class, function, method or property. File docs: DocBlock right after `<?php` (and `declare`).

## Template mapping

| Part (see `../doc-standard.md`) | How in this language |
| --- | --- |
| Summary | First line. |
| Purpose / How | Description paragraph below the summary. |
| Inputs | `@param Type $name description`. |
| Output | `@return Type description`. |
| Errors | `@throws ExceptionClass when …`. |
| Side effects | Description. |
| Example | `@example` or a code block in the description. |
| Other | `@deprecated`, `@see`, `@since`, `@internal`. |

## Examples

Function:

```php
/**
 * Reserves stock for an order line.
 *
 * Holds $qty units of $sku until the hold expires so concurrent checkouts cannot
 * oversell. Checks free stock first, then records the hold with an expiry.
 *
 * @param string $sku Product identifier, e.g. "AB-1042".
 * @param int    $qty Units to hold; a positive integer.
 *
 * @return string|null The hold id, or null when there is not enough free stock.
 *
 * @throws \InvalidArgumentException If $qty is not positive.
 */
public function reserve(string $sku, int $qty): ?string
```

Type / data:

```php
/**
 * A time-limited claim on stock for one order line.
 *
 * Created by {@see Stock::reserve()}; ends when released or at $expiresAt.
 */
final class Hold
```

File / module / package:

```php
<?php
/**
 * Stock holds for checkout: create, release and expire holds.
 *
 * Used by the cart and checkout controllers; depends on the Inventory client.
 *
 * @package Shop\Stock
 */
```

## Checks

phpDocumentor, PHP_CodeSniffer `Squiz.Commenting`, PHPStan/Psalm read the types. Code Atlas uses the generic documentation finding (`docs-missing`).

Then run `atlas_doc_check` and `atlas_findings category=docs` and fix what they report.

## Pitfalls

- Do not repeat native type hints with different types.
- The file DocBlock must be separated from the next DocBlock by code (e.g. `declare`).
- Use `{@see …}` for links.
