const assert = require("node:assert/strict");
const { test } = require("node:test");
const { stockQuantitySchema, positiveStockQuantitySchema, signedStockDeltaSchema, inventoryMoneySchema } = require("../dist/index.js");

test("inventory quantities and signed ledger deltas preserve the exact bigint range", () => {
  const max = "9223372036854775807";
  assert.equal(stockQuantitySchema.parse(max), max);
  assert.equal(signedStockDeltaSchema.parse("-" + max), "-" + max);
  assert.equal(stockQuantitySchema.parse("0"), "0");
  for (const quantity of [1, "01", "+1", "-1", "1.0", "9223372036854775808"]) {
    assert.equal(stockQuantitySchema.safeParse(quantity).success, false);
  }
  assert.equal(positiveStockQuantitySchema.safeParse("0").success, false);
  assert.equal(signedStockDeltaSchema.safeParse("-0").success, false);
});

test("inventory cost uses exact bounded decimal text", () => {
  assert.equal(inventoryMoneySchema.parse("0.0001"), "0.0001");
  for (const amount of [0.25, "0.00001", "-1.0", "1e2", "100000000000000"]) {
    assert.equal(inventoryMoneySchema.safeParse(amount).success, false);
  }
});
