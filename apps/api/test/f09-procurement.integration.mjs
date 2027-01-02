import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { inventoryHttpFixture } from "./f07-http-fixtures.mjs";

const reason = "Verified against the purchasing record";
const supplierData = { name: "River Wholesale", contactName: null, email: null, phone: null, address: null, gstin: null, paymentTerms: "Net 30" };
const terms = { supplierSku: "RIVER-01", unitPrice: "2.1234", currency: "INR", minimum: "5", multiple: "5", active: true, leadDays: 3 };

test("F09 compiled purchase workflow, financial projections, custody and return history", async () => {
  const f = await inventoryHttpFixture("127.0.0.15");
  const { owner, staff, ops, sales, root, central, north } = f;
  const orders = root + "/purchase-orders";
  const act = (id, route, actor, status, body, key = randomUUID()) => f.expect(`${orders}/${id}/${route}`, actor, status, { body, key });
  const detail = (id, actor = owner) => f.expect(`${orders}/${id}`, actor, 200);
  const supplier = await f.expect(root + "/suppliers", owner, 201, { body: supplierData });
  const product = await f.product("HTTP-PROCUREMENT");
  const mapping = await f.expect(`${root}/suppliers/${supplier.id}/products`, owner, 201, { body: { ...terms, variantId: product.variantId } });
  const draft = { supplierId: supplier.id, warehouseId: central.id, expectedOn: null, notes: "Confidential pricing discussion",
    lines: [{ mappingId: mapping.id, quantity: "500", taxBps: 1800, discountBps: 500 }] };
  const disabled = await f.expect(orders, owner, 400, { key: randomUUID(), body: { ...draft, total: "0.01" } });
  assert.equal(disabled.code, "VALIDATION_ERROR");
  await f.expect(orders, staff, 403, { key: randomUUID(), body: draft });
  const { id } = await f.expect(orders, owner, 201, { key: randomUUID(), body: draft });
  let order = await detail(id);
  assert.deepEqual([order.total, order.discount, order.tax], ["1190.16", "53.09", "181.55"]);
  await act(id, "submit", owner, 200, { version: order.version });
  order = await detail(id);
  await act(id, "approve", owner, 403, { version: order.version, reason });
  await act(id, "approve", ops, 403, { version: order.version, reason });
  assert.equal((await detail(id, ops)).approvalAmount, undefined);
  const delegate = (maximum) => f.expect(root + "/purchase-approval-grants", owner, 200, {
    key: randomUUID(), method: "PUT", body: { warehouseId: central.id, membershipId: f.opsId, maximum },
  });
  await delegate("1190.15");
  await act(id, "approve", ops, 403, { version: order.version, reason });
  await delegate("1190.16");
  const decision = await detail(id, ops);
  assert.deepEqual([decision.approvalAmount, decision.total, decision.notes, decision.items[0].unitPrice], ["1190.16", undefined, undefined, undefined]);
  await act(id, "approve", ops, 200, { version: order.version, reason });
  order = await detail(id);
  await act(id, "send", owner, 200, { version: order.version });
  order = await detail(id);
  const staffOrder = await detail(id, staff);
  for (const amount of ["total", "tax", "notes", "approvalAmount"]) assert.equal(staffOrder[amount], undefined);
  await f.expect(`${orders}/${id}`, sales, 403);
  const outside = await f.expect(orders, owner, 201, { key: randomUUID(), body: { ...draft, warehouseId: north.id } });
  await f.expect(`${orders}/${outside.id}`, staff, 404);
  assert.equal((await f.expect(f.inventory + "/balances", owner, 200)).items.length, 0);
  const receiptCommand = { version: order.version, supplierDocument: "HTTP-BILL-001", lines: [{
    itemId: order.items[0].id, accepted: "480", quarantined: "10", rejected: "10", batchCode: null, manufacturedOn: null, expiresOn: null,
  }] };
  const receiptKey = randomUUID();
  const receiptRef = await act(id, "receipts", staff, 200, receiptCommand, receiptKey);
  assert.deepEqual(await act(id, "receipts", staff, 200, receiptCommand, receiptKey), receiptRef);
  assert.equal((await act(id, "receipts", staff, 409, receiptCommand)).code, "DUPLICATE_RECEIPT");
  const receipt = await f.expect(`${root}/goods-receipts/${receiptRef.id}`, staff, 200);
  const counts = (await detail(id)).items[0];
  assert.deepEqual([counts.accepted, counts.pending, counts.rejected], ["480", "10", "10"]);
  const [position] = (await f.expect(f.inventory + "/balances", owner, 200)).items;
  assert.deepEqual([position.physical, position.unusable, position.available], ["490", "10", "480"]);
  await act(id, "inspection", staff, 200, { version: (await detail(id)).version, receiptItemId: receipt.items[0].id, quantity: "10", disposition: "rejected", reason });
  const purchaseReturn = await act(id, "returns", owner, 200, {
    version: (await detail(id)).version, reason, supplierReference: "HTTP-RETURN",
    lines: [{ receiptItemId: receipt.items[0].id, lotId: receipt.items[0].heldLot, quantity: "10", disposition: "rejected", condition: "unusable" }],
  });
  await act(id, "return-approve", ops, 200, { version: (await detail(id)).version, returnId: purchaseReturn.id, reason });
  await act(id, "return-execute", staff, 200, { version: (await detail(id)).version, returnId: purchaseReturn.id, reason });
  const [returned] = (await f.expect(`${orders}/${id}/returns`, staff, 200)).items;
  assert.deepEqual([returned.status, returned.items[0].quantity], ["executed", "10"]);
  assert.equal(returned.approvalAmount, undefined);
  const timeline = await f.expect(`${orders}/${id}/timeline`, staff, 200);
  assert.equal(timeline.items.find((item) => item.action === "approve").reason, undefined);
  await act(id, "close", owner, 200, { version: (await detail(id)).version, reason });
  assert.equal((await detail(id)).status, "closed");
  assert.ok((await f.expect(`${root}/suppliers/${supplier.id}/purchase-history`, owner, 200)).items.some((item) => item.id === id));
  const report = await f.expect(`${root}/analytics/procurement?warehouseId=${central.id}`,owner,200);
  assert.deepEqual([report.totals.issued,report.totals.receipts,report.totals.expenditure],['1','1','1019.23']);
  assert.deepEqual([report.rows[0].values.received,report.rows[0].values.rejected,report.rows[0].values.pendingInspection],['490','20','0']);
  const quality = await f.expect(`${root}/analytics/suppliers?warehouseId=${central.id}`,owner,200);
  assert.equal(quality.rows.find(row=>row.resourceId===supplier.id).values.onTime,null);
  await f.expect(`${root}/analytics/procurement?warehouseId=${central.id}`,staff,403);
});
