import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import type { Client } from "pg";
import { fixtureMember, fixtureVariant, fixtureWarehouse, fixtureWorkspace, requestId, type CommercialFixture } from "./supplier-fixtures.js";
import { connectTenantFixtureRuntime, withTenantFixtureMigrator } from "./tenant-fixtures.js";

type Reference = { id: string };
type Invoice = Reference & { status: string; version: number; total?: string; address?: string; customerName?: string;
  lines: { ordered: string; unitPrice?: string }[];
  allocations: { itemId: string; expiresOn: string | null; eligible: boolean; reservationId: string;
    batchId: string; batchCode: string | null; quantity: string }[] };

async function data<T>(client: Client, sql: string, values: unknown[]) {
  const { rows } = await client.query<{ data: T }>(sql, values);
  return rows[0]!.data;
}

function customer(client: Client, actor: CommercialFixture, command: string, id: string | null, input: object, address?: string) {
  return data<Reference>(client, "SELECT public.f10_customer_write($1,$2,$3,$4,$5,$6,$7) AS data",
    [actor.org, actor.session, command, id, address ?? null, input, requestId]);
}

function draft(client: Client, actor: CommercialFixture, input: object, id: string | null = null, key = randomUUID()) {
  return data<Reference>(client, "SELECT public.f10_sales_draft($1,$2,$3,$4,$5,$6) AS data",
    [actor.org, actor.session, id, input, key, requestId]);
}

function work(client: Client, actor: CommercialFixture, action: string, order: Pick<Invoice, "id" | "version">, input: object = {}, key = randomUUID()) {
  return data<Reference>(client, "SELECT public.f10_sales_work($1,$2,$3,$4,$5,$6,$7) AS data",
    [actor.org, actor.session, action, order.id, { version: order.version, ...input }, key, requestId]);
}

