import { Cart } from "../lib/cart.ts";
import { formatMoney } from "../lib/money.ts";
import { quote, Discount } from "../lib/pricing.ts";

/** Props for {@link CartSummary}. */
export interface CartSummaryProps {
  cart: Cart;
  discount?: Discount;
}

/**
 * Renders the price breakdown shown beside the checkout form.
 */
export function CartSummary({ cart, discount }: CartSummaryProps) {
  const q = quote(cart, discount);
  return (
    <dl className="summary">
      <dt>Subtotal</dt><dd>{formatMoney(q.subtotal)}</dd>
      <dt>Tax</dt><dd>{formatMoney(q.tax)}</dd>
      <dt>Total</dt><dd>{formatMoney(q.total)}</dd>
    </dl>
  );
}
