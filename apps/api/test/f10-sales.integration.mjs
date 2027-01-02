import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { inventoryHttpFixture } from "./f07-http-fixtures.mjs";

test("F10 compiled API verifies sales scope, exact stock movements, and approved returns", async () => {
  const f = await inventoryHttpFixture("127.0.0.16");
  const customers = `${f.root}/customers`;
  const orders = `${f.root}/sales-orders`;
  const sku = await f.product("SALES-HTTP");
  const { id: customerId } = await f.expect(customers, f.sales, 201, { body: {
    name: "HTTP Customer", contactName: "Customer Contact", email: "contact@example.invalid", phone: null, gstin: null,
  } });
  const { id: addressId } = await f.expect(`${customers}/${customerId}/addresses`, f.sales, 201, { body: { label: "Delivery", address: "11 River Road" } });
  await f.expect(`${customers}/${customerId}`, f.staff, 403);
  const unscopedDraft = { customerId, addressId, warehouseId: f.north.id, lines: [{ variantId: sku.variantId, quantity: "100" }] };
  await f.expect(orders, f.sales, 404, { key: randomUUID(), body: unscopedDraft });
  await f.expect(orders, f.sales, 403, { key: randomUUID(), body: {
    ...unscopedDraft, warehouseId: f.central.id, lines: [{ ...unscopedDraft.lines[0], unitPrice: "2.125" }],
  } });
  await f.move(f.owner, "opening-stock", 201, f.opening(sku, f.central.id, { accepted: "100", quarantined: "0" }));
  const { id } = await f.expect(orders, f.owner, 201, { key: randomUUID(), body: {
    ...unscopedDraft, warehouseId: f.central.id, lines: [{ ...unscopedDraft.lines[0], unitPrice: "2.125", discountBps: 500, taxBps: 1800 }],
  } });
  const path = `${orders}/${id}`;
  const detail = (actor = f.owner) => f.expect(path, actor, 200);
  const state = (action, actor, version, body = {}, key = randomUUID()) => f.expect(`${path}/${action}`, actor, 200, { key, body: { version, ...body } });
  const stock = async () => (await f.expect(`${f.inventory}/balances?warehouseId=${f.central.id}&variantId=${sku.variantId}`, f.owner, 200)).items[0];
  const draft = await detail();
  assert.equal(draft.total, "238.21");
  assert.equal(draft.address, "11 River Road");
  assert.equal((await stock()).available, "100");
  const confirmKey = randomUUID();
  await state("confirm", f.owner, draft.version, {}, confirmKey);
  await state("confirm", f.owner, draft.version, {}, confirmKey);
  const reserved = await detail(f.staff);
  assert.equal(reserved.address, undefined);
  assert.equal(reserved.total, undefined);
  assert.equal((await stock()).reserved, "100");
  const allocations = reserved.allocations.map(({ reservationId, batchId, batchCode, quantity }) => ({ reservationId, batchId, batchCode, quantity }));
  await state("pick", f.staff, reserved.version, { allocations });
  await state("pack", f.staff, (await detail(f.staff)).version, { allocations });
  const packed = await detail();
  await f.expect(`${path}/dispatch`, f.staff, 404, { key: randomUUID(), body: { version: packed.version } });
  await state("dispatch", f.owner, packed.version);
  await state("deliver", f.owner, (await detail()).version);
  assert.equal((await stock()).physical, "0");
  const delivered = await detail();
  const reason = "Verified partial customer return";
  const returned = await f.expect(`${path}/returns`, f.sales, 201, { key: randomUUID(), body: {
    version: delivered.version, reference: "CUSTOMER-RMA", reason,
    items: [{ reservationId: allocations[0].reservationId, batchId: allocations[0].batchId, quantity: "5" }],
  } });
  const returnDetail = () => f.expect(`${f.root}/sales-returns/${returned.id}`, f.owner, 200);
  const returnAction = (action, actor, status, body, key = randomUUID()) =>
    f.expect(`${path}/returns/${returned.id}/${action}`, actor, status, { key, body: { reason, ...body } });
  const request = await returnDetail();
  await returnAction("inspect", f.staff, 200, { version: request.version, items: [{ id: request.items[0].id, condition: "damaged", disposition: "quarantine" }] });
  const checked = await returnDetail();
  await returnAction("approve", f.ops, 403, { version: checked.version });
  await f.expect(`${f.root}/sales-return-approval-grants`, f.owner, 200, { method: "PUT", key: randomUUID(), body: {
    warehouseId: f.central.id, membershipId: f.opsId, maximum: "100",
  } });
  await returnAction("approve", f.ops, 200, { version: checked.version });
  const approved = await returnDetail();
  const receiveKey = randomUUID();
  await returnAction("execute", f.staff, 200, { version: approved.version, receivedIntoCustody: true }, receiveKey);
  await returnAction("execute", f.staff, 200, { version: approved.version, receivedIntoCustody: true }, receiveKey);
  const final = await stock();
  assert.deepEqual([final.physical, final.reserved, final.unusable, final.available], ["5", "0", "5", "0"]);
  assert.equal((await returnDetail()).status, "executed");
  const analytics = await f.expect(`${f.root}/analytics/sales?warehouseId=${f.central.id}`,f.owner,200);
  assert.deepEqual([analytics.totals.sales,analytics.totals.returns,analytics.totals.netSales,analytics.totals.cogs,analytics.totals.margin],
    ['201.87','10.10','191.77','190.00','1.77']);
  assert.deepEqual([analytics.totals.orders,analytics.totals.dispatchedOrders,analytics.totals.deliveredOrders],['1','1','1']);
  const salesReport = await f.expect(`${f.root}/analytics/sales?warehouseId=${f.central.id}`,f.sales,200);
  assert.equal(salesReport.totals.netSales,null);
  assert.equal(salesReport.totals.cogs,null);
});
