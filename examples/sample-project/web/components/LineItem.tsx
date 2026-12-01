import { CartLine } from "../lib/cart.ts";
import { formatMoney } from "../lib/money.ts";

/** A single row in the cart table. */
export function LineItem({ line }: { line: CartLine }) {
  return (
    <tr>
      <td>{line.sku}</td>
      <td>{line.quantity}</td>
      <td>{formatMoney(line.unitPrice * line.quantity)}</td>
    </tr>
  );
}
