# Documenting TypeScript, TSX and JavaScript

Covers: TypeScript (`.ts`), TSX (`.tsx`), JavaScript (`.js`, `.jsx`, `.mjs`, `.cjs`).

## Standard

- [TSDoc](https://tsdoc.org/)
- [JSDoc](https://jsdoc.app/)

Follow the project's existing style if it already differs from the default below, and keep one style per file.

## Where it goes

A `/** … */` block directly above the declaration (above `export` too, and above decorators). Arrow functions assigned to a `const` are documented above the `const`. File docs: a `/** … */` block at the top of the file (put `@packageDocumentation` in TSDoc libraries).

## Template mapping

| Part (see `../doc-standard.md`) | How in this language |
| --- | --- |
| Summary | First sentence of the block. |
| Purpose / How | The paragraph after the summary (blank `*` line between). Use `@remarks` for longer how-it-works. |
| Inputs | `@param name - description` (TSDoc uses a hyphen; no `{type}` in TypeScript). |
| Output | `@returns description`. |
| Errors | `@throws {ErrorType} when …`. |
| Side effects | State in the paragraph or `@remarks`. |
| Example | `@example` followed by a fenced code block. |
| Other | `@deprecated reason`, `@see`, `@since`, `@internal`. |

## Examples

Function:

```ts
/**
 * Reserves stock for an order line.
 *
 * Holds `qty` units of `sku` until the hold expires so concurrent checkouts
 * cannot oversell. Checks free stock first, then records the hold with an expiry.
 *
 * @param sku - Product identifier, e.g. `"AB-1042"`.
 * @param qty - Units to hold; a positive integer.
 * @returns The hold id, or `null` when there is not enough free stock.
 * @throws {RangeError} If `qty` is not a positive integer.
 * @remarks Writes one row to `holds`; calling it twice holds twice.
 * @example
 * const id = reserve("AB-1042", 2);
 */
export function reserve(sku: string, qty: number): string | null { /* … */ }
```

Type / data:

```ts
/**
 * A time-limited claim on stock for one order line.
 *
 * Created by {@link reserve}; released by {@link release} or when `expiresAt` passes.
 */
export interface Hold {
  /** Unique hold id. */
  id: string;
  /** Epoch milliseconds after which the hold no longer counts. */
  expiresAt: number;
}
```

File / module / package:

```ts
/**
 * Stock holds for checkout.
 *
 * Creates, releases and expires holds against the inventory service; used by the
 * cart and checkout pages. Depends on `./api` for HTTP calls.
 *
 * @packageDocumentation
 */
```

## Checks

ESLint with `eslint-plugin-tsdoc` (`tsdoc/syntax`) and `eslint-plugin-jsdoc`; `tsc --noEmit` with `"checkJs"` for JS types. Code Atlas rule ids: `docs-ts-declaration`, `docs-ts-arrow-function`, `docs-ts-file`.

Then run `atlas_doc_check` and `atlas_findings category=docs` and fix what they report.

## Pitfalls

- Do not repeat types in `@param {string}` in `.ts` files.
- A comment separated by a blank line from the declaration is not attached to it.
- Documenting the `export default` line, not the function name, hides the doc from some tools: put the block above `export default`.
- Overloads: document each overload signature, not the implementation.
