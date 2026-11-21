---
type: "module"
title: "web/app/checkout"
generated:
  by: "code-atlas/0.1.0"
  at: "2026-11-21T11:18:25.708Z"
status: "current"
sources:
  - "repo://web/app/checkout/page.tsx"
---
# web/app/checkout

_web / app / checkout_

This directory holds 1 source file.

| File | Language | Symbols | Summary |
|---|---|---|---|
| [page.tsx](#pagetsx) | TypeScript | 2 |  |

## Dependencies

- **Uses:** [web/components](../components.md) (4), [web/lib](../lib.md) (3)

## page.tsx

Source: `repo://web/app/checkout/page.tsx`

- **Imports:** [cart.ts](../lib.md#cartts), [CartSummary.tsx](../components.md#cartsummarytsx), [LineItem.tsx](../components.md#lineitemtsx)

### component CheckoutPage

`repo://web/app/checkout/page.tsx#L8-L16`

```typescript
export default function CheckoutPage() {
```

Checkout page: lists the cart and the price summary.

- **Renders:** [CartSummary](../components.md#component-cartsummary), [LineItem](../components.md#component-lineitem)
- **Calls:** [loadCart](#function-loadcart)

### function loadCart

`repo://web/app/checkout/page.tsx#L19-L24`

```typescript
function loadCart(): Cart {
```

Build the demo cart shown on the page.

- **Uses types:** [Cart](../lib.md#class-cart)
- **Called by:** [CheckoutPage](#component-checkoutpage)
