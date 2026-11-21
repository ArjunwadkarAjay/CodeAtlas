---
type: "module"
title: "web/lib"
generated:
  by: "code-atlas/0.1.0"
  at: "2026-11-21T11:18:25.708Z"
status: "current"
sources:
  - "repo://web/lib/api.ts"
  - "repo://web/lib/cart.test.ts"
  - "repo://web/lib/cart.ts"
  - "repo://web/lib/money.ts"
  - "repo://web/lib/pricing.test.ts"
  - "repo://web/lib/pricing.ts"
---
# web/lib

_web / lib_

Clients for the back-end services. This directory holds 4 source files and 2 test files.

| File | Language | Symbols | Summary |
|---|---|---|---|
| [api.ts](#apits) | TypeScript | 4 | Clients for the back-end services. |
| [cart.test.ts](#carttestts) _(test)_ | TypeScript | 0 |  |
| [cart.ts](#cartts) | TypeScript | 7 |  |
| [money.ts](#moneyts) | TypeScript | 3 | Money helpers. All amounts are integer cents to avoid float rounding. |
| [pricing.test.ts](#pricingtestts) _(test)_ | TypeScript | 0 |  |
| [pricing.ts](#pricingts) | TypeScript | 5 |  |

## Dependencies

- **Uses:** [services/shipping](../services/shipping.md) (1), [services/inventory/inventory](../services/inventory/inventory.md) (1)
- **Used by:** [web/components](./components.md) (13), [web/app/checkout](./app/checkout.md) (3)

## api.ts

Source: `repo://web/lib/api.ts`

Clients for the back-end services.

### constant INVENTORY_URL

`repo://web/lib/api.ts#L5`

```typescript
const INVENTORY_URL = "http://inventory:8000";
```

_No docstring._

- **Read by:** [fetchStock](#function-fetchstock)

### constant SHIPPING_URL

`repo://web/lib/api.ts#L6`

```typescript
const SHIPPING_URL = "http://shipping:8080";
```

_No docstring._

- **Read by:** [fetchShippingRate](#function-fetchshippingrate)

### function fetchStock

`repo://web/lib/api.ts#L9-L12`

```typescript
export async function fetchStock(sku: string): Promise<number> {
```

Available stock for one SKU, from the inventory service.

- **Reads:** [INVENTORY_URL](#constant-inventory_url)
- **HTTP calls:** [get_stock](../services/inventory/inventory.md#function-get_stock) (GET /stock/{})

### function fetchShippingRate

`repo://web/lib/api.ts#L15-L18`

```typescript
export async function fetchShippingRate(weightGrams: number, country: string): Promise<number> {
```

Cheapest shipping quote in cents, from the shipping service.

- **Reads:** [SHIPPING_URL](#constant-shipping_url)
- **HTTP calls:** [RatesHandler](../services/shipping.md#function-rateshandler) (POST /rates)

## cart.test.ts

Source: `repo://web/lib/cart.test.ts` · test file

## cart.ts

Source: `repo://web/lib/cart.ts`

- **Tested by:** [cart.test.ts](#carttestts), [pricing.test.ts](#pricingtestts)
- **Imports:** [money.ts](#moneyts)
- **Imported by:** [CartSummary.tsx](./components.md#cartsummarytsx), [LineItem.tsx](./components.md#lineitemtsx), [page.tsx](./app/checkout.md#pagetsx), [pricing.ts](#pricingts)

### interface CartLine

`repo://web/lib/cart.ts#L4-L8`

```typescript
export interface CartLine {
```

One product line in the shopping cart.

- **Type used by:** [LineItem](./components.md#component-lineitem), [Cart.lines](#field-cartlines), [Cart.items](#method-cartitems)

### class Cart

`repo://web/lib/cart.ts#L15-L42`

```typescript
export class Cart {
```

In-memory shopping cart.

Lines are keyed by SKU; adding the same SKU twice increases its quantity.

- **Type used by:** [loadCart](./app/checkout.md#function-loadcart), [CartSummaryProps](./components.md#interface-cartsummaryprops), [quote](#function-quote)

#### field Cart.lines

`repo://web/lib/cart.ts#L16`

```typescript
private lines = new Map<string, CartLine>();
```

_No docstring._

- **Uses types:** [CartLine](#interface-cartline)

#### method Cart.add

`repo://web/lib/cart.ts#L19-L26`

```typescript
add(sku: string, unitPrice: number, quantity = 1): void {
```

Add `quantity` units of a product, merging with an existing line.

#### method Cart.remove

`repo://web/lib/cart.ts#L29-L31`

```typescript
remove(sku: string): void {
```

Remove a product line entirely.

#### method Cart.items

`repo://web/lib/cart.ts#L34-L36`

```typescript
items(): CartLine[] {
```

All lines in insertion order.

- **Uses types:** [CartLine](#interface-cartline)
- **Called by:** [Cart.subtotal](#method-cartsubtotal)

#### method Cart.subtotal

`repo://web/lib/cart.ts#L39-L41`

```typescript
subtotal(): number {
```

Sum of unit price × quantity, in cents.

- **Calls:** [Cart.items](#method-cartitems), [roundCents](#function-roundcents)

## money.ts

Source: `repo://web/lib/money.ts`

Money helpers. All amounts are integer cents to avoid float rounding.

- **Imported by:** [CartSummary.tsx](./components.md#cartsummarytsx), [LineItem.tsx](./components.md#lineitemtsx), [pricing.ts](#pricingts), [cart.ts](#cartts)

### union Currency

`repo://web/lib/money.ts#L6`

```typescript
export type Currency = "USD" | "EUR" | "INR";
```

Currency codes the shop accepts.

- **Type used by:** [formatMoney](#function-formatmoney)

### function formatMoney

`repo://web/lib/money.ts#L14-L17`

```typescript
export function formatMoney(cents: number, currency: Currency = "USD"): string {
```

Format an amount of cents for display.

- `cents` — amount in minor units
- `currency` — ISO currency code
- **returns** a human readable string such as "$12.50"

- **Uses types:** [Currency](#union-currency)
- **Called by:** [CartSummary](./components.md#component-cartsummary), [LineItem](./components.md#component-lineitem)

### function roundCents

`repo://web/lib/money.ts#L20-L22`

```typescript
export function roundCents(value: number): number {
```

Round a fractional cent value half-up to whole cents.

- **Called by:** [applyDiscount](#function-applydiscount), [computeTax](#function-computetax), [Cart.subtotal](#method-cartsubtotal)

## pricing.test.ts

Source: `repo://web/lib/pricing.test.ts` · test file

## pricing.ts

Source: `repo://web/lib/pricing.ts`

- **Imports:** [cart.ts](#cartts), [money.ts](#moneyts)
- **Tested by:** [pricing.test.ts](#pricingtestts)
- **Imported by:** [CartSummary.tsx](./components.md#cartsummarytsx)

### interface Discount

`repo://web/lib/pricing.ts#L5-L8`

```typescript
export interface Discount {
```

A percentage discount applied to the whole cart.

- **Type used by:** [CartSummaryProps](./components.md#interface-cartsummaryprops), [applyDiscount](#function-applydiscount), [quote](#function-quote)

### constant TAX_RATE

`repo://web/lib/pricing.ts#L11`

```typescript
export const TAX_RATE = 0.08;
```

Tax rate applied after discounts.

- **Read by:** [computeTax](#function-computetax)

### function applyDiscount

`repo://web/lib/pricing.ts#L17-L21`

```typescript
export function applyDiscount(subtotal: number, discount?: Discount): number {
```

Apply a discount to a subtotal.
Percentages are clamped to the 0–100 range.

- **Uses types:** [Discount](#interface-discount)
- **Calls:** [roundCents](#function-roundcents)
- **Called by:** [quote](#function-quote)

### function computeTax

`repo://web/lib/pricing.ts#L24-L26`

```typescript
export function computeTax(amount: number): number {
```

Tax owed on an already-discounted amount.

- **Reads:** [TAX_RATE](#constant-tax_rate)
- **Calls:** [roundCents](#function-roundcents)
- **Called by:** [quote](#function-quote)

### function quote

`repo://web/lib/pricing.ts#L31-L36`

```typescript
export function quote(cart: Cart, discount?: Discount) {
```

Full price breakdown for a cart: subtotal, discount, tax and total.

- **Uses types:** [Discount](#interface-discount), [Cart](#class-cart)
- **Calls:** [applyDiscount](#function-applydiscount), [computeTax](#function-computetax)
- **Called by:** [CartSummary](./components.md#component-cartsummary)
