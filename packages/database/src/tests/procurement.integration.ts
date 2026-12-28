import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import type { Client } from "pg";
import { connectTenantFixtureRuntime, withTenantFixtureMigrator } from "./tenant-fixtures.js";
import { fixtureMember, fixtureVariant, fixtureWarehouse, fixtureWorkspace, mappingTerms, requestId, supplierProfile,
  supplierWrite, type CommercialFixture } from "./supplier-fixtures.js";

type Item = { id: string; ordered: string; accepted: string; pending: string; rejected: string; outstanding: string; unitPrice?: string };
type Order = { id: string; version: number; revision: number; status: string; items: Item[]; total?: string; approvalAmount?: string };
type Receipt = { id: string; items: { id: string; acceptedLot: string; heldLot: string }[] };

function write(client: Client, actor: CommercialFixture, action: string, orderId: string | null, input: object, key = randomUUID()) {
  return client.query<{ data: { id: string } }>("SELECT public.f09_write($1,$2,$3,$4,$5,$6,$7) AS data",
    [actor.org, actor.session, action, orderId, input, key, requestId]).then(({ rows }) => rows[0]!.data);
}
function read<T>(client: Client, actor: CommercialFixture, view: string, id: string | null, query: object = {}) {
  return client.query<{ data: T }>("SELECT public.f09_read($1,$2,$3,$4,$5) AS data",
    [actor.org, actor.session, view, id, query]).then(({ rows }) => rows[0]!.data);
}
function stock(client: Client, actor: CommercialFixture, view: string, input: object) {
  return client.query<{ data: { items: Record<string, unknown>[] } }>("SELECT public.f07_read($1,$2,$3,$4) AS data",
    [actor.org, actor.session, view, input]).then(({ rows }) => rows[0]!.data.items);
}
const reason = "Verified against the delivery record";
const received = (itemId: string, accepted: string, quarantined = "0", rejected = "0", batch: object = {}) =>
  ({ itemId, accepted, quarantined, rejected, ...batch });

