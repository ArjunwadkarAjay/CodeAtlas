import { roundCents } from "./money.ts";

/** One product line in the shopping cart. */
export interface CartLine {
  sku: string;
  unitPrice: number;
  quantity: number;
}

/**
 * In-memory shopping cart.
 *
 * Lines are keyed by SKU; adding the same SKU twice increases its quantity.
 */
export class Cart {
  private lines = new Map<string, CartLine>();

  /** Add `quantity` units of a product, merging with an existing line. */
  add(sku: string, unitPrice: number, quantity = 1): void {
    const existing = this.lines.get(sku);
    if (existing) {
      existing.quantity += quantity;
    } else {
      this.lines.set(sku, { sku, unitPrice, quantity });
    }
  }

  /** Remove a product line entirely. */
  remove(sku: string): void {
    this.lines.delete(sku);
  }

  /** All lines in insertion order. */
  items(): CartLine[] {
    return [...this.lines.values()];
  }

  /** Sum of unit price × quantity, in cents. */
  subtotal(): number {
    return roundCents(this.items().reduce((sum, l) => sum + l.unitPrice * l.quantity, 0));
  }
}
