import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { sql } from "drizzle-orm";
import type { Client } from "pg";
import { reviewState } from "../scripts/review-state.js";
import { connectTenantFixtureRuntime, linkTenantFixtureMember, openTenantFixturePool, withTenantFixtureMigrator } from "./tenant-fixtures.js";
import { getOrganization, withTenantTransaction } from "../tenant.js";
import { readWarehouseGrantScopes } from "../warehouses.js";

type Workspace = { org: string; session: string };
const request = "f06_fixture";

async function account(client: Client) {
  const user = randomUUID();
  const session = randomUUID();
  await client.query("INSERT INTO public.users(id,name,email,email_verified) VALUES ($1,'Warehouse fixture',$2,true)",
    [user, `f06-sql-${user}@example.invalid`]);
  await client.query(`INSERT INTO public.sessions(id,token,user_id,expires_at,updated_at)
    VALUES ($1,$2,$3,clock_timestamp()+interval '15 minutes',clock_timestamp())`, [session, randomUUID(), user]);
  return { user, session };
}

async function workspace(client: Client): Promise<Workspace> {
  const { session } = await account(client);
  const { rows } = await client.query<{ id: string }>("SELECT id FROM public.f03_create($1,$2,'F06 SQL fixture',$3,'INR','UTC',$4)",
    [session, randomUUID(), `f06-sql-${randomUUID()}`, request]);
  return { org: rows[0]!.id, session };
}

function write(client: Client, scope: Workspace, command: string, input: {
  code?: string; id?: string; version?: number; data?: object; requestId?: string | null;
} = {}) {
  const payload = { code: input.code, name: "Warehouse SQL fixture", line1: "10 River Road", locality: "Indore",
    country: "IN", timezone: "UTC", ...input.data };
  return client.query<{ data: { id: string; status?: string } }>(
    "SELECT public.f06_write_warehouse($1,$2,$3,$4,$5,$6,$7,$8) AS data",
    [scope.org, scope.session, command, input.id ?? null, input.version ?? null, payload, randomUUID(),
      input.requestId === null ? null : input.requestId ?? request],
  ).then(({ rows }) => rows[0]!.data);
}

function memberState(client: Client, scope: Workspace, member: string) {
  return client.query<{ data: { revision: string; warehouseIds: string[] } }>(
    "SELECT public.f06_member_locations($1,$2,$3) AS data", [scope.org, scope.session, member],
  ).then(({ rows }) => rows[0]!.data);
}

function replace(client: Client, scope: Workspace, member: string, ids: string[], revision: string) {
  return client.query("SELECT public.f06_replace_locations($1,$2,$3,$4,$5,$6)",
    [scope.org, scope.session, member, ids, revision, request]);
}

async function checkedTransaction<T>(client: Client, work: () => Promise<T>) {
  await client.query("BEGIN");
  try { return await work(); }
  finally { await client.query("ROLLBACK"); }
}