test("F09 guarded procurement, stock reconciliation and competing writes", { skip: process.env.SUPPLYGRID_F02_SPIKE === "yes" }, async (context) => {
  const client = await connectTenantFixtureRuntime();
  const competing = await connectTenantFixtureRuntime();
  try {
    const owner = await fixtureWorkspace(client);
    const outsider = await fixtureWorkspace(competing);
    const operations = await fixtureMember(client, owner, "operations_manager");
    const receiver = await fixtureMember(client, owner, "inventory_staff");
    const warehouseId = await fixtureWarehouse(client, owner, "ORD-CENTRAL");
    const north = await fixtureWarehouse(client, owner, "ORD-NORTH");
    const { rows: [{ info: { revision } } = { info: { revision: "" } }] } = await client.query<{ info: { revision: string } }>(
      "SELECT public.f06_member_locations($1,$2,$3) AS info", [owner.org, owner.session, receiver.member]);
    await client.query("SELECT public.f06_replace_locations($1,$2,$3,$4,$5,$6)",
      [owner.org, owner.session, receiver.member, [warehouseId], revision, requestId]);
    const supplierId = (await supplierWrite(client, owner, "create", null, supplierProfile)).id;
    const catalog = await fixtureVariant(client, owner, "MIXED-LOT");
    const mappingId = (await supplierWrite(client, owner, "map", supplierId, { ...mappingTerms, variantId: catalog.variantId })).id;
    const draft = { supplierId, warehouseId, expectedOn: null, notes: "Private purchasing notes",
      lines: [{ mappingId, quantity: "500", taxBps: 1800, discountBps: 500 }] };
    const order = async (id: string, actor = owner) => read<Order>(client, actor, "detail", id);
    const grant = (maximum: string | null) => write(client, owner, "delegate", null, { warehouseId, membershipId: operations.member, maximum });
    const choose = (actor: CommercialFixture, action: string, ref: Order, input: object = {}) =>
      write(client, actor, action, ref.id, { version: ref.version, ...input });
    const opening = await stock(client, owner, "balances", { warehouseId });
    assert.deepEqual(opening, []);
    let purchaseId: string;
    let receiptId: string;

    await context.test("exact amounts, snapshot isolation, no stock on order activity and finite approval", async () => {
      for (const relation of ["purchase_orders", "purchase_order_items", "purchase_approvals", "purchase_approval_grants",
        "goods_receipts", "goods_receipt_items", "purchase_returns", "purchase_return_items"]) {
        await assert.rejects(client.query(`SELECT 1 FROM public.${relation}`), { code: "42501" });
      }
      await assert.rejects(write(client, owner, "create", null, { ...draft, warehouseId: await fixtureWarehouse(competing, outsider, "FOREIGN") }),
        { code: "SG404" });
      await assert.rejects(write(client, owner, "create", null, { ...draft, lines: [{ ...draft.lines[0], quantity: "501" }] }), { code: "SG422" });
      purchaseId = (await write(client, owner, "create", null, draft)).id;
      assert.equal((await order(purchaseId)).total, "1190.16");
      await supplierWrite(client, owner, "terms", mappingId, { ...mappingTerms, unitPrice: "98.7654", version: 1 });
      assert.equal((await order(purchaseId)).items[0]?.unitPrice, "2.1234");
      await choose(owner, "edit", await order(purchaseId), { expectedOn: "2027-01-15", lines: draft.lines });
      assert.equal((await order(purchaseId)).items[0]?.unitPrice, "2.1234");
      await choose(owner, "submit", await order(purchaseId));
      await assert.rejects(choose(owner, "approve", await order(purchaseId), { reason }), { code: "SG403" });
      await assert.rejects(choose(operations, "approve", await order(purchaseId), { reason }), { code: "SG403" });
      assert.equal((await order(purchaseId, operations)).approvalAmount, undefined);
      await grant("1190.15");
      assert.equal((await order(purchaseId, operations)).approvalAmount, "1190.16");
      assert.equal((await order(purchaseId, operations)).items[0]?.unitPrice, undefined);
      await assert.rejects(choose(operations, "approve", await order(purchaseId), { reason }), { code: "SG403" });
      await grant("1190.16");
      const pending = await order(purchaseId);
      const approvals = await Promise.allSettled([choose(operations, "approve", pending, { reason }),
        write(competing, operations, "approve", purchaseId, { version: pending.version, reason })]);
      assert.equal(approvals.filter((r) => r.status === "fulfilled").length, 1);
      await choose(owner, "send", await order(purchaseId));
      assert.deepEqual(await stock(client, owner, "balances", { warehouseId }), []);
      await assert.rejects(read(competing, outsider, "detail", purchaseId), { code: "SG404" });
      assert.equal((await order(purchaseId, receiver)).total, undefined);
      const outside = await write(client, owner, "create", null, { ...draft, warehouseId: north });
      await assert.rejects(order(outside.id, receiver), { code: "SG404" });
    });

    await context.test("500-unit example, durable replay, supplier-document uniqueness and concurrent overreceipt", async () => {
      const before = await order(purchaseId);
      const item = before.items[0]!;
      const input = { version: before.version, supplierDocument: "BILL-001", lines: [received(item.id, "480", "10", "10")] };
      const key = randomUUID();
      receiptId = (await write(client, receiver, "receive", before.id, input, key)).id;
      assert.equal((await write(client, receiver, "receive", before.id, input, key)).id, receiptId);
      await assert.rejects(write(client, receiver, "receive", before.id, { ...input, supplierDocument: "BILL-CHANGED" }, key), { code: "SG004" });
      await assert.rejects(write(client, receiver, "receive", before.id, { ...input, supplierDocument: " bill-001 " }), { code: "SG431" });
      const [balance] = await stock(client, owner, "balances", { warehouseId });
      assert.deepEqual([balance?.physical, balance?.unusable, balance?.available], ["490", "10", "480"]);
      const counts = (await order(purchaseId)).items[0]!;
      assert.deepEqual([counts.accepted, counts.pending, counts.rejected, counts.outstanding], ["480", "10", "10", "20"]);
      const latest = await order(purchaseId);
      await assert.rejects(choose(receiver, "receive", latest, { supplierDocument: "TOO-MANY", lines: [received(item.id, "11")] }), { code: "SG432" });
      const attempts = await Promise.allSettled([choose(receiver, "receive", latest, { supplierDocument: "BILL-002", lines: [received(item.id, "10")] }),
        write(competing, receiver, "receive", latest.id, { version: latest.version, supplierDocument: "BILL-003", lines: [received(item.id, "10")] })]);
      assert.equal(attempts.filter((r) => r.status === "fulfilled").length, 1);
      assert.equal((attempts.find((r) => r.status === "rejected")?.reason as { code: string }).code, "SG412");
    });

    await context.test("quarantine, rejected custody return, consumed capacity and full receipt", async () => {
      const original = await read<Receipt>(client, receiver, "receipt", receiptId);
      const lot = original.items[0]!;
      await assert.rejects(choose(owner, "close", await order(purchaseId), { reason }), { code: "SG409" });
      for (const disposition of ["accepted", "rejected"]) {
        await choose(receiver, "inspect", await order(purchaseId), { reason, receiptItemId: lot.id, quantity: "5", disposition });
      }
      const rejectedLot = { receiptItemId: lot.id, lotId: lot.heldLot, quantity: "5", disposition: "rejected", condition: "unusable" };
      const request = { reason, supplierReference: "RETURN-001", lines: [rejectedLot] };
      const ret = await choose(owner, "return-request", await order(purchaseId), request);
      await assert.rejects(choose(owner, "return-request", await order(purchaseId), request), { code: "SG409" });
      await choose(operations, "return-approve", await order(purchaseId), { reason, returnId: ret.id });
      const returnReady = await order(purchaseId);
      const key = randomUUID();
      const input = { version: returnReady.version, reason, returnId: ret.id };
      assert.deepEqual(await write(client, receiver, "return-execute", purchaseId, input, key),
        await write(client, receiver, "return-execute", purchaseId, input, key));
      await assert.rejects(write(client, receiver, "return-execute", purchaseId, { ...input, version: (await order(purchaseId)).version }), { code: "SG409" });

      const reservationOwner = randomUUID();
      await withTenantFixtureMigrator(async (migrator) => {
        await migrator.query("BEGIN");
        try {
          await migrator.query("SELECT set_config('app.organization_id',$1,true)", [owner.org]);
          await migrator.query("INSERT INTO public.inventory_test_owners VALUES($1,$2,$3,$4)",
            [owner.org, warehouseId, catalog.variantId, reservationOwner]);
          await migrator.query("COMMIT");
        } catch (error) {
          await migrator.query("ROLLBACK");
          throw error;
        }
      });
      await client.query("SELECT public.f07_write($1,$2,'reserve',$3,$4,$5)", [owner.org, owner.session,
        { reason, lines: [{ warehouseId, variantId: catalog.variantId, ownerId: reservationOwner, quantity: "495", basis: "base" }] },
        randomUUID(), requestId]);
      await assert.rejects(choose(owner, "return-request", await order(purchaseId),
        { reason, lines: [{ ...rejectedLot, lotId: lot.acceptedLot, quantity: "1", disposition: "accepted", condition: "available" }] }), { code: "SG411" });
      const current = await order(purchaseId);
      assert.deepEqual([current.items[0]?.accepted,current.items[0]?.pending,current.items[0]?.rejected], ["495","0","15"]);
      await choose(receiver, "receive", current, { supplierDocument: "REPLACEMENT", lines: [received(current.items[0]!.id, "5")] });
      assert.equal((await order(purchaseId)).status, "fully_received");
      await choose(owner, "close", await order(purchaseId), { reason });
      const [report] = await stock(client, owner, "reconciliation", { warehouseId });
      assert.deepEqual([report?.lotsMatch, report?.ledgerMatches, report?.reservationsMatch], [true, true, true]);
    });

    await context.test("amendment requires a fresh peer approval and archival sees unresolved purchase references", async () => {
      const next = await write(client, owner, "create", null, { ...draft, lines: [{ ...draft.lines[0], quantity: "10" }] });
      await assert.rejects(supplierWrite(client, owner, "archive", supplierId, { version: 1 }), { code: "SG409" });
      await assert.rejects(client.query("SELECT public.f06_write_warehouse($1,$2,'archive',$3,1,NULL,NULL,$4)",
        [owner.org, owner.session, warehouseId, requestId]), { code: "SG409" });
      await grant("5000");
      await choose(owner, "submit", await order(next.id));
      await choose(operations, "approve", await order(next.id), { reason });
      await choose(owner, "send", await order(next.id));
      const sent = await order(next.id);
      const amended = { reason, expectedOn: "2027-02-15", quantities: [{ itemId: sent.items[0]!.id, quantity: "20" }] };
      const concurrent = await Promise.allSettled([choose(owner, "amend", sent, amended),
        write(competing, owner, "amend", next.id, { version: sent.version, ...amended })]);
      assert.equal(concurrent.filter((r) => r.status === "fulfilled").length, 1);
      await assert.rejects(choose(owner, "send", await order(next.id)), { code: "SG409" });
      await choose(operations, "approve", await order(next.id), { reason });
      await grant(null);
      await assert.rejects(choose(owner, "send", await order(next.id)), { code: "SG403" });
      await grant("5000");
      const approved = await order(next.id);
      const issues = await Promise.allSettled([choose(owner, "send", approved), write(competing, owner, "send", next.id, { version: approved.version })]);
      assert.equal(issues.filter((r) => r.status === "fulfilled").length, 1);
      const latest = await order(next.id);
      assert.deepEqual([latest.status, latest.revision, latest.items[0]?.ordered], ["sent", 2, "20"]);
    });

    await context.test("the entire receipt rolls back when a later F07 lot conflicts", async () => {
      const one = await fixtureVariant(client, owner, "BATCH-X", true);
      const two = await fixtureVariant(client, owner, "BATCH-Y", true);
      const variants = [one, two].sort((a, b) => a.variantId.localeCompare(b.variantId));
      const mappings = await Promise.all(variants.map((item, index) => supplierWrite(client, owner, "map", supplierId,
        { ...mappingTerms, supplierSku: "BATCH-" + index, variantId: item.variantId })));
      await client.query("SELECT public.f07_write($1,$2,'opening',$3,$4,$5)", [owner.org, owner.session, {
        confirmed: true, source: "Warehouse count", reason, lines: [{ warehouseId, variantId: variants[1]!.variantId,
          accepted: "1", quarantined: "0", basis: "base", batchCode: "LOCKED-BATCH", expiresOn: "2099-08-20" }],
      }, randomUUID(), requestId]);
      const draft = await write(client, owner, "create", null, { supplierId, warehouseId, expectedOn: null,
        lines: mappings.map(({ id }) => ({ mappingId: id, quantity: "5", taxBps: 0, discountBps: 0 })) });
      await choose(owner, "submit", await order(draft.id));
      await choose(operations, "approve", await order(draft.id), { reason });
      await choose(owner, "send", await order(draft.id));
      const issued = await order(draft.id);
      const before = await stock(client, owner, "balances", { warehouseId });
      const lines = issued.items.map((i) => received(i.id, "5", "0", "0", { batchCode: "LOCKED-BATCH", expiresOn: "2099-08-21" }));
      const key = randomUUID();
      await assert.rejects(write(client, receiver, "receive", issued.id, { version: issued.version, supplierDocument: "ROLLBACK-DOC", lines }, key),
        { code: "SG422" });
      assert.deepEqual(await stock(client, owner, "balances", { warehouseId }), before);
      assert.deepEqual((await order(issued.id)).items.map((i) => i.accepted), ["0", "0"]);
      assert.deepEqual((await read<{ items: Receipt[] }>(client, owner, "receipts", issued.id)).items, []);
      const revised = issued.items.map((i) => received(i.id, "5", "0", "0", { batchCode: "LOCKED-BATCH", expiresOn: "2099-08-20" }));
      await write(client, receiver, "receive", issued.id, { version: issued.version, supplierDocument: "ROLLBACK-DOC", lines: revised }, key);
      assert.equal((await order(issued.id)).status, "fully_received");
      const [committedReceipt] = (await read<{ items: Receipt[] }>(client, owner, "receipts", issued.id)).items;
      const receipt = await read<Receipt>(client, owner, "receipt", committedReceipt!.id);
      const grouped = await choose(owner, "return-request", await order(issued.id), {
        reason, supplierReference: "MULTILOT", lines: receipt.items.map((item) => ({ receiptItemId: item.id,
          lotId: item.acceptedLot, quantity: "2", disposition: "accepted", condition: "available" })),
      });
      const returnHistory = await read<{ items: { id: string; items: unknown[] }[] }>(client, receiver, "returns", issued.id);
      assert.equal(returnHistory.items.find(({ id }) => id === grouped.id)?.items.length, 2);
      await choose(operations, "return-approve", await order(issued.id), { returnId: grouped.id, reason });
      await choose(receiver, "return-execute", await order(issued.id), { returnId: grouped.id, reason });
      assert.deepEqual((await order(issued.id)).items.map((i) => i.accepted), ["3", "3"]);
    });

    await context.test("authorization is revalidated after an organization lock wait", async () => {
      const pendingOrder = await write(client, owner, "create", null, { ...draft, lines: [{ ...draft.lines[0], quantity: "10" }] });
      await choose(owner, "submit", await order(pendingOrder.id));
      await choose(operations, "approve", await order(pendingOrder.id), { reason });
      await choose(owner, "send", await order(pendingOrder.id));
      const current = await order(pendingOrder.id);
      const waiter = (await competing.query<{ pid: number }>("SELECT pg_backend_pid() AS pid")).rows[0]!.pid;
      const sessionRemover = await connectTenantFixtureRuntime();
      async function blockThen(act: () => Promise<unknown>, expected: string) {
        await client.query("BEGIN");
        let pending: Promise<unknown> | undefined;
        try {
          await client.query("SELECT * FROM public.f03_lock($1,$2,true)", [owner.org, owner.session]);
          pending = write(competing, receiver, "receive", current.id,
            { version: current.version, supplierDocument: "REVOKED", lines: [received(current.items[0]!.id, "5")] });
          const outcome = assert.rejects(pending, { code: expected });
          void outcome.catch(() => {});
          let blocked = false;
          for (let attempt = 0; attempt < 60; attempt++) {
            const result = await client.query<{ blocked: boolean }>("SELECT pg_backend_pid()=ANY(pg_blocking_pids($1)) AS blocked", [waiter]);
            if (result.rows[0]?.blocked) { blocked = true; break; }
            await delay(15);
          }
          assert.equal(blocked, true);
          await act();
          await client.query("COMMIT");
          await outcome;
        } finally {
          await client.query("ROLLBACK");
          await pending?.catch(() => {});
        }
      }
      try {
        const args = [owner.org, owner.session, receiver.member];
        const state = async () => (await client.query<{ data: { revision: string } }>(
          "SELECT public.f06_member_locations($1,$2,$3) AS data", args)).rows[0]!.data.revision;
        await blockThen(async () => client.query("SELECT public.f06_replace_locations($1,$2,$3,$4,$5,$6)",
          [...args, [], await state(), requestId]), "SG404");
        await client.query("SELECT public.f06_replace_locations($1,$2,$3,$4,$5,$6)", [...args, [warehouseId], await state(), requestId]);
        await blockThen(() => sessionRemover.query("DELETE FROM public.sessions WHERE id=$1", [receiver.session]), "SG404");
        assert.deepEqual((await read<{ items: Receipt[] }>(client, owner, "receipts", current.id)).items, []);
      } finally {
        await sessionRemover.end();
      }
    });

    await context.test("supplier, warehouse and product archival serialize against purchasing", async () => {
      const isolatedSupplier = (await supplierWrite(client, owner, "create", null, { ...supplierProfile, name: "Race supplier" })).id;
      const alternateProduct = await fixtureVariant(client, owner, "ARCHIVE-RACE");
      const alternateMapping = (await supplierWrite(client, owner, "map", isolatedSupplier,
        { ...mappingTerms, variantId: alternateProduct.variantId })).id;
      const raceDraft = { supplierId: isolatedSupplier, warehouseId, expectedOn: null,
        lines: [{ mappingId: alternateMapping, quantity: "5", taxBps: 0, discountBps: 0 }] };
      const [archived, created] = await Promise.allSettled([supplierWrite(client, owner, "archive", isolatedSupplier, { version: 1 }),
        write(competing, owner, "create", null, raceDraft)]);
      assert.notEqual(archived.status, created.status);
      if (archived.status === "rejected") assert.equal((archived.reason as { code: string }).code, "SG409");
      if (created.status === "rejected") assert.equal((created.reason as { code: string }).code, "SG404");

      const raceWarehouse = await fixtureWarehouse(client, owner, "ARCHIVE-RACE");
      const [archivedLocation, createdOrder] = await Promise.allSettled([
        client.query("SELECT public.f06_write_warehouse($1,$2,'archive',$3,1,NULL,NULL,$4)", [owner.org, owner.session, raceWarehouse, requestId]),
        write(competing, owner, "create", null, { ...draft, warehouseId: raceWarehouse }),
      ]);
      assert.notEqual(archivedLocation.status, createdOrder.status);
      if (archivedLocation.status === "rejected") assert.equal((archivedLocation.reason as { code: string }).code, "SG409");
      if (createdOrder.status === "rejected") assert.equal((createdOrder.reason as { code: string }).code, "SG404");

      const pending = await write(client, owner, "create", null, { ...draft, lines: [{ ...draft.lines[0], quantity: "10" }] });
      const productOnly = await fixtureVariant(client, owner, "PRODUCT-ONLY");
      const productMapping = (await supplierWrite(client, owner, "map", supplierId, { ...mappingTerms, supplierSku: "PRODUCT-ONLY", variantId: productOnly.variantId })).id;
      await choose(owner, "edit", await order(pending.id), { expectedOn: null, lines: [{ mappingId: productMapping, quantity: "5", taxBps: 0, discountBps: 0 }] });
      await supplierWrite(client, owner, "terms", productMapping, { ...mappingTerms, supplierSku: "PRODUCT-ONLY", version: 1, active: false });
      const current = await order(pending.id);
      const archiveProduct = (db: Client) => db.query("SELECT public.f05_product_command($1,$2,'archive',$3,$4,$5,NULL)",
        [owner.org, owner.session, productOnly.id, { version: 1, reason }, requestId]);
      await assert.rejects(archiveProduct(client), { code: "SG409" });
      const [productArchive, cancellation] = await Promise.allSettled([
        archiveProduct(competing), choose(owner, "cancel", current, { reason }),
      ]);
      assert.equal(cancellation.status, "fulfilled");
      if (productArchive.status === "rejected") {
        assert.equal((productArchive.reason as { code: string }).code, "SG409");
        await archiveProduct(client);
      }
    });
  } finally {
    await Promise.all([client.end(), competing.end()]);
  }
});
