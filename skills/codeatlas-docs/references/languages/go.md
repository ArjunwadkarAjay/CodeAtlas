# Documenting Go

Covers: Go (`.go`).

## Standard

- [Go Doc Comments](https://go.dev/doc/comment)

Follow the project's existing style if it already differs from the default below, and keep one style per file.

## Where it goes

A `//` comment block **immediately above** the declaration, with no blank line between. The first sentence **starts with the name** of the thing ("Reserve holds …"). Package doc: a comment above `package x` in one file per package (`doc.go` for long ones) starting with "Package x …".

## Template mapping

| Part (see `../doc-standard.md`) | How in this language |
| --- | --- |
| Summary | First sentence, starting with the identifier. |
| Purpose / How | Following sentences in the same paragraph. |
| Inputs / Output | Prose in the paragraph (Go has no tags); name parameters in backticks only when needed. |
| Errors | State which errors are returned and when ("It returns ErrNoStock when …"). |
| Side effects | Prose. |
| Example | An `Example` test function in `_test.go` (`func ExampleReserve()`), shown by godoc; or an indented code block in the comment. |
| Other | `Deprecated: use X.` as its own paragraph. |

## Examples

Function:

```go
// Reserve holds qty units of sku until the hold expires, so concurrent checkouts
// cannot oversell. It checks free stock first, then records the hold with an expiry.
//
// It returns ErrNoStock when there is not enough free stock and an error when qty
// is not positive. Reserve writes one row to the holds table; calling it twice
// holds twice.
func Reserve(sku string, qty int) (HoldID, error) {
```

Type / data:

```go
// Hold is a time-limited claim on stock for one order line. Reserve creates it;
// Release or ExpiresAt ends it.
type Hold struct {
	ID        HoldID    // unique hold id
	ExpiresAt time.Time // after this the hold no longer counts
}
```

File / module / package:

```go
// Package stock creates, releases and expires holds against the inventory
// service. It is used by the cart and checkout handlers and depends on package
// client for HTTP calls.
package stock
```

## Checks

`go doc`, `golint`/`revive` (`exported` rule), `staticcheck` ST1020–ST1022. Code Atlas rule ids: `docs-go-declaration`, `docs-go-package`.

Then run `atlas_doc_check` and `atlas_findings category=docs` and fix what they report.

## Pitfalls

- The comment must start with the name or tools ignore the convention.
- Do not put a blank line between comment and declaration.
- Unexported identifiers need docs too when non-trivial.
- Document each exported const/var in a group individually.
