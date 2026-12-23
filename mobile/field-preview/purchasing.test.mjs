import { test } from "node:test";
import assert from "node:assert/strict";
import {
  parsePurchaseSeed,
  suggestedProduct,
  quantity,
  validDue,
  stockPlan,
  rankedOffers,
  purchaseCosts,
  canReceive,
  canUse,
  remaining,
} from "../src/field-preview/purchasingRules.ts";
const pid = "11111111-1111-4111-8111-111111111111";
const product = {
  id: pid,
  name: "Roof sheet",
  unit: "sheets",
  stock: 8,
  unit_cost: 45,
  sku: "ROOF-1",
};
const snapshot = (orders = []) => ({
  products: [product],
  offers: [],
  orders,
  movements: [],
});
const order = (status, quantity = 12, received = 0) => ({
  id: "22222222-2222-4222-8222-222222222222",
  product_id: pid,
  supplier: "Synthetic supplier",
  unit_cost: 45,
  quantity,
  received,
  status,
  due_date: null,
  reference: "PO-TEST",
  created_at: "2026-12-23T09:00:00Z",
});
test("chat quantity parsing selects only an unambiguous real product", () => {
  const parsed = parsePurchaseSeed("We need another 20 sheets for Bankstown.");
  assert.deepEqual(parsed, { quantity: 20, term: "sheets" });
  assert.equal(suggestedProduct([product], parsed.term), pid);
  assert.equal(
    suggestedProduct([product, { ...product, id: "other" }], parsed.term),
    null,
  );
  assert.equal(parsePurchaseSeed("WO-101 at 20 Smith St").quantity, null);
  assert.equal(parsePurchaseSeed("another 0 sheets").quantity, null);
});
test("20 sheets with 8 available needs exactly 12", () => {
  assert.deepEqual(stockPlan(snapshot(), pid, 20), {
    stock: 8,
    outstanding: 0,
    missing: 12,
  });
  assert.deepEqual(stockPlan(snapshot(), pid, 5), {
    stock: 8,
    outstanding: 0,
    missing: 0,
  });
});
test("draft, approved, ordered and partial outstanding suppress duplicate purchasing", () => {
  for (const status of ["draft", "approved", "ordered", "partial"])
    assert.equal(
      stockPlan(snapshot([order(status, 12, 4)]), pid, 20).missing,
      4,
    );
  assert.equal(
    stockPlan(snapshot([order("draft", 4), order("ordered", 8)]), pid, 20)
      .missing,
    0,
  );
  assert.equal(
    stockPlan(
      snapshot([order("cancelled"), order("received", 12, 12)]),
      pid,
      20,
    ).missing,
    12,
  );
  assert.equal(
    stockPlan(
      snapshot([{ ...order("ordered"), product_id: "unrelated" }]),
      pid,
      20,
    ).missing,
    12,
  );
});
test("partial receipts move value from remaining commitment to received without double counting", () => {
  assert.deepEqual(purchaseCosts([order("ordered")]), {
    draft: 0,
    committed: 540,
    received: 0,
  });
  assert.deepEqual(purchaseCosts([order("partial", 12, 5)]), {
    draft: 0,
    committed: 315,
    received: 225,
  });
  assert.deepEqual(purchaseCosts([order("received", 12, 12)]), {
    draft: 0,
    committed: 0,
    received: 540,
  });
  assert.deepEqual(purchaseCosts([order("draft"), order("cancelled")]), {
    draft: 540,
    committed: 0,
    received: 0,
  });
  assert.deepEqual(purchaseCosts([order("cancelled", 12, 5)]), {
    draft: 0,
    committed: 0,
    received: 225,
  });
});
test("receipts update current stock while reducing outstanding exactly once", () => {
  const before = snapshot([order("ordered")]);
  const after = {
    ...snapshot([order("partial", 12, 5)]),
    products: [{ ...product, stock: 13 }],
  };
  assert.equal(stockPlan(before, pid, 20).missing, 0);
  assert.equal(stockPlan(after, pid, 20).missing, 0);
  assert.equal(
    stockPlan({ ...after, products: [{ ...product, stock: 10 }] }, pid, 20)
      .missing,
    3,
  );
});
test("supplier comparisons use lowest valid recorded price then lead time without mutating source", () => {
  const a = {
    id: "a",
    product_id: pid,
    supplier: "A",
    unit_cost: 50,
    lead_days: 1,
  };
  const b = { ...a, id: "b", supplier: "B", unit_cost: 40, lead_days: 3 };
  const c = { ...b, id: "c", lead_days: 1 };
  const data = {
    ...snapshot(),
    offers: [
      a,
      b,
      c,
      { ...a, id: "other", product_id: "other", unit_cost: 1 },
      { ...a, id: "bad", unit_cost: NaN },
    ],
  };
  assert.deepEqual(
    rankedOffers(data, pid).map((o) => o.id),
    ["c", "b", "a"],
  );
  assert.equal(data.offers[0].id, "a");
});
test("quantity, dates, over-receipts and unavailable-stock usage are rejected", () => {
  for (const value of [
    "",
    "0",
    "-1",
    "1e3",
    "NaN",
    "Infinity",
    "1.0001",
    "1000001",
  ])
    assert.equal(quantity(value), null, value);
  assert.equal(quantity("0", true), 0);
  assert.equal(quantity("2.125"), 2.125);
  assert.equal(validDue("2026-02-29"), false);
  assert.equal(validDue("2028-02-29"), true);
  assert.equal(validDue("2026-1-2"), false);
  assert.equal(validDue(""), true);
  assert.equal(canReceive(order("partial", 12, 5), 7), true);
  assert.equal(canReceive(order("partial", 12, 5), 8), false);
  for (const status of ["draft", "approved", "cancelled", "received"])
    assert.equal(canReceive(order(status), 1), false);
  assert.equal(canReceive(order("ordered"), 0), false);
  assert.equal(canUse(8, 9), false);
  assert.equal(canUse(8, 8), true);
  assert.equal(canUse(8, NaN), false);
  assert.equal(remaining(order("partial", 0.3, 0.1)), 0.2);
});
