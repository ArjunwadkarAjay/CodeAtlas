# Documenting Dart

Covers: Dart (`.dart`).

## Standard

- [Effective Dart — Documentation](https://dart.dev/effective-dart/documentation)

Follow the project's existing style if it already differs from the default below, and keep one style per file.

## Where it goes

`///` lines directly above the declaration (above annotations). Markdown; link with `[name]`. Library docs: `///` above the `library` directive.

## Template mapping

| Part (see `../doc-standard.md`) | How in this language |
| --- | --- |
| Summary | First sentence, its own paragraph, ends with a period. |
| Purpose / How | Following paragraphs. |
| Inputs | Prose naming parameters in square brackets (`[sku]`); Dart has no tags. |
| Output | Prose ("Returns …"). |
| Errors | Prose ("Throws a [StateError] if …"). |
| Side effects | Prose. |
| Example | A fenced Dart block. |
| Other | `@Deprecated("use X")` annotation. |

## Examples

Function:

```dart
/// Reserves stock for an order line.
///
/// Holds [qty] units of [sku] until the hold expires so concurrent checkouts cannot
/// oversell. Checks free stock first, then records the hold with an expiry.
///
/// Returns the hold id, or `null` when there is not enough free stock. Throws an
/// [ArgumentError] if [qty] is not positive. Writes one row to `holds`.
///
/// ```dart
/// final id = await reserve('AB-1042', 2);
/// ```
Future<String?> reserve(String sku, int qty) async {
```

Type / data:

```dart
/// A time-limited claim on stock for one order line.
///
/// Created by [reserve]; ends when released or at [expiresAt].
class Hold {
```

File / module / package:

```dart
/// Stock holds for checkout: create, release and expire holds.
///
/// Used by the cart and checkout screens; depends on the inventory client.
library stock;
```

## Checks

`dart doc`, `dart analyze` with lint `public_member_api_docs`. Code Atlas uses the generic documentation finding (`docs-missing`).

Then run `atlas_doc_check` and `atlas_findings category=docs` and fix what they report.

## Pitfalls

- Use `///`, not `/** */`.
- Start with a single-sentence summary paragraph.
- Do not repeat the parameter type; explain meaning.
