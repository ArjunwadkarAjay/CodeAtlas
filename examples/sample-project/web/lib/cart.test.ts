import { test } from "node:test";
import assert from "node:assert/strict";
import { Cart } from "./cart.ts";

test("adding the same sku merges quantity", () => {
  const cart = new Cart();
  cart.add("a", 100);
  cart.add("a", 100, 2);
  assert.equal(cart.items()[0].quantity, 3);
  assert.equal(cart.subtotal(), 300);
});
