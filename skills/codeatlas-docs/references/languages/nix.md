# Documenting Nix

Covers: Nix (`.nix`).

## Standard

- [RFC 145 — doc comments](https://github.com/NixOS/rfcs/blob/master/rfcs/0145-doc-strings.md)
- [nixdoc](https://github.com/nix-community/nixdoc)

Follow the project's existing style if it already differs from the default below, and keep one style per file.

## Where it goes

`/** … */` Markdown doc comments directly above the binding (RFC 145; older code uses `/* … */` and nixdoc `# <name>` sections), `#` comments for implementation notes. File docs: a header comment at the top.

## Template mapping

| Part (see `../doc-standard.md`) | How in this language |
| --- | --- |
| Summary | First sentence. |
| Purpose / How | Following Markdown paragraphs. |
| Inputs | `# Inputs` section, one bullet per argument (`` `name` `` : type and meaning). |
| Output | `# Type` section with the type signature, plus prose. |
| Errors | Prose: `throw` conditions. |
| Side effects | Prose (builds, impure reads). |
| Example | `# Examples` with a fenced `nix` block and the result. |
| Other | `# Deprecated`. |

## Examples

Function:

```nix
/**
  Reserve stock for an order line.

  Builds the hold record for `qty` units of `sku` with an expiry; pure, it does not write anything.

  # Inputs

  `sku`
  : product identifier, e.g. `"AB-1042"`

  `qty`
  : units to hold; a positive integer

  # Type

  ```
  reserve :: String -> Int -> AttrSet
  ```

  # Examples

  ```nix
  reserve "AB-1042" 2
  => { sku = "AB-1042"; qty = 2; }
  ```
*/
reserve = sku: qty: { inherit sku qty; };
```

Type / data:

```nix
/**
  A time-limited claim on stock for one order line: `{ id; expiresAt; }`.
*/
holdType = types.submodule { options = { }; };
```

File / module / package:

```nix
# holds.nix — NixOS module for the checkout stock-holds service.
# Options under services.stockHolds.*; depends on the inventory service module.
```

## Checks

`nixdoc`, `nixfmt`, `nix-doc`; module options use `description`/`example` fields (`mkOption`). Code Atlas lists Nix files in the graph without a grammar rule.

Then run `atlas_doc_check` and `atlas_findings category=docs` and fix what they report.

## Pitfalls

- Module options: fill `description` and `example` in `mkOption`.
- Use RFC 145 `/** */` for new code, keep old style consistent within a file.
- Say whether a function is pure.
