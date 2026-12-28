import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { performance } from "node:perf_hooks";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import type { Client } from "pg";
import { inventoryErrorCode, retryInventoryTransaction } from "../inventory.js";
import { reviewState } from "../scripts/review-state.js";
import { connectTenantFixtureRuntime, linkTenantFixtureMember, withTenantFixtureMigrator } from "./tenant-fixtures.js";

type Workspace = { org: string; session: string };
type Applied = { id: string; count: number };
const request = "f07_fixture";

async function workspace(client: Client): Promise<Workspace> {
  const user = randomUUID();
  const session = randomUUID();
  await client.query("INSERT INTO public.users(id,name,email,email_verified) VALUES ($1,'Inventory fixture',$2,true)",
    [user, `f07-${user}@example.invalid`]);
  await client.query(`INSERT INTO public.sessions(id,token,user_id,expires_at,updated_at)
    VALUES($1,$2,$3,clock_timestamp()+interval '30 minutes',clock_timestamp())`, [session, randomUUID(), user]);
  const result = await client.query<{ id: string }>("SELECT id FROM public.f03_create($1,$2,'Inventory fixture',$3,'INR','UTC',$4)",
    [session, randomUUID(), `f07-${user}`, request]);
  return { org: result.rows[0]!.id, session };
}

async function makeStock(client: Client, scope: Workspace, code: string, expiryTracking = false) {
  const warehouse = await client.query<{ data: { id: string } }>(
    "SELECT public.f06_write_warehouse($1,$2,'create',NULL,NULL,$3,$4,$5) AS data",
    [scope.org, scope.session, { code: `WH-${code}`, name: `Warehouse ${code}`, line1: "River Road",
      locality: "Indore", country: "IN", timezone: "Asia/Kolkata" }, randomUUID(), request],
  );
  const unit = await client.query<{ id: string }>("SELECT public.f05_write_master($1,$2,'units',NULL,NULL,$3,$4) AS id",
    [scope.org, scope.session, { code: `UNIT-${code}`, name: `Unit ${code}`, description: "", dimension: "count",
      numerator: "1", denominator: "1" }, request]);
  const product = await client.query<{ result: { id: string; variantId: string } }>(
    "SELECT public.f05_product_command($1,$2,'create',NULL,$3,$4,$5) AS result",
    [scope.org, scope.session, { product: { name: code, description: "", batchTracking: expiryTracking, expiryTracking },
      variant: { sku: code, unitId: unit.rows[0]!.id, packMultiple: "5", attributes: {} } }, request, randomUUID()],
  );
  return { warehouseId: warehouse.rows[0]!.data.id, ...product.rows[0]!.result };
}

function write<T = Applied>(client: Client, scope: Workspace, command: string, input: object, key = randomUUID()) {
  return client.query<{ data: T }>("SELECT public.f07_write($1,$2,$3,$4,$5,$6) AS data",
    [scope.org, scope.session, command, input, key, request]).then(({ rows }) => rows[0]!.data);
}

function read<T = Record<string, unknown>>(client: Client, scope: Workspace, view: string, filter: object) {
  return client.query<{ data: { items: T[] } }>("SELECT public.f07_read($1,$2,$3,$4) AS data",
    [scope.org, scope.session, view, filter]).then(({ rows }) => rows[0]!.data.items);
}

function opening(stock: { warehouseId: string; variantId: string }, quantity: string, options: object = {}) {
  return { confirmed: true, source: "Fixture count", reason: "Verified opening count",
    lines: [{ warehouseId: stock.warehouseId, variantId: stock.variantId, accepted: quantity,
      quarantined: "0", basis: "base", ...options }] };
}

async function ownerFixtures(scope: Workspace, stock: { warehouseId: string; variantId: string }, count: number) {
  const ownerIds = Array.from({ length: count }, () => randomUUID());
  await withTenantFixtureMigrator(async (client) => {
    await client.query("BEGIN");
    try {
      await client.query("SELECT set_config('app.organization_id',$1,true)", [scope.org]);
      await client.query(`INSERT INTO public.inventory_test_owners (organization_id,warehouse_id,variant_id,id)
        SELECT $1,$2,$3,id FROM unnest($4::uuid[]) AS owner(id)`, [scope.org, stock.warehouseId, stock.variantId, ownerIds]);
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    }
  });
  return ownerIds;
}

function reservation(stock: { warehouseId: string; variantId: string }, ownerId: string, quantity: string, expiresAt?: string) {
  return { reason: "Fixture allocation", expiresAt, lines: [{ warehouseId: stock.warehouseId, variantId: stock.variantId,
    ownerId, quantity, basis: "base" }] };
}

async function reconcile(client: Client, scope: Workspace, warehouseId: string) {
  const [result] = await read(client, scope, "reconciliation", { warehouseId });
  assert.deepEqual([result?.lotsMatch, result?.ledgerMatches, result?.reservationsMatch], [true, true, true]);
}

