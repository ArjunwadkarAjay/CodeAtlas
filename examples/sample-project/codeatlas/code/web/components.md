---
type: "module"
title: "web/components"
generated:
  by: "code-atlas/0.1.0"
  at: "2026-11-21T11:18:25.708Z"
status: "current"
sources:
  - "repo://web/components/CartSummary.tsx"
  - "repo://web/components/LineItem.tsx"
---
# web/components

_web / components_

This directory holds 2 source files.

| File | Language | Symbols | Summary |
|---|---|---|---|
| [CartSummary.tsx](#cartsummarytsx) | TypeScript | 2 |  |
| [LineItem.tsx](#lineitemtsx) | TypeScript | 1 |  |

## Dependencies

- **Uses:** [web/lib](./lib.md) (13)
- **Used by:** [web/app/checkout](./app/checkout.md) (4)

## CartSummary.tsx

Source: `repo://web/components/CartSummary.tsx`

- **Imports:** [cart.ts](./lib.md#cartts), [money.ts](./lib.md#moneyts), [pricing.ts](./lib.md#pricingts)
- **Imported by:** [page.tsx](./app/checkout.md#pagetsx)

### interface CartSummaryProps

`repo://web/components/CartSummary.tsx#L6-L9`

```typescript
export interface CartSummaryProps {
```

Props for {@link CartSummary}.

- **Uses types:** [Discount](./lib.md#interface-discount), [Cart](./lib.md#class-cart)
- **Type used by:** [CartSummary](#component-cartsummary)

### component CartSummary

`repo://web/components/CartSummary.tsx#L14-L23`

```typescript
export function CartSummary({ cart, discount }: CartSummaryProps) {
```

Renders the price breakdown shown beside the checkout form.

- **Uses types:** [CartSummaryProps](#interface-cartsummaryprops)
- **Calls:** [formatMoney](./lib.md#function-formatmoney), [quote](./lib.md#function-quote)
- **Rendered by:** [CheckoutPage](./app/checkout.md#component-checkoutpage)

## LineItem.tsx

Source: `repo://web/components/LineItem.tsx`

- **Imports:** [cart.ts](./lib.md#cartts), [money.ts](./lib.md#moneyts)
- **Imported by:** [page.tsx](./app/checkout.md#pagetsx)

### component LineItem

`repo://web/components/LineItem.tsx#L5-L13`

```typescript
export function LineItem({ line }: { line: CartLine }) {
```

A single row in the cart table.

- **Uses types:** [CartLine](./lib.md#interface-cartline)
- **Calls:** [formatMoney](./lib.md#function-formatmoney)
- **Rendered by:** [CheckoutPage](./app/checkout.md#component-checkoutpage)
