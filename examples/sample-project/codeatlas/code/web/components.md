---
type: "module"
title: "web/components"
generated:
  by: "code-atlas/0.1.0"
  at: "2026-11-21T11:59:29.465Z"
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
| [CartSummary.tsx](#cartsummarytsx) | TypeScript | 4 |  |
| [LineItem.tsx](#lineitemtsx) | TypeScript | 1 |  |

## Dependencies

- **Uses:** [web/lib](./lib.md) (18)
- **Used by:** [web/app/checkout](./app/checkout.md) (4)

## CartSummary.tsx

Source: `repo://web/components/CartSummary.tsx`

- **Imports:** [cart.ts](./lib.md#cartts), [money.ts](./lib.md#moneyts), [pricing.ts](./lib.md#pricingts)
- **Imported by:** [page.tsx](./app/checkout.md#pagetsx)

### interface CartSummaryProps

`repo://web/components/CartSummary.tsx#L6-L9`

```typescript
interface CartSummaryProps {
```

Props for {@link CartSummary}.

- **Type used by:** [CartSummary](#component-cartsummary)

#### field CartSummaryProps.cart

`repo://web/components/CartSummary.tsx#L7`

```typescript
cart: Cart
```

_No docstring._

- **Uses types:** [Cart](./lib.md#class-cart)

#### field CartSummaryProps.discount

`repo://web/components/CartSummary.tsx#L8`

```typescript
discount?: Discount
```

_No docstring._

- **Uses types:** [Discount](./lib.md#interface-discount)

### component CartSummary

`repo://web/components/CartSummary.tsx#L14-L23`

```typescript
function CartSummary({ cart, discount }: CartSummaryProps) {
```

Renders the price breakdown shown beside the checkout form.

- **Calls:** [formatMoney](./lib.md#function-formatmoney), [quote](./lib.md#function-quote), [Cart.subtotal](./lib.md#method-cartsubtotal)
- **Uses types:** [CartSummaryProps](#interface-cartsummaryprops)
- **Rendered by:** [CheckoutPage](./app/checkout.md#component-checkoutpage)

## LineItem.tsx

Source: `repo://web/components/LineItem.tsx`

- **Imports:** [cart.ts](./lib.md#cartts), [money.ts](./lib.md#moneyts)
- **Imported by:** [page.tsx](./app/checkout.md#pagetsx)

### component LineItem

`repo://web/components/LineItem.tsx#L5-L13`

```typescript
function LineItem({ line }: { line: CartLine }) {
```

A single row in the cart table.

- **Calls:** [formatMoney](./lib.md#function-formatmoney)
- **Uses types:** [CartLine](./lib.md#interface-cartline)
- **Reads:** [CartLine.quantity](./lib.md#field-cartlinequantity), [CartLine.sku](./lib.md#field-cartlinesku), [CartLine.unitPrice](./lib.md#field-cartlineunitprice)
- **Rendered by:** [CheckoutPage](./app/checkout.md#component-checkoutpage)
