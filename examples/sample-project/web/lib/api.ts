/**
 * Clients for the back-end services.
 */

const INVENTORY_URL = "http://inventory:8000";
const SHIPPING_URL = "http://shipping:8080";

/** Available stock for one SKU, from the inventory service. */
export async function fetchStock(sku: string): Promise<number> {
  const res = await fetch(`${INVENTORY_URL}/stock/${sku}`);
  return (await res.json()).available;
}

/** Cheapest shipping quote in cents, from the shipping service. */
export async function fetchShippingRate(weightGrams: number, country: string): Promise<number> {
  const res = await fetch(`${SHIPPING_URL}/rates`, { method: "POST", body: JSON.stringify({ WeightGrams: weightGrams, Country: country }) });
  return (await res.json()).cents;
}