test("F10 restricted sales inventory lifecycle", async (context) => {
  const client = await connectTenantFixtureRuntime();
  const independent = await connectTenantFixtureRuntime();
  try {
    const owner = await fixtureWorkspace(client);
    const outsider = await fixtureWorkspace(independent);
    const warehouseId = await fixtureWarehouse(client, owner, "SALES");
    const catalog = await fixtureVariant(client, owner, "SALES-A");
    const noStock = await fixtureVariant(client, owner, "SALES-NO-STOCK");
    const sales = await fixtureMember(client, owner, "sales_employee");
    const picker = await fixtureMember(client, owner, "inventory_staff");
    const approver = await fixtureMember(client, owner, "operations_manager");
    for (const member of [picker, sales]) {
      const { revision } = await data<{ revision: string }>(client, "SELECT public.f06_member_locations($1,$2,$3) AS data",
        [owner.org, owner.session, member.member]);
      await client.query("SELECT public.f06_replace_locations($1,$2,$3,$4,$5,$6)",
        [owner.org, owner.session, member.member, [warehouseId], revision, requestId]);
    }
    const { id: customerId } = await customer(client, sales, "create", null,
      { name: "Sales fixture", email: "customer@example.invalid", phone: "+91 1234567890" });
    const { id: addressId } = await customer(client, sales, "add-address", customerId, { label: "Warehouse", address: "7 River Road" });
    const input = { customerId, addressId, warehouseId };
    const details = (id: string, actor = owner) => data<Invoice>(client, "SELECT public.f10_sales_read($1,$2,'detail',$3,'{}') AS data", [actor.org, actor.session, id]);
    const line = (quantity: string, variantId = catalog.variantId) => ({ variantId, quantity, unitPrice: "2.125", taxBps: 1800, discountBps: 500 });
    const newOrder = async (lines: object[]) => details((await draft(client, owner, { ...input, lines })).id);
    const inventory = <T>(view: string) => data<{ items: T[] }>(client, "SELECT public.f07_read($1,$2,$3,$4) AS data",
      [owner.org, owner.session, view, { warehouseId, variantId: catalog.variantId }]);
    const checkStock = async (physical: string, reserved: string, available: string) => {
      const { items: [stock] } = await inventory<Record<string, string>>("balances");
      assert.deepEqual([stock?.physical, stock?.reserved, stock?.available], [physical, reserved, available]);
    };
    let deliveredId = "";
    await client.query("SELECT public.f07_write($1,$2,'opening',$3,$4,$5)", [owner.org, owner.session,
      { confirmed: true, source: "Fixture count", reason: "Verified opening count", lines: [{ warehouseId, variantId: catalog.variantId,
        accepted: "100", quarantined: "0", basis: "base", unitCost: "1.1", currency: "INR" }] }, randomUUID(), requestId]);

    await context.test("PII and pricing scope, immutable address snapshot and draft invariants", async () => {
      await assert.rejects(data(client, "SELECT public.f10_customer_read($1,$2,$3,'{}') AS data", [owner.org, picker.session, customerId]), { code: "SG403" });
      await assert.rejects(data(independent, "SELECT public.f10_customer_read($1,$2,$3,'{}') AS data", [outsider.org, outsider.session, customerId]), { code: "SG404" });
      await assert.rejects(draft(client, sales, { ...input, lines: [line("100")] }), { code: "SG403" });
      const order = await newOrder([line("100")]);
      assert.equal(order.total, "238.21");
      assert.equal(order.address, "7 River Road");
      await checkStock("100", "0", "100");
      await customer(client, sales, "edit-address", customerId, { label: "Warehouse", address: "9 River Road", version: 1 }, addressId);
      assert.equal((await details(order.id)).address, "7 River Road");
      await assert.rejects(customer(client, owner, "archive", customerId, { version: 1 }), { code: "SG409" });
      await assert.rejects(draft(client, sales, { ...input, version: order.version, lines: [line("100")] }, order.id), { code: "SG403" });
      await work(client, owner, "cancel", order, { reason: "Customer withdrew the order" });
      await checkStock("100", "0", "100");
    });

    await context.test("multi-line shortage rolls back every reservation and preserves the draft", async () => {
      const order = await newOrder([line("20"), line("5", noStock.variantId)]);
      await assert.rejects(work(client, owner, "confirm", order), { code: "SG411" });
      assert.equal((await details(order.id)).status, "draft");
      await checkStock("100", "0", "100");
      assert.equal((await inventory("movements")).items.length, 1);
    });

    await context.test("two concurrent confirmations, exact pick and pack, dispatch and delivery each once", async () => {
      const first = await newOrder([line("40"), line("60")]);
      const second = await newOrder([line("100")]);
      const keyA = randomUUID();
      const keyB = randomUUID();
      const attempts = await Promise.allSettled([work(client, owner, "confirm", first, {}, keyA), work(independent, owner, "confirm", second, {}, keyB)]);
      assert.equal(attempts.filter((attempt) => attempt.status === "fulfilled").length, 1);
      const conflict = attempts.find((attempt) => attempt.status === "rejected");
      assert.equal((conflict?.reason as { code: string }).code, "SG411");
      const [winning, key] = attempts[0]?.status === "fulfilled" ? [first, keyA] : [second, keyB];
      assert.deepEqual(await work(client, owner, "confirm", winning, {}, key), { id: winning.id });
      await checkStock("100", "100", "0");

      const reserved = await details(winning.id, picker);
      assert.equal(reserved.customerName, undefined);
      assert.equal(reserved.address, undefined);
      assert.equal(reserved.total, undefined);
      assert.ok(reserved.lines.every((item) => item.unitPrice === undefined));
      const allocations = reserved.allocations.map(({ reservationId, batchId, batchCode, quantity }) => ({ reservationId, batchId, batchCode, quantity }));
      await assert.rejects(work(client, owner, "dispatch", reserved), { code: "SG409" });
      await assert.rejects(work(client, picker, "pick", reserved, { allocations: allocations.map((lot) => ({ ...lot, batchCode: "WRONG" })) }), { code: "SG409" });
      await work(client, picker, "pick", reserved, { allocations });
      await work(client, picker, "pack", await details(winning.id, picker), { allocations });
      await checkStock("100", "100", "0");

      const packed = await details(winning.id);
      const dispatch = randomUUID();
      await assert.rejects(work(client, picker, "dispatch", packed), { code: "SG404" });
      assert.deepEqual(await work(client, owner, "dispatch", packed, {}, dispatch), { id: winning.id });
      assert.deepEqual(await work(client, owner, "dispatch", packed, {}, dispatch), { id: winning.id });
      await checkStock("0", "0", "0");
      const dispatched = await details(winning.id);
      await assert.rejects(work(client, owner, "cancel", dispatched, { reason: "Late cancellation" }), { code: "SG409" });
      const delivery = randomUUID();
      await work(client, owner, "deliver", dispatched, {}, delivery);
      await work(client, owner, "deliver", dispatched, {}, delivery);
      assert.equal((await details(winning.id)).status, "delivered");
      deliveredId = winning.id;
      await checkStock("0", "0", "0");
      assert.equal((await inventory("movements")).items.filter((movement) => (movement as { kind: string }).kind === "SALES_DISPATCH").length, allocations.length);
      context.diagnostic("Sales confirmation race: 2 attempts, 2 connections, 1 success, 1 SG411, no retries or unexpected errors. End state: physical 0, reserved 0, available 0.");
    });

    await context.test("partial customer returns require peer authority and actual receipt and retain original cost", async () => {
      const order = await details(deliveredId);
      const soldLot = order.allocations[0]!;
      const reason = "Verified customer return and goods condition";
      const returned = (actor: CommercialFixture, command: string, id: string | null, input: object, key = randomUUID()) =>
        data<Reference>(client, "SELECT public.f10_return_write($1,$2,$3,$4,$5,$6,$7,$8) AS data",
          [actor.org, actor.session, command, order.id, id, { reason, ...input }, key, requestId]);
      const read = (id: string) => data<{ version: number; status: string; items: { id: string; receiptLotId: string | null }[] }>(client,
        "SELECT public.f10_return_read($1,$2,'detail',$3,'{}') AS data", [owner.org, owner.session, id]);
      const returnInput = { reference: "RET-0001", version: order.version,
        items: [{ reservationId: soldLot.reservationId, batchId: soldLot.batchId, quantity: "10" }] };
      const requestKey = randomUUID();
      const { id } = await returned(owner, "request", null, returnInput, requestKey);
      assert.deepEqual(await returned(owner, "request", null, returnInput, requestKey), { id });
      const request = await read(id);
      await checkStock("0", "0", "0");
      await assert.rejects(returned(owner, "request", null, { ...returnInput, version: (await details(order.id)).version }), { code: "23505" });
      await assert.rejects(returned(owner, "request", null, { ...returnInput, reference: "RET-OVER", version: (await details(order.id)).version,
        items: [{ ...returnInput.items[0], quantity: soldLot.quantity }] }), { code: "SG409" });
      await returned(picker, "inspect", id, { version: request.version, items: [{ id: request.items[0]!.id, condition: "sound", disposition: "sellable" }] });
      const inspected = await read(id);
      await assert.rejects(returned(approver, "approve", id, { version: inspected.version }), { code: "SG403" });
      await assert.rejects(returned(owner, "approve", id, { version: inspected.version }), { code: "SG403" });
      await data(client, "SELECT public.f10_return_delegate($1,$2,$3,$4,$5) AS data", [owner.org, owner.session,
        { warehouseId, membershipId: approver.member, maximum: "100" }, randomUUID(), requestId]);
      await returned(approver, "approve", id, { version: inspected.version });
      const approved = await read(id);
      await assert.rejects(returned(picker, "execute", id, { version: approved.version, receivedIntoCustody: false }), { code: "SG409" });
      const executionKey = randomUUID();
      await returned(picker, "execute", id, { version: approved.version, receivedIntoCustody: true }, executionKey);
      await returned(picker, "execute", id, { version: approved.version, receivedIntoCustody: true }, executionKey);
      const executed = await read(id);
      assert.equal(executed.status, "executed");
      await checkStock("10", "0", "10");
      const lot = (await inventory<Record<string, string>>("batches")).items.find((entry) => entry.id === executed.items[0]!.receiptLotId);
      assert.equal(lot?.unitCost, "1.1");
      await withTenantFixtureMigrator(async (admin) => {
        await admin.query("BEGIN READ ONLY");
        try {
          await admin.query("SET LOCAL ROLE supplygrid_test_tenant_bootstrap");
          await admin.query("SELECT set_config('app.organization_id',$1,true)", [owner.org]);
          const { rows } = await admin.query(`SELECT d.kind,sum(d.quantity)::text AS quantity FROM public.demand_history d
            JOIN public.sales_order_items i ON (i.organization_id,i.id)=(d.organization_id,d.sale_item_id)
            WHERE (i.organization_id,i.order_id)=($1,$2) GROUP BY d.kind ORDER BY d.kind`, [owner.org, order.id]);
          assert.deepEqual(rows, [{ kind: "fulfilled", quantity: "100" }, { kind: "ordered", quantity: "100" }, { kind: "returned", quantity: "10" }]);
        } finally { await admin.query("ROLLBACK"); }
      });
    });

    await context.test("expiry transitions to reconfirmation and cancellation releases the fresh reservation", async () => {
      const draft = await newOrder([line("10")]);
      await work(client, owner, "confirm", draft);
      const reserved = await details(draft.id);
      const allocations = reserved.allocations.map(({ reservationId, batchId, batchCode, quantity }) => ({ reservationId, batchId, batchCode, quantity }));
      await work(client, picker, "pick", reserved, { allocations });
      await work(client, picker, "pack", await details(draft.id), { allocations });
      const packed = await details(draft.id);
      await withTenantFixtureMigrator(async (admin) => {
        await admin.query("BEGIN");
        try {
          await admin.query("SET LOCAL ROLE supplygrid_test_tenant_bootstrap");
          await admin.query("SELECT set_config('app.organization_id',$1,true)", [owner.org]);
          const change = await admin.query(`UPDATE public.stock_reservations SET created_at=clock_timestamp()-interval '2 hours',
            expires_at=clock_timestamp()-interval '1 hour' WHERE (organization_id,id)=($1,$2)`, [owner.org, reserved.allocations[0]!.reservationId]);
          assert.equal(change.rowCount, 1);
          await admin.query("COMMIT");
        } catch (error) { await admin.query("ROLLBACK"); throw error; }
      });
      const results = await Promise.allSettled([
        work(client, owner, "expire", packed, { reason: "Reservation deadline passed and exact goods reconciled", allocations }),
        work(independent, owner, "dispatch", packed),
      ]);
      assert.equal(results[0]?.status, "fulfilled");
      const blocked = results[1];
      assert.ok(blocked?.status === "rejected");
      const conflictCode = (blocked.reason as { code: string }).code;
      assert.ok(["SG412", "SG414"].includes(conflictCode));
      context.diagnostic(`Dispatch/expiry race: 2 attempts, 2 connections, 1 expiry, 1 ${conflictCode} conflict and 0 unexpected errors.`);
      await checkStock("10", "0", "10");
      const needsReservation = await details(draft.id);
      assert.equal(needsReservation.status, "needs_reservation");
      await work(client, owner, "confirm", needsReservation);
      const fresh = await details(draft.id);
      assert.notEqual(fresh.allocations[0]?.reservationId, reserved.allocations[0]?.reservationId);
      await work(client, owner, "cancel", fresh, { reason: "Cancellation verified" });
      await checkStock("10", "0", "10");
    });

    await context.test("dispatch and custody-reconciled cancellation serialize", async () => {
      const draft = await newOrder([line("10")]);
      await work(client, owner, "confirm", draft);
      const reserved = await details(draft.id);
      const allocations = reserved.allocations.map(({ reservationId, batchId, batchCode, quantity }) => ({ reservationId, batchId, batchCode, quantity }));
      await work(client, picker, "pick", reserved, { allocations });
      await work(client, picker, "pack", await details(draft.id), { allocations });
      const packed = await details(draft.id);
      await assert.rejects(work(client, owner, "cancel", packed, { reason: "No restock evidence" }), { code: "SG409" });
      const key = randomUUID();
      const cancellation = { reason: "Verified the exact goods returned to warehouse custody", allocations };
      const results = await Promise.allSettled([
        work(client, owner, "cancel", packed, cancellation, key), work(independent, owner, "dispatch", packed),
      ]);
      assert.equal(results.filter((result) => result.status === "fulfilled").length, 1);
      const loser = results.find((result) => result.status === "rejected");
      assert.equal((loser?.reason as { code: string }).code, "SG412");
      if (results[0]?.status === "fulfilled") {
        await work(client, owner, "cancel", packed, cancellation, key);
        assert.equal((await details(draft.id)).status, "cancelled");
        await checkStock("10", "0", "10");
      } else {
        assert.equal((await details(draft.id)).status, "dispatched");
        await checkStock("0", "0", "0");
      }
      context.diagnostic("Dispatch/cancel race: 2 attempts, 2 connections, 1 success, 1 version conflict and 0 unexpected errors.");
    });

    await context.test("a protected lock wait rechecks the live warehouse assignment", async () => {
      const order = await newOrder([line("1")]);
      const { revision } = await data<{ revision: string }>(client, "SELECT public.f06_member_locations($1,$2,$3) AS data",
        [owner.org, owner.session, sales.member]);
      const pid = (await independent.query<{ pid: number }>("SELECT pg_backend_pid() AS pid")).rows[0]!.pid;
      await client.query("BEGIN");
      try {
        await client.query("SELECT public.f06_replace_locations($1,$2,$3,$4,$5,$6)",
          [owner.org, owner.session, sales.member, [], revision, requestId]);
        const pending = work(independent, sales, "confirm", order).then(() => "committed", (error: { code: string }) => error.code);
        let blocked = false;
        for (let i = 0; i < 100 && !blocked; i++) {
          blocked = (await client.query<{ blocked: boolean }>("SELECT pg_backend_pid()=ANY(pg_blocking_pids($1)) AS blocked", [pid])).rows[0]!.blocked;
          if (!blocked) await delay(10);
        }
        assert.equal(blocked, true);
        await client.query("COMMIT");
        assert.equal(await pending, "SG404");
        assert.equal((await details(order.id)).status, "draft");
      } finally { await client.query("ROLLBACK"); }
    });

    await context.test("a damaged allocation blocks dispatch and records verified unmet demand after recovery", async () => {
      await client.query("SELECT public.f07_write($1,$2,'opening',$3,$4,$5)", [owner.org, owner.session,
        { confirmed: true, source: "Damage scenario intake", reason: "Verified opening count", lines: [{ warehouseId, variantId: noStock.variantId,
          accepted: "4", quarantined: "0", basis: "base", unitCost: "1.1", currency: "INR" }] }, randomUUID(), requestId]);
      const created = await newOrder([line("4", noStock.variantId)]);
      await work(client, owner, "confirm", created);
      const reserved = await details(created.id);
      const allocations = reserved.allocations.map(({ reservationId, batchId, batchCode, quantity }) => ({ reservationId, batchId, batchCode, quantity }));
      await work(client, picker, "pick", reserved, { allocations });
      await work(client, picker, "pack", await details(created.id), { allocations });
      const packed = await details(created.id);
      const { items: [lot] } = await data<{ items: { id: string; version: number }[] }>(client, "SELECT public.f07_read($1,$2,'batches',$3) AS data",
        [owner.org, owner.session, { warehouseId, variantId: noStock.variantId }]);
      await client.query("SELECT public.f07_write($1,$2,'request',$3,$4,$5)", [owner.org, owner.session,
        { batchId: lot!.id, version: lot!.version, kind: "damage", quantity: "4", reason: "Damage found at packing station", evidence: "Packaging compromised" },
        randomUUID(), requestId]);
      await assert.rejects(work(client, owner, "dispatch", packed), { code: "SG414" });
      await work(client, picker, "recover", packed, { reason: "Moved allocated goods to the controlled damage area", allocations });
      const recovered = await details(created.id);
      assert.equal(recovered.status, "needs_reservation");
      await assert.rejects(work(client, owner, "confirm", recovered), { code: "SG411" });
      const cancellation = { reason: "Customer cancelled after stock became ineligible", stockout: true };
      const cancelKey = randomUUID();
      await work(client, owner, "cancel", recovered, cancellation, cancelKey);
      await work(client, owner, "cancel", recovered, cancellation, cancelKey);
      await withTenantFixtureMigrator(async (admin) => {
        await admin.query("BEGIN READ ONLY");
        try {
          await admin.query("SET LOCAL ROLE supplygrid_test_tenant_bootstrap");
          await admin.query("SELECT set_config('app.organization_id',$1,true)", [owner.org]);
          const { rows } = await admin.query(`SELECT kind,quantity::text FROM public.demand_history d JOIN public.sales_order_items i
            ON (i.organization_id,i.id)=(d.organization_id,d.sale_item_id) WHERE (i.organization_id,i.order_id)=($1,$2) ORDER BY kind`, [owner.org, created.id]);
          assert.deepEqual(rows, [{ kind: "known_unmet", quantity: "4" }, { kind: "ordered", quantity: "4" }]);
        } finally { await admin.query("ROLLBACK"); }
      });
    });
  } finally {
    await Promise.all([client.end(), independent.end()]);
  }
});
