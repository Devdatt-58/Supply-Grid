import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import type { Client } from "pg";
import { fixtureMember, fixtureVariant, fixtureWarehouse, fixtureWorkspace, requestId, type CommercialFixture } from "./supplier-fixtures.js";
import { connectTenantFixtureRuntime, withTenantFixtureMigrator } from "./tenant-fixtures.js";

type Reference = { id: string };
type Transfer = Reference & { version: number; status: string; allocations: { reservationId: string }[];
  lots: { id: string; batchCode: string; expiresOn: string; unitCost?: string; quantity: string; outstanding: string; quarantined: string; lost: string }[] };

async function data<T>(client: Client, sql: string, values: unknown[]) {
  const { rows } = await client.query<{ data: T }>(sql, values);
  return rows[0]!.data;
}

test("F11 restricted transfers conserve stock and enforce dual warehouse authority", async (context) => {
  const client = await connectTenantFixtureRuntime();
  const peer = await connectTenantFixtureRuntime();
  try {
    const owner = await fixtureWorkspace(client);
    const other = await fixtureWorkspace(peer);
    const operations = await fixtureMember(client, owner, "operations_manager");
    const sourceOperator = await fixtureMember(client, owner, "warehouse_manager");
    const destinationOperator = await fixtureMember(client, owner, "warehouse_manager");
    const source = await fixtureWarehouse(client, owner, "TRANSFER-SRC");
    const dest = await fixtureWarehouse(client, owner, "TRANSFER-DST");
    const foreign = await fixtureWarehouse(peer, other, "TRANSFER-FOREIGN");
    const variant = await fixtureVariant(client, owner, "TRANSFER-TRACKED", true);
    const unstocked = await fixtureVariant(client, owner, "TRANSFER-EMPTY");
    for (const [actor, location] of [[sourceOperator.member, source], [destinationOperator.member, dest]] as const) {
      const { revision } = await data<{ revision: string }>(client, "SELECT public.f06_member_locations($1,$2,$3) AS data", [owner.org, owner.session, actor]);
      await client.query("SELECT public.f06_replace_locations($1,$2,$3,$4,$5,$6)", [owner.org, owner.session, actor, [location], revision, requestId]);
    }
    const manufacture = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
    const expiry = new Date(Date.now() + 120 * 86_400_000).toISOString().slice(0, 10);
    for (const [warehouseId, quantity] of [[source, "800"], [dest, "50"]] as const) {
      await client.query("SELECT public.f07_write($1,$2,'opening',$3,$4,$5)", [owner.org, owner.session, {
        confirmed: true, source: "Inventory intake", reason: "Verified transfer baseline", lines: [{ warehouseId, variantId: variant.variantId,
          accepted: quantity, quarantined: "0", basis: "base", batchCode: "LOT-A", manufacturedOn: manufacture, expiresOn: expiry,
          unitCost: "1.75", currency: "INR" }],
      }, randomUUID(), requestId]);
    }
    const reason = "Move stock to the destination warehouse";
    const endpoints = { sourceWarehouseId: source, destinationWarehouseId: dest };
    const requested = (quantity: string, variantId = variant.variantId) => ({ quantity, variantId });
    const open = (lines: object[], actor: CommercialFixture = owner, endpointsOverride: object = {}) =>
      data<Reference>(client, "SELECT public.f11_create($1,$2,$3,$4,$5) AS data", [actor.org, actor.session,
        { ...endpoints, ...endpointsOverride, reason, lines }, randomUUID(), requestId]);
    const detail = (id: string, actor: CommercialFixture = owner) => data<Transfer>(client, "SELECT public.f11_read($1,$2,'detail',$3,'{}') AS data", [actor.org, actor.session, id]);
    const command = (conn: Client, actor: CommercialFixture, action: string, t: Pick<Transfer, "id" | "version">, input: object = {}, key = randomUUID()) =>
      data<Reference>(conn, "SELECT public.f11_work($1,$2,$3,$4,$5,$6,$7) AS data", [actor.org, actor.session, action, t.id,
        { version: t.version, reason, ...input }, key, requestId]);
    const delegate = (action: string, maximum: string) => data(client, "SELECT public.f11_delegate($1,$2,$3,$4,$5) AS data", [owner.org, owner.session,
      { ...endpoints, membershipId: operations.member, action, maximum }, randomUUID(), requestId]);
    const checkStock = async (sourcePhysical: string, sourceReserved: string, destPhysical: string, transit: string, id?: string, unusable = "0") => {
      const warehouses = await Promise.all([source, dest].map((warehouseId) => data<{ items: Record<string, string>[] }>(
        warehouseId === source ? client : peer, "SELECT public.f07_read($1,$2,'balances',$3) AS data", [owner.org, owner.session, { warehouseId, variantId: variant.variantId }])));
      const state = id ? (await detail(id)).lots.reduce((sum, lot) => sum+BigInt(lot.outstanding), 0n).toString() : "0";
      assert.deepEqual([warehouses[0]?.items[0]?.physical, warehouses[0]?.items[0]?.reserved, warehouses[1]?.items[0]?.physical,
        state, warehouses[1]?.items[0]?.unusable], [sourcePhysical, sourceReserved, destPhysical, transit, unusable]);
      return (BigInt(sourcePhysical)+BigInt(destPhysical)+BigInt(transit)).toString();
    };

    await context.test("two scoped endpoints, finite peer authority and reservation rollback", async () => {
      await assert.rejects(open([requested("1")], owner, { destinationWarehouseId: source }), { code: "SG422" });
      await assert.rejects(open([requested("1")], owner, { destinationWarehouseId: foreign }), { code: "SG404" });
      await assert.rejects(open([requested("1")], sourceOperator), { code: "SG404" });
      const testTransfer = await detail((await open([requested("5"), requested("3", unstocked.variantId)])).id);
      await assert.rejects(detail(testTransfer.id, other), { code: "SG404" });
      await assert.rejects(command(client, owner, "approve", testTransfer), { code: "SG403" });
      await assert.rejects(command(client, operations, "approve", testTransfer), { code: "SG403" });
      await delegate("approve", "1");
      const limited = await detail((await open([requested("5")])).id);
      await assert.rejects(command(client, operations, "approve", limited), { code: "SG403" });
      await delegate("approve", "10000");
      await assert.rejects(command(client, operations, "approve", testTransfer), { code: "SG411" });
      assert.equal((await detail(testTransfer.id)).status, "requested");
      assert.equal(await checkStock("800", "0", "50", "0"), "850");
    });

    await context.test("full dispatch and concurrent partial receipt preserve 850 physical plus transit", async () => {
      const t = await detail((await open([requested("200"), requested("100")])).id);
      assert.equal(await checkStock("800", "0", "50", "0", t.id), "850");
      await command(client, operations, "approve", t);
      const reserved = await detail(t.id);
      assert.equal(await checkStock("800", "300", "50", "0", t.id), "850");
      await assert.rejects(command(client, destinationOperator, "dispatch", reserved, { reference: "SHIP-1" }), { code: "SG404" });
      assert.equal((await detail(t.id, destinationOperator)).allocations.length, 0);
      const dispatchKey = randomUUID();
      await command(client, sourceOperator, "dispatch", reserved, { reference: "SHIP-1" }, dispatchKey);
      await command(client, sourceOperator, "dispatch", reserved, { reference: "SHIP-1" }, dispatchKey);
      const transit = await detail(t.id);
      assert.deepEqual(transit.lots.map(({ batchCode, expiresOn, unitCost }) => [batchCode, expiresOn, unitCost]),
        [["LOT-A", expiry, "1.75"], ["LOT-A", expiry, "1.75"]]);
      assert.ok((await detail(t.id, destinationOperator)).lots.every((lot) => lot.unitCost === undefined));
      assert.equal(await checkStock("500", "0", "50", "300", t.id), "850");
      await assert.rejects(command(client, owner, "cancel", transit), { code: "SG409" });
      const first = transit.lots.find((lot) => lot.quantity === "200")!;
      const last = transit.lots.find((lot) => lot.quantity === "100")!;
      const partial = { reference: "RECEIPT-1", items: [{ lotId: first.id, accepted: "200", quarantined: "0" }] };
      await assert.rejects(command(client, sourceOperator, "receipts", transit, partial), { code: "SG404" });
      await assert.rejects(command(client, destinationOperator, "receipts", transit, { ...partial, items: [{ lotId: first.id, accepted: "201", quarantined: "0" }] }), { code: "SG416" });
      const key = randomUUID();
      const receipts = await Promise.all([
        command(client, destinationOperator, "receipts", transit, partial, key), command(peer, destinationOperator, "receipts", transit, partial, key),
      ]);
      assert.deepEqual(receipts[0], receipts[1]);
      assert.equal(await checkStock("500", "0", "250", "100", t.id), "850");
      const partialState = await detail(t.id);
      await assert.rejects(command(client, owner, "close", partialState), { code: "SG409" });
      await assert.rejects(command(client, destinationOperator, "receipts", partialState, { ...partial, items: [{ lotId: last.id, accepted: "1", quarantined: "0" }] }), { code: "23505" });
      const finalItems = [{ lotId: last.id, accepted: "100", quarantined: "0" }];
      const competing = await Promise.allSettled([
        command(client, destinationOperator, "receipts", partialState, { reference: "RECEIPT-2A", items: finalItems }),
        command(peer, destinationOperator, "receipts", partialState, { reference: "RECEIPT-2B", items: finalItems }),
      ]);
      assert.equal(competing.filter((result) => result.status === "fulfilled").length, 1);
      const stale = competing.find((result) => result.status === "rejected");
      assert.equal((stale?.reason as { code: string }).code, "SG412");
      assert.equal(await checkStock("500", "0", "350", "0", t.id), "850");
      await command(client, owner, "close", await detail(t.id));
      assert.equal((await detail(t.id)).status, "closed");
      for (const warehouseId of [source, dest]) {
        const { items: [check] } = await data<{ items: { lotsMatch: boolean; ledgerMatches: boolean; reservationsMatch: boolean }[] }>(client,
          "SELECT public.f07_read($1,$2,'reconciliation',$3) AS data", [owner.org, owner.session, { warehouseId, variantId: variant.variantId }]);
        assert.deepEqual([check?.lotsMatch, check?.ledgerMatches, check?.reservationsMatch], [true, true, true]);
      }
      context.diagnostic("Duplicate transfer receipts: 2 attempts, 2 connections, 1 committed receipt, 1 replay and 0 errors. Physical plus transit: 850.");
      context.diagnostic("Competing transfer receipts: 2 attempts, 2 connections, 1 committed receipt, 1 version conflict and 0 unexpected errors.");
    });

    await context.test("quarantine is physical custody and only authorized loss reduces conservation", async () => {
      const t = await detail((await open([requested("200")])).id);
      await command(client, operations, "approve", t);
      await command(client, sourceOperator, "dispatch", await detail(t.id), { reference: "SHIP-LOSS" });
      const active = await detail(t.id);
      const lot = active.lots[0]!;
      await command(client, destinationOperator, "receipts", active, { reference: "HELD-25", items: [{ lotId: lot.id, accepted: "125", quarantined: "50" }] });
      assert.equal(await checkStock("300", "0", "525", "25", t.id, "50"), "850");
      const partial = await detail(t.id);
      const decision = { decision: "request-loss", lotId: lot.id, quantity: "25", reference: "LOSS-25", evidence: "Carrier and destination counts agree" };
      await assert.rejects(command(client, destinationOperator, "reconcile", partial, { ...decision, quantity: "26" }), { code: "SG416" });
      const loss = await command(client, destinationOperator, "reconcile", partial, decision);
      const lossPending = await detail(t.id);
      await assert.rejects(command(client, operations, "reconcile", lossPending, { decision: "confirm-loss", lossId: loss.id }), { code: "SG403" });
      await delegate("loss", "1000");
      const key = randomUUID();
      await command(client, operations, "reconcile", lossPending, { decision: "confirm-loss", lossId: loss.id }, key);
      await command(client, operations, "reconcile", lossPending, { decision: "confirm-loss", lossId: loss.id }, key);
      assert.equal(await checkStock("300", "0", "525", "0", t.id, "50"), "825");
      await command(client, owner, "close", await detail(t.id));
      assert.equal((await detail(t.id)).status, "closed");
    });

    await context.test("a sale and a transfer compete through the same source reservation engine", async () => {
      const t = await detail((await open([requested("250")])).id);
      const customer = await data<Reference>(client, "SELECT public.f10_customer_write($1,$2,'create',NULL,NULL,$3,$4) AS data",
        [owner.org, owner.session, { name: "Shared allocation customer" }, requestId]);
      const address = await data<Reference>(client, "SELECT public.f10_customer_write($1,$2,'add-address',$3,NULL,$4,$5) AS data",
        [owner.org, owner.session, customer.id, { label: "Main", address: "76 River Road" }, requestId]);
      const order = await data<Reference>(client, "SELECT public.f10_sales_draft($1,$2,NULL,$3,$4,$5) AS data", [owner.org, owner.session,
        { customerId: customer.id, addressId: address.id, warehouseId: source, lines: [{ ...requested("250"), unitPrice: "3" }] }, randomUUID(), requestId]);
      const sale = (conn: Client, action: string, version: number) => data<Reference>(conn, "SELECT public.f10_sales_work($1,$2,$3,$4,$5,$6,$7) AS data",
        [owner.org, owner.session, action, order.id, { version, reason }, randomUUID(), requestId]);
      const results = await Promise.allSettled([command(client, operations, "approve", t), sale(peer, "confirm", 1)]);
      assert.equal(results.filter((entry) => entry.status === "fulfilled").length, 1);
      const unavailable = results.find((entry) => entry.status === "rejected");
      assert.equal((unavailable?.reason as { code: string }).code, "SG411");
      await checkStock("300", "250", "525", "0", t.id, "50");
      if (results[0]?.status === "fulfilled") await command(client, owner, "cancel", await detail(t.id));
      else await sale(peer, "cancel", 2);
      assert.equal(await checkStock("300", "0", "525", "0", t.id, "50"), "825");
      context.diagnostic("Sales/transfer race: 2 attempts, 2 connections, 1 reservation, 1 SG411, no retries or unexpected errors.");
    });

    await context.test("tenant-qualified owner keys reject an actual transfer line from another workspace", async () => {
      const otherDestination = await fixtureWarehouse(peer, other, "TRANSFER-FOREIGN-DST");
      const otherVariant = await fixtureVariant(peer, other, "TRANSFER-FOREIGN-SKU");
      const foreignDoc = await data<Reference>(peer, "SELECT public.f11_create($1,$2,$3,$4,$5) AS data", [other.org, other.session,
        { sourceWarehouseId: foreign, destinationWarehouseId: otherDestination, reason, lines: [{ variantId: otherVariant.variantId, quantity: "1" }] }, randomUUID(), requestId]);
      const foreignInfo = await data<{ items: Reference[] }>(peer, "SELECT public.f11_read($1,$2,'detail',$3,'{}') AS data", [other.org, other.session, foreignDoc.id]);
      const local = await detail((await open([requested("1")])).id);
      await command(client, operations, "approve", local);
      const active = await detail(local.id);
      await withTenantFixtureMigrator(async (admin) => {
        await admin.query("BEGIN");
        try {
          await admin.query("SET LOCAL ROLE supplygrid_test_tenant_bootstrap");
          await admin.query("SELECT set_config('app.organization_id',$1,true)", [owner.org]);
          await assert.rejects(admin.query("UPDATE public.stock_reservations SET transfer_item_id=$1 WHERE (organization_id,id)=($2,$3)",
            [foreignInfo.items[0]!.id, owner.org, active.allocations[0]!.reservationId]), { code: "23503" });
        } finally { await admin.query("ROLLBACK"); }
      });
      await command(client, owner, "cancel", active);
    });

    await context.test("measured destination capacity rejects approval without leaving a reservation", async () => {
      const limited = await data<Reference>(client, "SELECT public.f06_write_warehouse($1,$2,'create',NULL,NULL,$3,$4,$5) AS data", [owner.org, owner.session,
        { code: "CAPACITY", name: "Limited transfer destination", line1: "21 River Road", locality: "Indore", country: "IN", timezone: "Asia/Kolkata",
          capacity_dimension: "mass", capacity_unit: "kg", capacity_value: "0.001" }, randomUUID(), requestId]);
      const unit = await client.query<{ id: string }>("SELECT public.f05_write_master($1,$2,'units',NULL,NULL,$3,$4) AS id", [owner.org, owner.session,
        { code: "CAP-MG", name: "Milligram", description: "", dimension: "mass", numerator: "1", denominator: "1" }, requestId]);
      const mass = await data<{ variantId: string }>(client, "SELECT public.f05_product_command($1,$2,'create',NULL,$3,$4,$5) AS data", [owner.org, owner.session,
        { product: { name: "Measured mass", description: "", batchTracking: false, expiryTracking: false },
          variant: { sku: "TRANSFER-MASS", unitId: unit.rows[0]!.id, packMultiple: "1", attributes: {} } }, requestId, randomUUID()]);
      await client.query("SELECT public.f07_write($1,$2,'opening',$3,$4,$5)", [owner.org, owner.session, {
        confirmed: true, source: "Measured intake", reason, lines: [{ warehouseId: source, variantId: mass.variantId,
          accepted: "2000", quarantined: "0", basis: "base", unitCost: "1", currency: "INR" }],
      }, randomUUID(), requestId]);
      const intended = await detail((await open([requested("1001", mass.variantId)], owner, { destinationWarehouseId: limited.id })).id);
      await assert.rejects(client.query("SELECT public.f06_write_warehouse($1,$2,'archive',$3,1,NULL,NULL,$4)",
        [owner.org, owner.session, limited.id, requestId]), { code: "SG409" });
      await data(client, "SELECT public.f11_delegate($1,$2,$3,$4,$5) AS data", [owner.org, owner.session,
        { ...endpoints, destinationWarehouseId: limited.id, membershipId: operations.member, action: "approve", maximum: "2000" }, randomUUID(), requestId]);
      await assert.rejects(command(client, operations, "approve", intended), { code: "SG415" });
      assert.equal((await detail(intended.id)).status, "requested");
      const { items } = await data<{ items: { physical: string; reserved: string }[] }>(client, "SELECT public.f07_read($1,$2,'balances',$3) AS data",
        [owner.org, owner.session, { warehouseId: source, variantId: mass.variantId }]);
      assert.deepEqual([items[0]?.physical, items[0]?.reserved], ["2000", "0"]);
    });
  } finally { await Promise.all([client.end(), peer.end()]); }
});
