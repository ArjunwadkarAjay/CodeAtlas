# Documenting Solidity

Covers: Solidity (`.sol`).

## Standard

- [NatSpec format](https://docs.soliditylang.org/en/latest/natspec-format.html)

Follow the project's existing style if it already differs from the default below, and keep one style per file.

## Where it goes

`///` or `/** … */` directly above the contract, function, event or state variable, using NatSpec tags. File docs: SPDX line then a `/// @title` block above the contract.

## Template mapping

| Part (see `../doc-standard.md`) | How in this language |
| --- | --- |
| Summary | `@notice` — shown to end users (what it does). |
| Purpose / How | `@dev` — for developers: how it works, invariants. |
| Inputs | `@param name description`. |
| Output | `@return name description`. |
| Errors | `@dev` plus `@custom:error` / document custom `error` types. |
| Side effects | `@dev`: state changes, events emitted, external calls, reentrancy notes. |
| Example | `@dev` code block; `@custom:example`. |
| Other | `@title`, `@author`, `@inheritdoc Base`, `@custom:security`. |

## Examples

Function:

```solidity
/// @notice Reserves stock for an order line.
/// @dev Holds `qty` units of `sku` until `expiresAt` so concurrent checkouts cannot oversell.
///      Checks free units first, then records the hold; emits {Reserved}. No external calls.
/// @param sku Product identifier.
/// @param qty Units to hold; must be > 0.
/// @return holdId The new hold id, or 0 when there is not enough free stock.
function reserve(bytes32 sku, uint256 qty) external returns (uint256 holdId);
```

Type / data:

```solidity
/// @notice Emitted when stock is held for an order line.
/// @param holdId The new hold id.
/// @param sku Product identifier.
event Reserved(uint256 indexed holdId, bytes32 sku);
```

File / module / package:

```solidity
// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title Stock holds
/// @notice Lets checkout hold stock for a limited time.
/// @dev Used by the Checkout contract; storage layout is append-only (upgradeable proxy).
contract StockHolds {
```

## Checks

`solc --userdoc --devdoc`, `solhint` (`use-natspec`), Slither for docs on external calls. Code Atlas lists Solidity files in the graph without a grammar rule.

Then run `atlas_doc_check` and `atlas_findings category=docs` and fix what they report.

## Pitfalls

- `@param` names must match the signature or the compiler errors.
- Document every external call and state change in `@dev`.
- `@notice` is user-facing: keep it plain.
