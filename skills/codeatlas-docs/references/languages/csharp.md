# Documenting C#

Covers: C# (`.cs`).

## Standard

- [XML documentation comments](https://learn.microsoft.com/dotnet/csharp/language-reference/xmldoc/)

Follow the project's existing style if it already differs from the default below, and keep one style per file.

## Where it goes

`///` lines directly above the member (above attributes) using XML tags. Enable `<GenerateDocumentationFile>true</GenerateDocumentationFile>` so the compiler checks them.

## Template mapping

| Part (see `../doc-standard.md`) | How in this language |
| --- | --- |
| Summary | `<summary>…</summary>` (one sentence). |
| Purpose / How | Further sentences in `<summary>`, longer text in `<remarks>`. |
| Inputs | `<param name="x">…</param>` and `<typeparam>`. |
| Output | `<returns>…</returns>`. |
| Errors | `<exception cref="ArgumentOutOfRangeException">when …</exception>`. |
| Side effects | `<remarks>`. |
| Example | `<example><code>…</code></example>`. |
| Other | `<see cref="…"/>`, `<seealso>`, `<inheritdoc/>` to reuse a base doc. |

## Examples

Function:

```csharp
/// <summary>
/// Reserves stock for an order line.
/// </summary>
/// <remarks>
/// Holds <paramref name="qty"/> units of <paramref name="sku"/> until the hold expires so
/// concurrent checkouts cannot oversell. Writes one row to <c>holds</c>; calling it twice holds twice.
/// </remarks>
/// <param name="sku">Product identifier, e.g. <c>"AB-1042"</c>.</param>
/// <param name="qty">Units to hold; a positive integer.</param>
/// <returns>The hold id, or <see langword="null"/> when there is not enough free stock.</returns>
/// <exception cref="ArgumentOutOfRangeException"><paramref name="qty"/> is not positive.</exception>
public string? Reserve(string sku, int qty)
```

Type / data:

```csharp
/// <summary>
/// A time-limited claim on stock for one order line, created by <see cref="Stock.Reserve"/>.
/// </summary>
public sealed record Hold(string Id, DateTimeOffset ExpiresAt);
```

File / module / package:

```csharp
// File-level docs: document the namespace's main type; use a README for the project.
// Namespace summary goes in a NamespaceDoc class or the project docs:
/// <summary>Stock holds for checkout: create, release and expire holds.</summary>
internal static class NamespaceDoc { }
```

## Checks

Compiler warnings CS1591 (missing), CS1572/CS1573 (param mismatch) with `TreatWarningsAsErrors` for docs; DocFX or Sandcastle to render. Code Atlas rule id: `docs-csharp-declaration`.

Then run `atlas_doc_check` and `atlas_findings category=docs` and fix what they report.

## Pitfalls

- `<param>` names must match the signature.
- Escape `<`, `>`, `&` in text (`&lt;`).
- `///` must directly precede the member; a blank line detaches it.
- Use `<inheritdoc/>` instead of copying base docs.