async function waitForLock(locker: Client, waiter: number) {
  for (let i=0; i<60; i++) {
    const { rows } = await locker.query<{ waiting: boolean }>(
      "SELECT pg_backend_pid()=ANY(pg_blocking_pids($1)) AS waiting", [waiter]);
    if (rows[0]?.waiting) return;
    await delay(15);
  }
  assert.fail("The foreground stock operation did not block the concurrent command.");
}

test("F07 guarded inventory persistence and concurrency", { skip: process.env.SUPPLYGRID_F02_SPIKE === "yes" }, async (context) => {
  const client = await connectTenantFixtureRuntime();
  const workspaceA = await workspace(client);
  try {
    await context.test("opening effects, exact replay, invalid inputs, rollback and tenant scope", async () => {
      const a = await makeStock(client, workspaceA, "OPEN-A");
      const foreign = await workspace(client);
      const b = await makeStock(client, foreign, "OPEN-B");
      const input = opening(a, "480", { quarantined: "20" });
      for (const table of ["inventory_balances", "stock_batches", "stock_movements", "outbox_events", "inventory_test_owners"]) {
        await assert.rejects(client.query(`SELECT 1 FROM public.${table}`), { code: "42501" });
        await assert.rejects(client.query(`DELETE FROM public.${table} WHERE false`), { code: "42501" });
      }
      await assert.rejects(write(client, workspaceA, "opening", opening(a, "0.5")), { code: "SG422" });
      await assert.rejects(write(client, workspaceA, "opening", opening(a, "9223372036854775808")), { code: "SG422" });
      await assert.rejects(write(client, workspaceA, "opening", opening(a, "1", { variantId: b.variantId })), { code: "SG404" });
      await assert.rejects(write(client, workspaceA, "opening", opening(a, "1", { warehouseId: b.warehouseId })), { code: "SG404" });
      await assert.rejects(write(client, workspaceA, "opening", opening(a, "1", { batchCode: "UNKNOWN" })), { code: "SG422" });
      assert.deepEqual(await read(client, workspaceA, "balances", { warehouseId: a.warehouseId }), []);
      const key = randomUUID();
      const result = await write(client, workspaceA, "opening", input, key);
      assert.deepEqual(await write(client, workspaceA, "opening", input, key), result);
      await assert.rejects(write(client, workspaceA, "opening", opening(a, "1"), key), { code: "SG004" });
      await assert.rejects(write(client, workspaceA, "opening", input), { code: "SG409" });
      const [balance] = await read(client, workspaceA, "balances", { warehouseId: a.warehouseId });
      assert.deepEqual([balance?.physical, balance?.reserved, balance?.unusable, balance?.available, balance?.eligible], ["500", "0", "20", "480", "480"]);
      assert.equal((await read(client, workspaceA, "movements", { warehouseId: a.warehouseId })).length, 1);
      await assert.rejects(read(client, foreign, "balances", { warehouseId: a.warehouseId }), { code: "SG404" });
      await assert.rejects(client.query("SELECT public.f06_write_warehouse($1,$2,'archive',$3,1,NULL,NULL,$4)",
        [workspaceA.org, workspaceA.session, a.warehouseId, request]), { code: "SG409" });
      await withTenantFixtureMigrator(async (admin) => {
        await admin.query("BEGIN");
        try {
          await admin.query("SET LOCAL ROLE supplygrid_test_tenant_bootstrap");
          await admin.query("SELECT set_config('app.organization_id',$1,true)",[workspaceA.org]);
          for (const table of ["inventory_balances","stock_batches"]) {
            for (const assignment of ["physical=-1","reserved=481"]) {
              await admin.query("SAVEPOINT quantity_constraint");
              await assert.rejects(admin.query(`UPDATE public.${table} SET ${assignment}
                WHERE (organization_id,warehouse_id) = ($1,$2)`,[workspaceA.org,a.warehouseId]),{code:"23514"});
              await admin.query("ROLLBACK TO SAVEPOINT quantity_constraint");
            }
          }
        } finally { await admin.query("ROLLBACK"); }
      });
      await reconcile(client, workspaceA, a.warehouseId);
    });

    await context.test("two competing allocations admit at most one", async () => {
      const a = await makeStock(client, workspaceA, "RACE-A");
      await write(client, workspaceA, "opening", opening(a, "100"));
      const [one, two] = await ownerFixtures(workspaceA, a, 2);
      const other = await connectTenantFixtureRuntime();
      try {
        const results = await Promise.allSettled([
          write(client, workspaceA, "reserve", reservation(a, one!, "80")),
          write(other, workspaceA, "reserve", reservation(a, two!, "60")),
        ]);
        assert.equal(results.filter((result) => result.status === "fulfilled").length, 1);
        const rejected = results.find((result) => result.status === "rejected");
        assert.equal(rejected?.reason?.code, "SG411");
        const [balance] = await read(client, workspaceA, "balances", { warehouseId: a.warehouseId });
        assert.ok(balance?.reserved === "80" || balance?.reserved === "60");
        await reconcile(client, workspaceA, a.warehouseId);
        context.diagnostic(JSON.stringify({ scenario: "A", physical: balance.physical, reserved: balance.reserved, available: balance.available }));
      } finally { await other.end(); }
    });

    await context.test("concurrent opening and warehouse archive serialize in either order", async () => {
      const peer = await connectTenantFixtureRuntime();
      const { rows } = await peer.query<{ pid: number }>("SELECT pg_backend_pid() AS pid");
      const archive = (connection: Client, location: string) => connection.query(
        "SELECT public.f06_write_warehouse($1,$2,'archive',$3,1,NULL,NULL,$4)",
        [workspaceA.org, workspaceA.session, location, request]);
      try {
        const existing = await makeStock(client, workspaceA, "RECEIPT-WINS");
        await client.query("BEGIN");
        await write(client, workspaceA, "opening", opening(existing,"10"));
        const queuedArchive = archive(peer,existing.warehouseId).catch((error: unknown) => error);
        await waitForLock(client,rows[0]!.pid);
        await client.query("COMMIT");
        assert.equal((await queuedArchive as {code?: string}).code,"SG409");
        await reconcile(client,workspaceA,existing.warehouseId);

        const closed = await makeStock(client,workspaceA,"ARCHIVE-WINS");
        await client.query("BEGIN");
        await archive(client,closed.warehouseId);
        const queuedOpening = write(peer,workspaceA,"opening",opening(closed,"10")).catch((error: unknown) => error);
        await waitForLock(client,rows[0]!.pid);
        await client.query("COMMIT");
        assert.equal((await queuedOpening as {code?: string}).code,"SG404");
        assert.deepEqual(await read(client,workspaceA,"balances",{warehouseId:closed.warehouseId}),[]);
      } finally {
        await client.query("ROLLBACK");
        await peer.end();
      }
    });

    await context.test("a stock command waiting on assignment revocation observes the current grant", async () => {
      const a = await makeStock(client,workspaceA,"REVOKED");
      await write(client,workspaceA,"opening",opening(a,"10"));
      const [lot] = await read(client,workspaceA,"batches",{warehouseId:a.warehouseId});
      const user = randomUUID(), session = randomUUID();
      await client.query("INSERT INTO public.users(id,name,email,email_verified) VALUES($1,'Inventory scope fixture',$2,true)",
        [user,`warehouse-${user}@example.invalid`]);
      await client.query("INSERT INTO public.sessions(id,token,user_id,expires_at,updated_at) VALUES($1,$2,$3,now()+interval '30 minutes',now())",
        [session,randomUUID(),user]);
      const member = await linkTenantFixtureMember(workspaceA.org,user);
      await client.query("SELECT public.f04_change_member($1,$2,$3,ARRAY['inventory_staff'],$4)",
        [workspaceA.org,workspaceA.session,member,request]);
      async function assign(ids: string[]) {
        const { rows } = await client.query<{data:{revision:string}}>(
          "SELECT public.f06_member_locations($1,$2,$3) AS data",[workspaceA.org,workspaceA.session,member]);
        await client.query("SELECT public.f06_replace_locations($1,$2,$3,$4,$5,$6)",
          [workspaceA.org,workspaceA.session,member,ids,rows[0]!.data.revision,request]);
      }
      await assign([a.warehouseId]);
      const body={batchId:lot?.id,version:lot?.version,quantity:"8",kind:"count",reason:"Verified count",evidence:"Count card"};
      const key=randomUUID();
      const staff={org:workspaceA.org,session};
      await write(client,staff,"request",body,key);
      const peer=await connectTenantFixtureRuntime();
      try {
        const { rows }=await peer.query<{pid:number}>("SELECT pg_backend_pid() AS pid");
        await client.query("BEGIN");
        await assign([]);
        const replay=write(peer,staff,"request",body,key).catch((error: unknown) => error);
        await waitForLock(client,rows[0]!.pid);
        await client.query("COMMIT");
        assert.equal((await replay as {code?:string}).code,"SG404");
        assert.deepEqual(await read(client,staff,"balances",{}),[]);
      } finally {
        await client.query("ROLLBACK");
        await peer.end();
      }
    });

    await context.test("FEFO, minimum shelf life and partial allocation settlement reconcile across lots", async () => {
      const a = await makeStock(client, workspaceA, "FEFO", true);
      const day = (plus: number) => new Date(Date.now() + plus * 86_400_000).toISOString().slice(0, 10);
      const input = { confirmed: true, source: "Several lots", reason: "Trusted count", lines: [
        { warehouseId: a.warehouseId, variantId: a.variantId, basis: "base", batchCode: "LATE", expiresOn: day(60), accepted: "50", quarantined: "0" },
        { warehouseId: a.warehouseId, variantId: a.variantId, basis: "base", batchCode: "EARLY", expiresOn: day(5), accepted: "30", quarantined: "0" },
        { warehouseId: a.warehouseId, variantId: a.variantId, basis: "base", batchCode: "MID", expiresOn: day(25), accepted: "20", quarantined: "0" },
      ] };
      await write(client, workspaceA, "opening", input);
      const [firstOwner, secondOwner] = await ownerFixtures(workspaceA, a, 2);
      const strict = reservation(a, firstOwner!, "70");
      Object.assign(strict.lines[0]!, { minShelfLife: 30 });
      await assert.rejects(write(client, workspaceA, "reserve", strict), { code: "SG411" });
      const requestKey = randomUUID();
      const reservationInput = reservation(a, secondOwner!, "40");
      const header = await write(client, workspaceA, "reserve", reservationInput, requestKey);
      assert.deepEqual(await write(client, workspaceA, "reserve", reservationInput, requestKey), header);
      const batches = await read(client, workspaceA, "batches", { warehouseId: a.warehouseId });
      const early = batches.find((b) => b.batchCode === "EARLY");
      const mid = batches.find((b) => b.batchCode === "MID");
      const late = batches.find((b) => b.batchCode === "LATE");
      assert.deepEqual([early?.reserved, mid?.reserved, late?.reserved], ["30", "10", "0"]);
      const release = { reservationId: header.id, ownerId: secondOwner, version: 1, reason: "Release 5",
        allocations: [{ batchId: early?.id, quantity: "5" }] };
      const releaseKey = randomUUID();
      await write(client, workspaceA, "release", release, releaseKey);
      await write(client, workspaceA, "release", release, releaseKey);
      await assert.rejects(write(client, workspaceA, "release", release), { code: "SG412" });
      const consume = { ...release, version: 2, allocations: [{ batchId: mid?.id, quantity: "8" }] };
      const consumeKey = randomUUID();
      await write(client, workspaceA, "consume", consume, consumeKey);
      await write(client, workspaceA, "consume", consume, consumeKey);
      await assert.rejects(write(client, workspaceA, "consume", { ...consume, version: 3 }), { code: "SG409" });
      const [stock] = await read(client, workspaceA, "balances", { warehouseId: a.warehouseId });
      assert.deepEqual([stock?.physical, stock?.reserved, stock?.available], ["92", "27", "65"]);
      await reconcile(client, workspaceA, a.warehouseId);
    });

    await context.test("all requested lines roll back when one variant is short", async () => {
      const a = await makeStock(client, workspaceA, "MULTI-A");
      const b = await makeStock(client, workspaceA, "MULTI-B");
      await write(client, workspaceA, "opening", opening(a, "10"));
      await write(client, workspaceA, "opening", opening(b, "5"));
      const [aOwner] = await ownerFixtures(workspaceA, a, 1);
      const [bOwner] = await ownerFixtures(workspaceA, b, 1);
      const input = { reason: "Two lines", lines: [
        { warehouseId: a.warehouseId, variantId: a.variantId, ownerId: aOwner, basis: "base", quantity: "2" },
        { warehouseId: b.warehouseId, variantId: b.variantId, ownerId: bOwner, basis: "base", quantity: "6" },
      ] };
      await assert.rejects(write(client, workspaceA, "reserve", input), { code: "SG411" });
      for (const stock of [a,b]) {
        const filter = { warehouseId: stock.warehouseId };
        assert.equal((await read(client, workspaceA, "balances", filter))[0]?.reserved, "0");
        assert.deepEqual(await read(client, workspaceA, "reservations", filter), []);
        assert.equal((await read(client, workspaceA, "movements", filter)).length, 1);
        await reconcile(client, workspaceA, stock.warehouseId);
      }
    });

    await context.test("concurrent multi-line reservations serialize with reversed input order", async () => {
      const a = await makeStock(client,workspaceA,"MULTI-CONCURRENT-A");
      const b = await makeStock(client,workspaceA,"MULTI-CONCURRENT-B");
      await write(client,workspaceA,"opening",opening(a,"10"));
      await write(client,workspaceA,"opening",opening(b,"10"));
      const [aFirst,aSecond] = await ownerFixtures(workspaceA,a,2);
      const [bFirst,bSecond] = await ownerFixtures(workspaceA,b,2);
      const one = {reason:"Concurrent bundle A",lines:[
        reservation(a,aFirst!,"8").lines[0], reservation(b,bFirst!,"8").lines[0],
      ]};
      const two = {reason:"Concurrent bundle B",lines:[
        reservation(b,bSecond!,"8").lines[0], reservation(a,aSecond!,"8").lines[0],
      ]};
      const peer = await connectTenantFixtureRuntime();
      try {
        const attempts = await Promise.allSettled([
          write(client,workspaceA,"reserve",one),write(peer,workspaceA,"reserve",two),
        ]);
        assert.deepEqual(attempts.map((attempt) => attempt.status==="fulfilled" ? "committed" : attempt.reason.code).sort(),["SG411","committed"]);
        for (const stock of [a,b]) {
          const [row] = await read(client,workspaceA,"balances",{warehouseId:stock.warehouseId});
          assert.deepEqual([row?.reserved,row?.available],["8","2"]);
          await reconcile(client,workspaceA,stock.warehouseId);
        }
      } finally { await peer.end(); }
    });

    await context.test("release and dispatch using the same reservation version cannot both settle stock", async () => {
      const stock = await makeStock(client,workspaceA,"SETTLEMENT-RACE");
      await write(client,workspaceA,"opening",opening(stock,"100"));
      const [owner] = await ownerFixtures(workspaceA,stock,1);
      const header = await write(client,workspaceA,"reserve",reservation(stock,owner!,"10"));
      const [lot] = await read(client,workspaceA,"batches",{warehouseId:stock.warehouseId});
      const input = {reservationId:header.id,ownerId:owner,version:1,reason:"Exact allocation settlement",
        allocations:[{batchId:lot?.id,quantity:"6"}]};
      const peer = await connectTenantFixtureRuntime();
      try {
        const attempts = await Promise.allSettled([
          write(client,workspaceA,"release",input),write(peer,workspaceA,"consume",input),
        ]);
        assert.deepEqual(attempts.map((attempt) => attempt.status==="fulfilled" ? "committed" : attempt.reason.code).sort(),["SG412","committed"]);
        const [balance] = await read(client,workspaceA,"balances",{warehouseId:stock.warehouseId});
        assert.deepEqual([balance?.physical,balance?.reserved],[attempts[0]?.status==="fulfilled" ? "100" : "94","4"]);
        await reconcile(client,workspaceA,stock.warehouseId);
      } finally { await peer.end(); }
    });

    await context.test("a queued reservation waits for a genuine receipt and commits against the new stock", async () => {
      const stock = await makeStock(client,workspaceA,"RECEIPT-RACE");
      await write(client,workspaceA,"opening",opening(stock,"10"));
      const [owner] = await ownerFixtures(workspaceA,stock,1);
      const { rows } = await client.query<{pid:number}>("SELECT pg_backend_pid() AS pid");
      await withTenantFixtureMigrator(async (admin) => {
        await admin.query("BEGIN");
        try {
          await admin.query("SET LOCAL ROLE supplygrid_test_tenant_bootstrap");
          const { rows: actors } = await admin.query<{actor:string}>("SELECT public.f07_actor($1,$2,true) AS actor",
            [workspaceA.org,workspaceA.session]);
          const receipt = {warehouseId:stock.warehouseId,variantId:stock.variantId,basis:"base",accepted:"10",quarantined:"0"};
          await admin.query(`WITH prepared AS MATERIALIZED (
            SELECT public.f07_begin_command($1,$2,'receipt-fixture',$3,$4,ARRAY[$5::uuid]) AS cmd,
              public.f07_receipt_line($1,$4,clock_timestamp(),false) AS line
          ), received AS MATERIALIZED (
            SELECT cmd,public.f07_receive(cmd,jsonb_build_array(line),'PURCHASE_RECEIPT',
              'guarded_fixture',(cmd).id,'Verified stock',clock_timestamp()) AS count FROM prepared
          ) SELECT public.f07_finish_command(cmd,(cmd).id,count,'f07_fixture','{}') FROM received`,
          [workspaceA.org,actors[0]!.actor,randomUUID(),receipt,stock.warehouseId]);
          const pending = write(client,workspaceA,"reserve",reservation(stock,owner!,"15")).catch((error: unknown) => error);
          await waitForLock(admin,rows[0]!.pid);
          await admin.query("COMMIT");
          assert.equal((await pending as Applied).count,1);
        } catch (error) {
          await admin.query("ROLLBACK");
          throw error;
        }
      });
      const [balance] = await read(client,workspaceA,"balances",{warehouseId:stock.warehouseId});
      assert.deepEqual([balance?.physical,balance?.reserved,balance?.available],["20","15","5"]);
      await reconcile(client,workspaceA,stock.warehouseId);
    });

    await context.test("a concurrent stock count approval and reservation cannot consume each other's quantities", async () => {
      const stock = await makeStock(client,workspaceA,"COUNT-RACE");
      await write(client,workspaceA,"opening",opening(stock,"100",{unitCost:"1",currency:"INR"}));
      const [owner] = await ownerFixtures(workspaceA,stock,1);
      const approver = randomUUID(), session = randomUUID();
      await client.query("INSERT INTO public.users(id,name,email,email_verified) VALUES($1,'Adjustment fixture',$2,true)",
        [approver,`approval-${approver}@example.invalid`]);
      await client.query("INSERT INTO public.sessions(id,token,user_id,expires_at,updated_at) VALUES($1,$2,$3,now()+interval '30 minutes',now())",
        [session,randomUUID(),approver]);
      const membership = await linkTenantFixtureMember(workspaceA.org,approver);
      await client.query("SELECT public.f04_change_member($1,$2,$3,ARRAY['operations_manager'],$4)",
        [workspaceA.org,workspaceA.session,membership,request]);
      await write(client,workspaceA,"delegate",{warehouseId:stock.warehouseId,membershipId:membership,
        role:"operations_manager",currency:"INR",maximum:"100"});
      const [lot] = await read(client,workspaceA,"batches",{warehouseId:stock.warehouseId});
      const count = await write(client,workspaceA,"request",{batchId:lot?.id,version:lot?.version,kind:"count",
        quantity:"10",reason:"Verified crew count",evidence:"Inventory card"});
      const peer = await connectTenantFixtureRuntime();
      try {
        const [adjustment,allocation] = await Promise.allSettled([
          write(client,{org:workspaceA.org,session},"approve",{adjustmentId:count.id,version:1,reason:"Independent confirmation"}),
          write(peer,workspaceA,"reserve",reservation(stock,owner!,"80")),
        ]);
        const [balance] = await read(client,workspaceA,"balances",{warehouseId:stock.warehouseId});
        if (adjustment.status==="fulfilled") {
          assert.ok(allocation.status==="rejected" && allocation.reason.code==="SG411");
          assert.deepEqual([balance?.physical,balance?.reserved],["10","0"]);
        } else {
          assert.equal(adjustment.reason.code,"SG412");
          assert.equal(allocation.status,"fulfilled");
          assert.deepEqual([balance?.physical,balance?.reserved],["100","80"]);
        }
        await reconcile(client,workspaceA,stock.warehouseId);
      } finally { await peer.end(); }
    });

    await context.test("internal receipts exclude goods rejected outside custody", async () => {
      const a = await makeStock(client, workspaceA, "NONCUSTODY");
      await withTenantFixtureMigrator(async (admin) => {
        await admin.query("BEGIN");
        try {
          await admin.query("SET LOCAL ROLE supplygrid_test_tenant_bootstrap");
          const { rows } = await admin.query<{ actor: string }>("SELECT public.f07_actor($1,$2,true) AS actor",
            [workspaceA.org, workspaceA.session]);
          await admin.query(`WITH prepared AS MATERIALIZED (
            SELECT public.f07_begin_command($1,$2,'receipt-fixture',$3,$4,ARRAY[$5::uuid]) AS cmd,
              public.f07_receipt_line($1,$4,clock_timestamp(),false) AS line
          ), received AS MATERIALIZED (
            SELECT cmd,public.f07_receive(cmd,jsonb_build_array(line),'PURCHASE_RECEIPT',
              'guarded_fixture',(cmd).id,'Accepted custody only',clock_timestamp()) AS count FROM prepared
          ) SELECT public.f07_finish_command(cmd,(cmd).id,count,'f07_fixture','{}') FROM received`,
          [workspaceA.org, rows[0]!.actor, randomUUID(), {
            warehouseId: a.warehouseId, variantId: a.variantId, basis: "base", accepted: "480", quarantined: "0", rejected: "20",
          }, a.warehouseId]);
          await admin.query("COMMIT");
        } catch (error) {
          await admin.query("ROLLBACK");
          throw error;
        }
      });
      const [stock] = await read(client, workspaceA, "balances", { warehouseId: a.warehouseId });
      assert.deepEqual([stock?.physical, stock?.unusable, stock?.available], ["480","0","480"]);
      await reconcile(client, workspaceA, a.warehouseId);
    });

    await context.test("injected stock, ledger, audit and outbox errors roll back all command state", async () => {
      const a = await makeStock(client, workspaceA, "ROLLBACK");
      await withTenantFixtureMigrator(async (admin) => {
        await admin.query("BEGIN");
        try {
          await admin.query(`CREATE FUNCTION public.f07_fixture_fail_write() RETURNS trigger LANGUAGE plpgsql
            SET search_path=pg_catalog,pg_temp AS $$
            BEGIN
              IF current_setting('app.f07_fixture_fault',true)=TG_TABLE_NAME THEN
                RAISE EXCEPTION USING ERRCODE='F0701';
              END IF;
              RETURN NEW;
            END $$`);
          const steps = [
            ["inventory_balances", "UPDATE"], ["stock_batches", "UPDATE"], ["stock_movements", "INSERT"],
            ["outbox_events", "INSERT"], ["audit_logs", "INSERT"], ["inventory_commands", "UPDATE"],
          ] as const;
          for (const [table, event] of steps) {
            await admin.query(`CREATE TRIGGER f07_fixture_fail AFTER ${event} ON public.${table}
              FOR EACH ROW EXECUTE FUNCTION public.f07_fixture_fail_write()`);
          }
          await admin.query("SET LOCAL ROLE supplygrid_test_tenant_bootstrap");
          const { rows } = await admin.query<{ actor: string }>("SELECT public.f07_actor($1,$2,true) AS actor",
            [workspaceA.org, workspaceA.session]);
          for (const [table] of steps) {
            const key = randomUUID();
            const rid = `rollback_${key}`;
            await admin.query("SAVEPOINT f07_failure");
            await admin.query("SELECT set_config('app.f07_fixture_fault',$1,true)", [table]);
            await assert.rejects(admin.query("SELECT public.f07_opening($1,$2,'opening',$3,$4,$5)",
              [workspaceA.org, rows[0]!.actor, opening(a,"20"), key, rid]), { code: "F0701" });
            await admin.query("ROLLBACK TO SAVEPOINT f07_failure");
            const preserved = await admin.query(`SELECT
              (SELECT count(*)::int FROM public.inventory_balances WHERE organization_id=$1 AND warehouse_id=$2) AS balances,
              (SELECT count(*)::int FROM public.stock_batches WHERE organization_id=$1 AND warehouse_id=$2) AS lots,
              (SELECT count(*)::int FROM public.stock_movements WHERE organization_id=$1 AND warehouse_id=$2) AS ledger,
              (SELECT count(*)::int FROM public.outbox_events WHERE organization_id=$1 AND payload->>'warehouseId'=$2::uuid::text) AS outbox,
              (SELECT count(*)::int FROM public.inventory_commands WHERE organization_id=$1 AND key=$3) AS replays,
              (SELECT count(*)::int FROM public.audit_logs WHERE organization_id=$1 AND request_id=$4) AS audit`,
            [workspaceA.org, a.warehouseId, key, rid]);
            assert.deepEqual(preserved.rows, [{ balances:0,lots:0,ledger:0,outbox:0,replays:0,audit:0 }]);
          }
        } finally { await admin.query("ROLLBACK"); }
      });
    });

    await context.test("an expired reservation cannot dispatch and releases remaining units exactly once", async () => {
      const a = await makeStock(client, workspaceA, "EXPIRED");
      await write(client, workspaceA, "opening", opening(a, "100"));
      const [fixture] = await ownerFixtures(workspaceA, a, 1);
      const clock = await client.query<{ expiry: string }>(
        "SELECT (clock_timestamp()+interval '1500 milliseconds')::text AS expiry");
      const input = reservation(a, fixture!, "10", clock.rows[0]!.expiry);
      const result = await write(client, workspaceA, "reserve", input);
      const [batch] = await read(client, workspaceA, "batches", { warehouseId: a.warehouseId });
      const settle = { reservationId: result.id, ownerId: fixture, version: 1, reason: "Expiry disposition",
        allocations: [{ batchId: batch?.id, quantity: "10" }] };
      const remaining = Date.parse(clock.rows[0]!.expiry) - Date.now();
      if (remaining >= 0) await delay(remaining + 25);
      const key = randomUUID();
      const peer = await connectTenantFixtureRuntime();
      try {
        const [dispatch,expiry] = await Promise.allSettled([
          write(client,workspaceA,"consume",settle),write(peer,workspaceA,"expire",settle,key),
        ]);
        assert.equal(expiry.status,"fulfilled");
        assert.ok(dispatch.status==="rejected" && ["SG409","SG414"].includes(dispatch.reason.code));
        await write(client,workspaceA,"expire",settle,key);
      } finally { await peer.end(); }
      const [stock] = await read(client, workspaceA, "balances", { warehouseId: a.warehouseId });
      assert.deepEqual([stock?.physical, stock?.reserved, stock?.available], ["100", "0", "100"]);
      await reconcile(client, workspaceA, a.warehouseId);
    });

    await context.test("damage reports block dispatch and preserve the owner's reservation until explicit release", async () => {
      const a = await makeStock(client,workspaceA,"RESERVED-DAMAGE");
      await write(client,workspaceA,"opening",opening(a,"100"));
      const [owner] = await ownerFixtures(workspaceA,a,1);
      const header = await write(client,workspaceA,"reserve",reservation(a,owner!,"30"));
      const filter = {warehouseId:a.warehouseId};
      const [lot] = await read(client,workspaceA,"batches",filter);
      await write(client,workspaceA,"request",{batchId:lot?.id,version:lot?.version,kind:"damage",quantity:"10",
        reason:"Damaged outer packaging",evidence:"Inspection log"});
      const [held] = await read(client,workspaceA,"balances",filter);
      assert.deepEqual([held?.physical,held?.reserved,held?.unusable,held?.eligible],["100","30","0","0"]);
      await assert.rejects(write(client,workspaceA,"consume",{reservationId:header.id,ownerId:owner,version:1,
        reason:"Dispatch held stock",allocations:[{batchId:lot?.id,quantity:"1"}]}),{code:"SG410"});
      await write(client,workspaceA,"release",{reservationId:header.id,ownerId:owner,version:1,
        reason:"Owner released the damaged allocation"});
      const [released] = await read(client,workspaceA,"balances",filter);
      assert.deepEqual([released?.physical,released?.reserved,released?.unusable,released?.eligible],["100","0","0","0"]);
      await reconcile(client,workspaceA,a.warehouseId);
    });

    await context.test("warehouse business-date midnight and shelf life use the captured IANA zone", async () => {
      await withTenantFixtureMigrator(async (admin) => {
        await admin.query("BEGIN READ ONLY");
        try {
          await admin.query("SET LOCAL ROLE supplygrid_test_tenant_bootstrap");
          const { rows } = await admin.query(`SELECT
            public.f07_eligible(DATE '2027-01-01','Asia/Kolkata',1,TIMESTAMPTZ '2026-12-31 18:29:59+00',false) AS before_midnight,
            public.f07_eligible(DATE '2027-01-01','Asia/Kolkata',1,TIMESTAMPTZ '2026-12-31 18:30:00+00',false) AS at_midnight,
            public.f07_eligible(DATE '2027-01-01','UTC',1,TIMESTAMPTZ '2026-12-31 18:30:00+00',false) AS utc_still_eligible,
            public.f07_eligible(DATE '2027-01-01','Asia/Kolkata',2,TIMESTAMPTZ '2026-12-31 18:29:59+00',false) AS below_minimum`);
          assert.deepEqual(rows,[{before_midnight:true,at_midnight:false,utc_still_eligible:true,below_minimum:false}]);
        } finally { await admin.query("ROLLBACK"); }
      });
    });

    await context.test("committed reservation attempts reconcile to the last unit", async () => {
      const a = await makeStock(client, workspaceA, "RACE-B");
      await write(client, workspaceA, "opening", opening(a, "100"));
      const count = process.env.GITHUB_ACTIONS === "true" ? 200 : 1000;
      const concurrency = 8;
      const owners = await ownerFixtures(workspaceA, a, count);
      const channels = await Promise.all(Array.from({ length: concurrency }, () => connectTenantFixtureRuntime()));
      const times: number[] = [];
      const start = performance.now();
      let reserved = 0, conflicts = 0, transient = 0, retries = 0;
      const unexpected: string[] = [];
      try {
        await Promise.all(channels.map(async (channel, lane) => {
          for (let i = lane; i < owners.length; i += concurrency) {
            const began = performance.now();
            const input = reservation(a, owners[i]!, "2");
            const key = randomUUID();
            for (let retry = 0; ; retry++) {
              try {
                await write(channel, workspaceA, "reserve", input, key);
                reserved++;
                break;
              } catch (error) {
                const code = error instanceof Error && "code" in error ? String(error.code) : "unknown";
                if (code === "SG411") { conflicts++; break; }
                if (code === "40P01" || code === "40001") {
                  transient++;
                  if (retry < 2) { retries++; await delay(10 * (retry + 1)); continue; }
                }
                unexpected.push(code);
                break;
              }
            }
            times.push(performance.now() - began);
          }
        }));
      } finally { await Promise.all(channels.map((channel) => channel.end())); }
      const elapsed = performance.now() - start;
      const [balance] = await read(client, workspaceA, "balances", { warehouseId: a.warehouseId });
      const [lot] = await read(client, workspaceA, "batches", { warehouseId: a.warehouseId });
      const reservations = await read(client, workspaceA, "reservations", { warehouseId: a.warehouseId, limit: 50 });
      const allocations = reservations.reduce((sum, row) => sum + BigInt(row.remaining as string), 0n);
      times.sort((x, y) => x - y);
      context.diagnostic(JSON.stringify({ scenario: "B", attempts: count, concurrency, reserved, conflicts, transient, retries, unexpected,
        durationMs: Math.round(elapsed), p95Ms: Math.round(times[Math.ceil(times.length * .95) - 1] ?? 0),
        balance: [balance?.physical, balance?.reserved, balance?.unusable, balance?.available],
        lot: [lot?.physical, lot?.reserved, lot?.unusable, lot?.available], allocations: allocations.toString() }));
      assert.deepEqual({ reserved, conflicts, unexpected }, { reserved: 50, conflicts: count - 50, unexpected: [] });
      assert.deepEqual([balance?.physical, balance?.reserved, balance?.unusable, balance?.available], ["100", "100", "0", "0"]);
      assert.equal(allocations, 100n);
      await reconcile(client, workspaceA, a.warehouseId);
    });

    await context.test("review gate detects an altered stock constraint", async () => {
      await withTenantFixtureMigrator(async (admin) => {
        await admin.query("BEGIN");
        try {
          await admin.query("ALTER TABLE public.stock_batches RENAME CONSTRAINT stock_batch_stock TO stock_batch_stock_drift");
          await assert.rejects(reviewState(admin, "test", false, undefined, "application"), /Inventory definition drift/);
        } finally { await admin.query("ROLLBACK"); }
      });
    });

    await context.test("the transactional retry boundary recovers one real PostgreSQL deadlock", async () => {
      const other = await connectTenantFixtureRuntime();
      let arrivals = 0;
      let unblock: () => void = () => {};
      const bothLocked = new Promise<void>((resolve) => { unblock = resolve; });
      const deadlocks: unknown[] = [];
      async function exercise(connection: Client, first: number, second: number) {
        let attempts = 0;
        await retryInventoryTransaction(async () => {
          attempts++;
          await connection.query("BEGIN");
          try {
            await connection.query("SELECT pg_advisory_xact_lock($1::int,$2::int)", [70807,first]);
            if (attempts===1) {
              if (++arrivals===2) unblock();
              await bothLocked;
            }
            await connection.query("SELECT pg_advisory_xact_lock($1::int,$2::int)", [70807,second]);
            await connection.query("COMMIT");
          } catch (error) {
            await connection.query("ROLLBACK");
            deadlocks.push(inventoryErrorCode(error));
            throw error;
          }
        });
        return attempts;
      }
      try {
        const attempts = await Promise.all([exercise(client,1,2),exercise(other,2,1)]);
        assert.deepEqual(attempts.sort(),[1,2]);
        assert.deepEqual(deadlocks,["40P01"]);
      } finally { await other.end(); }
    });
  } finally { await client.end(); }
});
