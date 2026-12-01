# Documenting Swift

Covers: Swift (`.swift`).

## Standard

- [DocC — documenting source code](https://www.swift.org/documentation/docc/)
- [Markup reference](https://github.com/swiftlang/swift/blob/main/docs/DocumentationComments.md)

Follow the project's existing style if it already differs from the default below, and keep one style per file.

## Where it goes

`///` lines (or `/** … */`) above the declaration (above attributes). Markdown with a field list: `- Parameter`, `- Returns`, `- Throws`.

## Template mapping

| Part (see `../doc-standard.md`) | How in this language |
| --- | --- |
| Summary | First paragraph, one sentence. |
| Purpose / How | Following paragraphs. |
| Inputs | `- Parameter name: description` (or a `- Parameters:` list). |
| Output | `- Returns: description`. |
| Errors | `- Throws: when …`. |
| Side effects | `- Note:` / `- Important:`. |
| Example | A fenced Swift code block. |
| Other | `- Precondition:`, `- Complexity: O(n)`, `@available` for deprecation. |

## Examples

Function:

```swift
/// Reserves stock for an order line.
///
/// Holds `qty` units of `sku` until the hold expires so concurrent checkouts cannot
/// oversell. Checks free stock first, then records the hold with an expiry.
///
/// - Parameters:
///   - sku: Product identifier, e.g. `"AB-1042"`.
///   - qty: Units to hold; a positive integer.
/// - Returns: The hold id, or `nil` when there is not enough free stock.
/// - Throws: `StockError.invalidQuantity` if `qty` is not positive.
/// - Note: Writes one row to `holds`; calling it twice holds twice.
func reserve(sku: String, qty: Int) throws -> HoldID?
```

Type / data:

```swift
/// A time-limited claim on stock for one order line.
///
/// Created by ``reserve(sku:qty:)``; ends when released or at ``expiresAt``.
struct Hold {
```

File / module / package:

```swift
// File header (Swift has no file-doc tag): purpose and dependencies.
// Stock holds for checkout: create, release and expire holds.
// Used by the cart and checkout views; depends on InventoryClient.
```

## Checks

`swift package generate-documentation` / `xcodebuild docbuild` (DocC warns on broken links), SwiftLint `missing_docs`. Code Atlas uses the generic documentation finding (`docs-missing`).

Then run `atlas_doc_check` and `atlas_findings category=docs` and fix what they report.

## Pitfalls

- Use double-backtick symbol links (``Name``) for DocC.
- `- Parameter` names must match.
- `//` comments are not documentation; use `///`.
