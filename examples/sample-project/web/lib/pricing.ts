import { Cart } from "./cart.ts";
import { roundCents } from "./money.ts";

/** A percentage discount applied to the whole cart. */
export interface Discount {
  code: string;
  percent: number;
}

// Tax rate applied after discounts.
export const TAX_RATE = 0.08;

/**
 * Apply a discount to a subtotal.
 * Percentages are clamped to the 0–100 range.
 */
export function applyDiscount(subtotal: number, discount?: Discount): number {
  if (!discount) return subtotal;
  const pct = Math.min(100, Math.max(0, discount.percent));
  return roundCents(subtotal * (1 - pct / 100));
}

/** Tax owed on an already-discounted amount. */
export function computeTax(amount: number): number {
  return roundCents(amount * TAX_RATE);
}

/**
 * Full price breakdown for a cart: subtotal, discount, tax and total.
 */
export function quote(cart: Cart, discount?: Discount) {
  const subtotal = cart.subtotal();
  const discounted = applyDiscount(subtotal, discount);
  const tax = computeTax(discounted);
  return { subtotal, discounted, tax, total: discounted + tax };
}
