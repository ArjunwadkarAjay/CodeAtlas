import { test } from "node:test";
import assert from "node:assert/strict";
import { Cart } from "./cart.ts";
import { applyDiscount, computeTax, quote } from "./pricing.ts";

test("applyDiscount clamps percent", () => {
  assert.equal(applyDiscount(1000, { code: "X", percent: 150 }), 0);
  assert.equal(applyDiscount(1000, { code: "Y", percent: 10 }), 900);
});

test("computeTax uses TAX_RATE", () => {
  assert.equal(computeTax(1000), 80);
});

test("quote totals a cart", () => {
  const cart = new Cart();
  cart.add("tea", 450, 2);
  const q = quote(cart);
  assert.equal(q.subtotal, 900);
  assert.equal(q.total, 972);
});
