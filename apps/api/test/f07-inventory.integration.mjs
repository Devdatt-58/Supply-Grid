import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { inventoryHttpFixture } from "./f07-http-fixtures.mjs";

test("F07 inventory HTTP with real sessions and warehouse-scoped authorization", async (context) => {
  const f = await inventoryHttpFixture();
  const { owner, ops, staff, sales, inventory, central, north, expect, move, opening, upload, product, root } = f;
  const main = await product("F07-MAIN");
  const other = await product("F07-NORTH");
  let batch;

  await context.test("commits opening stock once and returns exact quantities and scoped projections", async () => {
    await expect(inventory + "/balances", undefined, 401);
    await move(staff, "opening-stock", 403, opening(main));
    assert.equal((await expect(root, owner, 200)).onboarding.openingStock, false);
    const key = randomUUID();
    const result = await move(owner, "opening-stock", 201, opening(main), key);
    assert.deepEqual(await move(owner, "opening-stock", 201, opening(main), key), result);
    assert.equal((await move(owner, "opening-stock", 409, opening(main, central.id, { accepted: "479" }), key)).code, "IDEMPOTENCY_KEY_CONFLICT");
    await move(owner, "opening-stock", 201, opening(other, north.id));
    assert.equal((await expect(root, owner, 200)).onboarding.openingStock, true);
    const stock = (await expect(inventory + "/balances", staff, 200)).items;
    assert.deepEqual(stock.map(({ physical, reserved, unusable, available, eligible }) => [physical, reserved, unusable, available, eligible]),
      [["500", "0", "20", "480", "480"]]);
    assert.equal((await expect(`${inventory}/variants/${main.variantId}?warehouseId=${central.id}`, staff, 200)).items.length, 1);
    assert.equal((await expect(`${inventory}/balances?warehouseId=${north.id}`, staff, 404)).code, "NOT_FOUND");
    const limited = (await expect(inventory + "/balances", sales, 200)).items;
    assert.equal(limited.length, 1);
    assert.equal(limited[0].eligible, "480");
    assert.equal("physical" in limited[0], false);
    await expect(inventory + "/movements", sales, 403);
    batch = (await expect(`${inventory}/batches?warehouseId=${central.id}`, owner, 200)).items[0];
    assert.equal(batch.unitCost, "2.00");
    assert.equal("unitCost" in (await expect(inventory + "/batches", staff, 200)).items[0], false);
    assert.equal((await expect(inventory + "/movements", staff, 200)).items[0].kind, "OPENING_STOCK");
  });

  await context.test("CSV maps explicitly, commits atomically and replays concurrent confirmation", async () => {
    const imported = await product("F07-CSV");
    const csv = "SKU,Basis,Accepted,Quarantine\nF07-CSV,pack,2,1\n";
    const map = { sku: 0, basis: 1, accepted: 2, quarantined: 3 };
    assert.deepEqual((await upload(csv, undefined)).headers, ["SKU", "Basis", "Accepted", "Quarantine"]);
    await upload(csv + "F07-CSV,pack,2,1\n", map, 422);
    await upload(csv, map, 403, staff);
    const preview = await upload(csv, map);
    assert.deepEqual(preview.items, [{ sku: "F07-CSV", accepted: "10", quarantined: "5", batchCode: null }]);
    const key = randomUUID();
    const path = `opening-stock/imports/${preview.id}/confirm`;
    const concurrent = await Promise.all(Array.from({ length: 2 }, () => move(owner, path, 200, { confirmed: true }, key)));
    assert.deepEqual(concurrent[0], concurrent[1]);
    await move(owner, path, 409, { confirmed: true });
    const importedStock = (await expect(`${inventory}/variants/${imported.variantId}`, owner, 200)).items[0];
    assert.deepEqual([importedStock.physical, importedStock.unusable, importedStock.available], ["15", "5", "10"]);

    async function editPack(variantId, status) {
      const route=`${root}/variants/${variantId}`;
      const variant=await expect(route,owner,200);
      return expect(route,owner,status,{ method:"PATCH",body:{
        action:"edit",version:variant.version,productVersion:1,
        variant:{barcode:null,unitId:variant.unitId,packMultiple:"6",weightMg:null,attributes:{},
          purchasePrice:null,sellingPrice:null,currency:null},
      } });
    }
    await editPack(imported.variantId,409);
    const pending = await product("F07-STALE");
    const stale = await upload("SKU,Basis,Accepted,Quarantine\nF07-STALE,pack,2,0\n",map);
    await editPack(pending.variantId,200);
    await move(owner,`opening-stock/imports/${stale.id}/confirm`,409,{confirmed:true});
    assert.deepEqual((await expect(`${inventory}/variants/${pending.variantId}`,owner,200)).items,[]);
  });

  await context.test("rejects self-approval, enforces delegated amount, applies and reconciles a count", async () => {
    const count = await move(staff, "reconciliations", 201, {
      batchId: batch.id, version: batch.version, quantity: "495", kind: "count", reason: "Cycle count", evidence: "Sheet 001",
    });
    const approve = `adjustments/${count.id}/approve`;
    const decision = { version: 1, reason: "Verified discrepancy" };
    await move(owner, approve, 403, decision);
    await move(ops, approve, 403, decision);
    const grant = { warehouseId: central.id, membershipId: f.opsId, role: "operations_manager", currency: "INR" };
    await move(owner, "approval-grants", 200, { ...grant, maximum: "9.99" }, randomUUID(), "PUT");
    await move(ops, approve, 403, decision);
    await move(owner, "approval-grants", 200, { ...grant, maximum: "10.00" }, randomUUID(), "PUT");
    const reviewing = (await expect(inventory + "/adjustments", ops, 200)).items.find((item) => item.id === count.id);
    assert.equal(reviewing.canApprove, true);
    await move(ops, approve, 200, decision);
    const row = (await expect(`${inventory}/variants/${main.variantId}`, staff, 200)).items[0];
    assert.equal(row.physical, "495");
    const recon = (await expect(`${inventory}/reconciliation?search=F07-MAIN`, staff, 200)).items[0];
    assert.deepEqual([recon.lotsMatch, recon.ledgerMatches, recon.reservationsMatch], [true, true, true]);
  });

  await context.test("inspects unusable stock and restores it against the current version", async () => {
    const grant = { warehouseId: central.id, membershipId: f.opsId, role: "operations_manager", currency: "INR", maximum: "100" };
    await move(owner, "approval-grants", 200, grant, randomUUID(), "PUT");
    const loadLot = async () => (await expect(`${inventory}/batches?batchId=${batch.id}`, staff, 200)).items[0];
    const inspect = await move(staff, "adjustments", 201, { batchId: batch.id, version: (await loadLot()).version,
      quantity: "5", kind: "inspect", reason: "Inspection passed", evidence: "Inspection A" });
    await move(ops, `adjustments/${inspect.id}/approve`, 200, { reason: "Inspection verified", version: 1 });
    const restore = await move(staff, "adjustments", 201, { batchId: batch.id, version: (await loadLot()).version,
      quantity: "5", kind: "restore", reason: "Return to sellable", evidence: "Inspection A" });
    await move(ops, `adjustments/${restore.id}/approve`, 200, { reason: "Restoration verified", version: 1 });
    assert.deepEqual([(await loadLot()).physical, (await loadLot()).unusable], ["495", "15"]);
  });

  await context.test("confirmed write-off removes unusable custody and thresholds use eligible stock", async () => {
    const [lot] = (await expect(`${inventory}/batches?batchId=${batch.id}`, staff, 200)).items;
    const writeOff = await move(staff, "adjustments", 201, { batchId: batch.id, version: lot.version,
      quantity: "5", kind: "write-off", reason: "Damaged quantity disposed", evidence: "Disposal docket A" });
    await move(ops, `adjustments/${writeOff.id}/approve`, 200, { reason: "Disposal record verified", version: 1 });
    const [balance] = (await expect(`${inventory}/variants/${main.variantId}`, staff, 200)).items;
    assert.deepEqual([balance.physical, balance.unusable, balance.eligible], ["490", "10", "480"]);
    const policy = { warehouseId: central.id, variantId: main.variantId, minShelfLife: 0, reorderPoint: "480" };
    await move(staff, "policies", 403, policy, randomUUID(), "PUT");
    await move(owner, "policies", 200, policy, randomUUID(), "PUT");
    const [low] = (await expect(`${inventory}/low-stock?search=F07-MAIN`, sales, 200)).items;
    assert.equal(low.eligible, "480");
    assert.equal("physical" in low, false);
  });

  await context.test("unknown monetary exposure denies application while delegated rejection remains auditable", async () => {
    const sku = await product("F07-UNCOSTED");
    const input = opening(sku, central.id, { accepted: "10", quarantined: "0", unitCost: undefined, currency: undefined });
    await move(owner, "opening-stock", 201, input);
    const [lot] = (await expect(`${inventory}/batches?variantId=${sku.variantId}`, staff, 200)).items;
    const count = await move(staff, "reconciliations", 201, { batchId: lot.id, version: lot.version, quantity: "9",
      kind: "count", reason: "Uncosted loss", evidence: "Physical count record" });
    await move(ops, `adjustments/${count.id}/approve`, 403, { reason: "Cannot cost the loss", version: 1 });
    await move(ops, `adjustments/${count.id}/reject`, 200, { reason: "Await verified valuation", version: 1 });
    const [row] = (await expect(`${inventory}/variants/${sku.variantId}`, staff, 200)).items;
    assert.equal(row.physical, "10");
    const [history] = (await expect(`${inventory}/adjustments?variantId=${sku.variantId}`, staff, 200)).items;
    assert.equal(history.status, "rejected");
    assert.equal(history.decisionReason, "Await verified valuation");
  });

  await context.test("warehouse assignment revocation removes inventory access and reservations stay gated", async () => {
    await f.assign(f.staffId, []);
    assert.deepEqual((await expect(inventory + "/balances", staff, 200)).items, []);
    await expect(`${inventory}/batches?warehouseId=${central.id}`, staff, 404);
    assert.deepEqual((await expect(inventory + "/reservations", owner, 200)).items, []);
    await move(owner, "reservations", 404, { quantity: "1" });
  });
});
