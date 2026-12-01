import { Cart } from "../../lib/cart.ts";
import { CartSummary } from "../../components/CartSummary.tsx";
import { LineItem } from "../../components/LineItem.tsx";

/**
 * Checkout page: lists the cart and the price summary.
 */
export default function CheckoutPage() {
  const cart = loadCart();
  return (
    <main>
      <table>{cart.items().map((l) => <LineItem key={l.sku} line={l} />)}</table>
      <CartSummary cart={cart} />
    </main>
  );
}

/** Build the demo cart shown on the page. */
function loadCart(): Cart {
  const cart = new Cart();
  cart.add("coffee", 1299);
  cart.add("mug", 850, 2);
  return cart;
}
