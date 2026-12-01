/**
 * Money helpers. All amounts are integer cents to avoid float rounding.
 */

/** Currency codes the shop accepts. */
export type Currency = "USD" | "EUR" | "INR";

/**
 * Format an amount of cents for display.
 * @param cents amount in minor units
 * @param currency ISO currency code
 * @returns a human readable string such as "$12.50"
 */
export function formatMoney(cents: number, currency: Currency = "USD"): string {
  const symbol = currency === "USD" ? "$" : currency === "EUR" ? "€" : "₹";
  return `${symbol}${(cents / 100).toFixed(2)}`;
}

/** Round a fractional cent value half-up to whole cents. */
export function roundCents(value: number): number {
  return Math.floor(value + 0.5);
}
