# Documenting Rust

Covers: Rust (`.rs`).

## Standard

- [The rustdoc book — How to write documentation](https://doc.rust-lang.org/rustdoc/how-to-write-documentation.html)
- [API documentation conventions (RFC 1574)](https://rust-lang.github.io/rfcs/1574-more-api-documentation-conventions.html)

Follow the project's existing style if it already differs from the default below, and keep one style per file.

## Where it goes

`///` lines above the item (above attributes). Module and crate docs use `//!` at the top of the file. Markdown with sections `# Examples`, `# Errors`, `# Panics`, `# Safety`.

## Template mapping

| Part (see `../doc-standard.md`) | How in this language |
| --- | --- |
| Summary | First line, one sentence. |
| Purpose / How | Following paragraphs. |
| Inputs / Output | Prose; name arguments in backticks. |
| Errors | `# Errors` section: when each `Err` is returned. |
| Side effects | Prose; `# Panics` for panics; `# Safety` for `unsafe fn`. |
| Example | `# Examples` with a fenced Rust block; it runs as a doctest. |
| Other | `#[deprecated(note = "…")]`, intra-doc links `[`Hold`]`. |

## Examples

Function:

```rust
/// Reserves stock for an order line.
///
/// Holds `qty` units of `sku` until the hold expires so concurrent checkouts cannot
/// oversell. Checks free stock first, then records the hold with an expiry.
///
/// # Errors
///
/// Returns [`StockError::NoStock`] when there is not enough free stock.
///
/// # Panics
///
/// Panics if `qty` is zero.
///
/// # Examples
///
/// ```
/// let id = stock::reserve("AB-1042", 2)?;
/// # Ok::<(), stock::StockError>(())
/// ```
pub fn reserve(sku: &str, qty: u32) -> Result<HoldId, StockError> {
```

Type / data:

```rust
/// A time-limited claim on stock for one order line.
///
/// Created by [`reserve`]; ends when released or at `expires_at`.
pub struct Hold {
    /// Unique hold id.
    pub id: HoldId,
    /// Unix seconds after which the hold no longer counts.
    pub expires_at: u64,
}
```

File / module / package:

```rust
//! Stock holds for checkout: create, release and expire holds.
//!
//! Used by the cart and checkout handlers; depends on the `client` module for HTTP calls.
```

## Checks

`cargo doc`, `cargo test --doc`, `#![warn(missing_docs)]`, clippy `missing_errors_doc`, `missing_panics_doc`. Code Atlas rule id: `docs-rust-item`.

Then run `atlas_doc_check` and `atlas_findings category=docs` and fix what they report.

## Pitfalls

- `///` vs `//!`: `//!` documents the enclosing item.
- Doctests must compile: hide setup lines with `# `.
- A plain `//` comment is not documentation.
- Document public items only unless `--document-private-items` is used.
