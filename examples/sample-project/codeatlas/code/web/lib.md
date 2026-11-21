---
type: "module"
title: "web/lib"
generated:
  by: "code-atlas/0.1.0"
  at: "2026-11-21T11:59:29.465Z"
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
| [cart.ts](#cartts) | TypeScript | 10 |  |
| [money.ts](#moneyts) | TypeScript | 3 | Money helpers. All amounts are integer cents to avoid float rounding. |
| [pricing.test.ts](#pricingtestts) _(test)_ | TypeScript | 0 |  |
| [pricing.ts](#pricingts) | TypeScript | 7 |  |

## Dependencies

- **Uses:** [services/shipping](../services/shipping.md) (1), [services/inventory/inventory](../services/inventory/inventory.md) (1)
- **Used by:** [web/components](./components.md) (18), [web/app/checkout](./app/checkout.md) (7)

## api.ts

Source: `repo://web/lib/api.ts`

Clients for the back-end services.

### constant INVENTORY_URL

`repo://web/lib/api.ts#L5`

```typescript
INVENTORY_URL = "http://inventory:8000"
```

_No docstring._

- **Read by:** [fetchStock](#function-fetchstock)

### constant SHIPPING_URL

`repo://web/lib/api.ts#L6`

```typescript
SHIPPING_URL = "http://shipping:8080"
```

_No docstring._

- **Read by:** [fetchShippingRate](#function-fetchshippingrate)

### function fetchStock

`repo://web/lib/api.ts#L9-L12`

```typescript
async function fetchStock(sku: string): Promise<number> {
```

Available stock for one SKU, from the inventory service.

- **Reads:** [INVENTORY_URL](#constant-inventory_url)
- **HTTP calls:** [get_stock](../services/inventory/inventory.md#function-get_stock) (GET /stock/{})

### function fetchShippingRate

`repo://web/lib/api.ts#L15-L18`

```typescript
async function fetchShippingRate(weightGrams: number, country: string): Promise<number> {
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
- **Imported by:** [page.tsx](./app/checkout.md#pagetsx), [CartSummary.tsx](./components.md#cartsummarytsx), [LineItem.tsx](./components.md#lineitemtsx), [pricing.ts](#pricingts)

### interface CartLine

`repo://web/lib/cart.ts#L4-L8`

```typescript
interface CartLine {
```

One product line in the shopping cart.

- **Type used by:** [LineItem](./components.md#component-lineitem), [Cart.lines](#field-cartlines), [Cart.items](#method-cartitems)

#### field CartLine.sku

`repo://web/lib/cart.ts#L5`

```typescript
sku: string
```

_No docstring._

- **Read by:** [CheckoutPage](./app/checkout.md#component-checkoutpage), [LineItem](./components.md#component-lineitem)

#### field CartLine.unitPrice

`repo://web/lib/cart.ts#L6`

```typescript
unitPrice: number
```

_No docstring._

- **Read by:** [LineItem](./components.md#component-lineitem), [Cart.subtotal](#method-cartsubtotal)

#### field CartLine.quantity

`repo://web/lib/cart.ts#L7`

```typescript
quantity: number
```

_No docstring._

- **Read by:** [LineItem](./components.md#component-lineitem), [Cart.subtotal](#method-cartsubtotal)
- **Written by:** [Cart.add](#method-cartadd)

### class Cart

`repo://web/lib/cart.ts#L15-L42`

```typescript
class Cart {
```

In-memory shopping cart.

Lines are keyed by SKU; adding the same SKU twice increases its quantity.

- **Instantiated by:** [loadCart](./app/checkout.md#function-loadcart)
- **Type used by:** [loadCart](./app/checkout.md#function-loadcart), [CartSummaryProps.cart](./components.md#field-cartsummarypropscart), [quote](#function-quote)

#### field Cart.lines

`repo://web/lib/cart.ts#L16`

```typescript
private lines = new Map<string, CartLine>()
```

_No docstring._

- **Uses types:** [CartLine](#interface-cartline)
- **Read by:** [Cart.add](#method-cartadd), [Cart.remove](#method-cartremove), [Cart.items](#method-cartitems)

#### method Cart.add

`repo://web/lib/cart.ts#L19-L26`

```typescript
add(sku: string, unitPrice: number, quantity = 1): void {
```

Add `quantity` units of a product, merging with an existing line.

- **Writes:** [CartLine.quantity](#field-cartlinequantity)
- **Reads:** [Cart.lines](#field-cartlines)
- **Called by:** [loadCart](./app/checkout.md#function-loadcart)

#### method Cart.remove

`repo://web/lib/cart.ts#L29-L31`

```typescript
remove(sku: string): void {
```

Remove a product line entirely.

- **Reads:** [Cart.lines](#field-cartlines)

#### method Cart.items

`repo://web/lib/cart.ts#L34-L36`

```typescript
items(): CartLine[] {
```

All lines in insertion order.

- **Uses types:** [CartLine](#interface-cartline)
- **Reads:** [Cart.lines](#field-cartlines)
- **Called by:** [CheckoutPage](./app/checkout.md#component-checkoutpage), [Cart.subtotal](#method-cartsubtotal)

#### method Cart.subtotal

`repo://web/lib/cart.ts#L39-L41`

```typescript
subtotal(): number {
```

Sum of unit price × quantity, in cents.

- **Calls:** [roundCents](#function-roundcents), [Cart.items](#method-cartitems)
- **Reads:** [CartLine.unitPrice](#field-cartlineunitprice), [CartLine.quantity](#field-cartlinequantity)
- **Called by:** [CartSummary](./components.md#component-cartsummary), [quote](#function-quote)

## money.ts

Source: `repo://web/lib/money.ts`

Money helpers. All amounts are integer cents to avoid float rounding.

- **Imported by:** [CartSummary.tsx](./components.md#cartsummarytsx), [LineItem.tsx](./components.md#lineitemtsx), [cart.ts](#cartts), [pricing.ts](#pricingts)

### union Currency

`repo://web/lib/money.ts#L6`

```typescript
type Currency = "USD" | "EUR" | "INR";
```

Currency codes the shop accepts.

- **Type used by:** [formatMoney](#function-formatmoney)

### function formatMoney

`repo://web/lib/money.ts#L14-L17`

```typescript
function formatMoney(cents: number, currency: Currency = "USD"): string {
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
function roundCents(value: number): number {
```

Round a fractional cent value half-up to whole cents.

- **Called by:** [Cart.subtotal](#method-cartsubtotal), [applyDiscount](#function-applydiscount), [computeTax](#function-computetax)

## pricing.test.ts

Source: `repo://web/lib/pricing.test.ts` · test file

## pricing.ts

Source: `repo://web/lib/pricing.ts`

- **Tested by:** [pricing.test.ts](#pricingtestts)
- **Imports:** [cart.ts](#cartts), [money.ts](#moneyts)
- **Imported by:** [CartSummary.tsx](./components.md#cartsummarytsx)

### interface Discount

`repo://web/lib/pricing.ts#L5-L8`

```typescript
interface Discount {
```

A percentage discount applied to the whole cart.

- **Type used by:** [CartSummaryProps.discount](./components.md#field-cartsummarypropsdiscount), [applyDiscount](#function-applydiscount), [quote](#function-quote)

#### field Discount.code

`repo://web/lib/pricing.ts#L6`

```typescript
code: string
```

_No docstring._

#### field Discount.percent

`repo://web/lib/pricing.ts#L7`

```typescript
percent: number
```

_No docstring._

- **Read by:** [applyDiscount](#function-applydiscount)

### constant TAX_RATE

`repo://web/lib/pricing.ts#L11`

```typescript
TAX_RATE = 0.08
```

Tax rate applied after discounts.

- **Read by:** [computeTax](#function-computetax)

### function applyDiscount

`repo://web/lib/pricing.ts#L17-L21`

```typescript
function applyDiscount(subtotal: number, discount?: Discount): number {
```

Apply a discount to a subtotal.
Percentages are clamped to the 0–100 range.

- **Calls:** [roundCents](#function-roundcents)
- **Uses types:** [Discount](#interface-discount)
- **Reads:** [Discount.percent](#field-discountpercent)
- **Called by:** [quote](#function-quote)

### function computeTax

`repo://web/lib/pricing.ts#L24-L26`

```typescript
function computeTax(amount: number): number {
```

Tax owed on an already-discounted amount.

- **Calls:** [roundCents](#function-roundcents)
- **Reads:** [TAX_RATE](#constant-tax_rate)
- **Called by:** [quote](#function-quote)

### function quote

`repo://web/lib/pricing.ts#L31-L36`

```typescript
function quote(cart: Cart, discount?: Discount) {
```

Full price breakdown for a cart: subtotal, discount, tax and total.

- **Calls:** [applyDiscount](#function-applydiscount), [computeTax](#function-computetax), [Cart.subtotal](#method-cartsubtotal)
- **Uses types:** [Cart](#class-cart), [Discount](#interface-discount)
- **Called by:** [CartSummary](./components.md#component-cartsummary)
