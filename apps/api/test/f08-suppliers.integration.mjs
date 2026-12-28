import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { inventoryHttpFixture } from "./f07-http-fixtures.mjs";

export const profile = {
  name: "River Foods", contactName: "A. Patel", email: "purchasing@example.invalid", phone: "+91 1234567890",
  address: "15 River Road", gstin: "23ABCDE1234F1Z5", paymentTerms: "Net 30",
};

test("F08 compiled supplier API validation, permissions, versions and price history", async () => {
  const f = await inventoryHttpFixture("127.0.0.12");
  const root = `${f.root}/suppliers`;
  const supplier = await f.expect(root, f.owner, 201, { body: profile });
  assert.equal((await f.expect(`${root}/${supplier.id}`, f.owner, 200)).paymentTerms, "Net 30");
  assert.equal((await f.expect(`${root}?search=River`, f.owner, 200)).items[0].id, supplier.id);
  await f.expect(root, f.staff, 403);
  const alternate = await f.workspace(f.owner);
  const orgs = f.root.slice(0, f.root.lastIndexOf("/"));
  await f.expect(`${orgs}/${alternate.id}/suppliers/${supplier.id}`, f.owner, 404);
  await f.expect(root, f.owner, 400, { body: { ...profile, gstin: "INVALID" } });
  const product = await f.product("SUPPLIER-HTTP");
  const terms = { supplierSku: "RIVER-001", unitPrice: "0.1234", currency: "INR", minimum: "5", multiple: "5", active: true, leadDays: 4 };
  const mappingUrl = `${root}/${supplier.id}/products`;
  const mapping = await f.expect(mappingUrl, f.owner, 201, { body: { ...terms, variantId: product.variantId } });
  await f.expect(mappingUrl, f.owner, 409, { body: { ...terms, variantId: product.variantId } });
  const editUrl = `${f.root}/supplier-products/${mapping.id}`;
  await f.expect(editUrl, f.owner, 200, { method: "PATCH", body: { ...terms, version: 1, unitPrice: "0.1235" } });
  await f.expect(editUrl, f.owner, 409, { method: "PATCH", body: { ...terms, version: 1 } });
  const prices = await f.expect(`${root}/${supplier.id}/prices`, f.owner, 200);
  assert.deepEqual(prices.items.map((price) => price.unitPrice).sort(), ["0.1234", "0.1235"]);
  await f.expect(`${root}/${supplier.id}/archive`, f.owner, 200, { body: { version: 1 }, key: randomUUID() });
  assert.equal((await f.expect(mappingUrl, f.owner, 200)).items[0].eligible, false);
});