test("F06 warehouse persistence and authorization with restricted PostgreSQL", { skip: process.env.SUPPLYGRID_F02_SPIKE === "yes" }, async (context) => {
  const runtime = await connectTenantFixtureRuntime();
  const concurrent = await connectTenantFixtureRuntime();
  const pool = openTenantFixturePool();
  try {
    const a = await workspace(runtime);
    const b = await workspace(runtime);
    const employee = await account(runtime);
    const member = await linkTenantFixtureMember(a.org, employee.user);
    await runtime.query("SELECT public.f04_change_member($1,$2,$3,ARRAY['warehouse_manager'],$4)", [a.org, a.session, member, request]);
    const main = await write(runtime, a, "create", { code: "WH-MAIN" });
    const second = await write(runtime, a, "create", { code: "WH-SECOND" });
    const foreign = await write(runtime, b, "create", { code: "WH-MAIN" });

    await context.test("restricts runtime table/column access and clears forced tenant context on connection reuse", async () => {
      for (const table of ["warehouses", "warehouse_members"]) {
        await assert.rejects(runtime.query(`SELECT * FROM public.${table}`), { code: "42501" });
        await assert.rejects(runtime.query(`INSERT INTO public.${table} DEFAULT VALUES`), { code: "42501" });
      }
      await assert.rejects(runtime.query("SELECT public.f06_scope($1,$2,'warehouse:read')", [a.org, member]), { code: "42501" });
      await withTenantFixtureMigrator((admin) => checkedTransaction(admin, async () => {
        await admin.query("SET LOCAL ROLE supplygrid_test_tenant_bootstrap");
        assert.equal((await admin.query("SELECT id FROM public.warehouses")).rowCount, 0);
        await admin.query("SELECT set_config('app.organization_id',$1,true)", [a.org]);
        assert.deepEqual(new Set((await admin.query<{ id: string }>("SELECT id FROM public.warehouses")).rows.map(({ id }) => id)),
          new Set([main.id, second.id]));
      }));
      await withTenantTransaction(pool.db, a.org, a.session, "read", async (scope) => {
        assert.equal((await readWarehouseGrantScopes(scope, "warehouse:read", [main.id]))[0]?.all_locations, true);
      });
      const after = await pool.db.execute(sql`SELECT nullif(current_setting('app.organization_id',true),'') AS tenant`);
      assert.equal(after.rows[0]?.tenant, null);
    });

    await context.test("rejects invalid capacity, coordinates, duplicate code and unintended identity/lifecycle changes", async () => {
      await assert.rejects(write(runtime, a, "create", { code: "WH-MAIN" }), { code: "23505" });
      for (const data of [{ latitude: "1.5" }, { latitude: "1", longitude: "180.000001" },
        { capacity_dimension: "mass" }, { capacity_dimension: "mass", capacity_unit: "L", capacity_value: "1" },
        { capacity_dimension: "count", capacity_unit: "pallet", capacity_value: "1.5" },
        { capacity_dimension: "volume", capacity_unit: "L", capacity_value: "NaN" }]) {
        await assert.rejects(write(runtime, a, "create", { code: "INVALID", data }), { code: "23514" });
      }
      await assert.rejects(write(runtime, a, "create", { code: "INVALID", data: { timezone: "Not/AZone" } }), { code: "SG422" });
      await assert.rejects(withTenantFixtureMigrator((admin) => checkedTransaction(admin, async () => {
        await admin.query("SET LOCAL ROLE supplygrid_test_tenant_bootstrap");
        await admin.query("SELECT set_config('app.organization_id',$1,true)", [a.org]);
        await admin.query("UPDATE public.warehouses SET code='REPLACED',version=version+1 WHERE id=$1", [main.id]);
      })), { code: "SG409" });
    });

    await context.test("enforces tenant-qualified warehouse/role edges and independent source and destination scope", async () => {
      const previous = await memberState(runtime, a, member);
      await assert.rejects(replace(runtime, a, member, [foreign.id], previous.revision), { code: "SG404" });
      await replace(runtime, a, member, [main.id], previous.revision);
      await assert.rejects(withTenantFixtureMigrator((admin) => checkedTransaction(admin, async () => {
        await admin.query("ALTER TABLE public.warehouse_members DISABLE TRIGGER f06_member_eligibility");
        await admin.query("SET LOCAL ROLE supplygrid_test_tenant_bootstrap");
        await admin.query("SELECT set_config('app.organization_id',$1,true)", [a.org]);
        await admin.query(`INSERT INTO public.warehouse_members (organization_id,warehouse_id,membership_id,role_id)
          SELECT organization_id,$2,membership_id,role_id FROM public.warehouse_members
          WHERE organization_id=$1 AND warehouse_id=$3 AND membership_id=$4`, [a.org, foreign.id, main.id, member]);
      })), { code: "23503" });
      await assert.rejects(withTenantFixtureMigrator((admin) => checkedTransaction(admin, async () => {
        await admin.query("SET LOCAL ROLE supplygrid_test_tenant_bootstrap");
        await admin.query("SELECT set_config('app.organization_id',$1,true)", [a.org]);
        await admin.query(`INSERT INTO public.warehouse_members (organization_id,warehouse_id,membership_id,role_id)
          SELECT organization_id,warehouse_id,membership_id,role_id FROM public.warehouse_members
          WHERE organization_id=$1 AND warehouse_id=$2 AND membership_id=$3`, [a.org, main.id, member]);
      })), { code: "23505" });
      const fresh = await memberState(runtime, a, member);
      assert.deepEqual(fresh.warehouseIds, [main.id]);
      const forbidden = await withTenantTransaction(pool.db, a.org, employee.session, "read", async (scope) => {
        const [same] = await readWarehouseGrantScopes(scope, "warehouse:read", [main.id]);
        assert.deepEqual(same?.warehouse_ids, [main.id]);
        assert.equal(same?.all_locations, false);
        assert.deepEqual(await readWarehouseGrantScopes(scope, "warehouse:read", [second.id]), []);
        assert.deepEqual(await readWarehouseGrantScopes(scope, "warehouse:read", [main.id, second.id]), []);
        assert.equal((await readWarehouseGrantScopes(scope, "warehouse:read", [main.id, foreign.id])).length, 0);
        return readWarehouseGrantScopes(scope, "warehouse:archive", [main.id]);
      });
      assert.deepEqual(forbidden, []);
      // Scope reads after rollback/reuse cannot recover a revoked or uncommitted edge.
      await assert.rejects(checkedTransaction(runtime, async () => {
        await replace(runtime, a, member, [], fresh.revision);
        throw new Error("test rollback");
      }), /test rollback/);
      assert.deepEqual(await memberState(runtime, a, member), fresh);
    });

    await context.test("rolls back onboarding and audit together; archive serializes with assignment", async () => {
      const fresh = await workspace(runtime);
      await assert.rejects(write(runtime, fresh, "create", { code: "ROLLBACK", requestId: null }), { code: "23502" });
      const readWorkspace = () => withTenantTransaction(pool.db, fresh.org, fresh.session, "read", getOrganization);
      assert.equal((await readWorkspace())?.warehouseCompletedAt, null);
      const committed = await write(runtime, fresh, "create", { code: "ROLLBACK" });
      assert.ok((await readWorkspace())?.warehouseCompletedAt instanceof Date);
      await withTenantFixtureMigrator((admin) => checkedTransaction(admin, async () => {
        await admin.query("SET LOCAL ROLE supplygrid_test_tenant_bootstrap");
        const audit = await admin.query<{ resource_id: string; action: string }>(
          "SELECT resource_id,action FROM public.audit_logs WHERE organization_id=$1 AND resource_type='warehouse'", [fresh.org]);
        assert.deepEqual(audit.rows, [{ resource_id: committed.id, action: "warehouse.create" }]);
      }));
      const previous = await memberState(runtime, a, member);
      await runtime.query("BEGIN");
      try {
        await write(runtime, a, "archive", { id: main.id, version: 1 });
        const pid = (await concurrent.query<{ pid: number }>("SELECT pg_backend_pid() AS pid")).rows[0]?.pid;
        let finished = false;
        const attempt = replace(concurrent, a, member, [main.id, second.id], previous.revision)
          .then(() => "unexpected", (error: unknown) => error instanceof Error && "code" in error ? error.code : "unknown")
          .finally(() => { finished = true; });
        let waiting = false;
        for (let retry = 0; retry < 50 && !finished; retry++) {
          const lock = await runtime.query<{ blocked: boolean }>("SELECT pg_backend_pid()=ANY(pg_blocking_pids($1)) AS blocked", [pid]);
          if (lock.rows[0]?.blocked) { waiting = true; break; }
          await delay(15);
        }
        assert.equal(waiting, true);
        await runtime.query("COMMIT");
        assert.equal(await attempt, "SG412");
      } finally { await runtime.query("ROLLBACK"); }
      assert.deepEqual((await memberState(runtime, a, member)).warehouseIds, []);
    });

    await context.test("review rejects schema drift even when object names are preserved", async () => {
      const cases = [
        "ALTER TABLE public.warehouses DISABLE TRIGGER f06_warehouse_identity",
        "ALTER POLICY f06_tenant ON public.warehouses USING (true)",
        "ALTER TABLE public.warehouse_members DROP CONSTRAINT warehouse_members_role_fk",
        "GRANT SELECT (code) ON public.warehouses TO supplygrid_test_runtime",
      ];
      for (const statement of cases) {
        await withTenantFixtureMigrator((admin) => checkedTransaction(admin, async () => {
          await admin.query(statement);
          await assert.rejects(reviewState(admin, "test", false, undefined, "application"));
        }));
      }
      await withTenantFixtureMigrator((admin) => reviewState(admin, "test", false, undefined, "application"));
    });
  } finally { await Promise.all([runtime.end(), concurrent.end(), pool.close()]); }
});
