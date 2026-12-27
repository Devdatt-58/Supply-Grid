import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import type { Client } from "pg";
import { reviewState } from "../scripts/review-state.js";
import { connectTenantFixtureRuntime, linkTenantFixtureMember, openTenantFixturePool, withTenantFixtureMigrator } from "./tenant-fixtures.js";
import { withTenantTransaction } from "../tenant.js";
import { readPermissionGrants } from "../employees.js";

async function account(client: Client) {
  const user = randomUUID();
  const session = randomUUID();
  const email = `f04-sql-${user}@example.invalid`;
  await client.query("INSERT INTO public.users(id,name,email,email_verified) VALUES ($1,'Employee SQL fixture',$2,true)", [user, email]);
  await client.query(`INSERT INTO public.sessions(id,token,user_id,expires_at,updated_at)
    VALUES ($1,$2,$3,clock_timestamp()+interval '15 minutes',clock_timestamp())`, [session, randomUUID(), user]);
  return { user, session, email };
}

async function organization(client: Client, session: string) {
  const result = await client.query<{ id: string }>(
    "SELECT id FROM public.f03_create($1,$2,'F04 SQL fixture',$3,'INR','UTC','f04_fixture')",
    [session, randomUUID(), `f04-sql-${randomUUID()}`]);
  return result.rows[0]!.id;
}

function issue(client: Client, org: string, session: string, email: string) {
  const hash = createHash("sha256").update(randomUUID()).digest("hex");
  return client.query<{ result: { id?: string; error?: string } }>(
    "SELECT public.f04_issue($1,$2,NULL,$3,'operations_manager',$4,'f04_fixture') AS result", [org, session, email, hash])
    .then(({ rows }) => ({ hash, result: rows[0]!.result }));
}

async function resultCode(query: Promise<unknown>) {
  try { await query; return "accepted"; }
  catch (error) { return error && typeof error === "object" && "code" in error ? error.code : "unknown"; }
}

async function waitForBlocked(blocker: Client, blockedPid: number) {
  for (let attempt = 0; attempt < 80; attempt++) {
    const { rows } = await blocker.query<{ blocked: boolean }>(
      "SELECT pg_backend_pid() = ANY(pg_blocking_pids($1)) AS blocked", [blockedPid]);
    if (rows[0]?.blocked) return;
    await delay(20);
  }
  assert.fail("The protected operation did not wait on the organization lock.");
}

test("F04 authorization with the restricted PostgreSQL runtime", { skip: process.env.SUPPLYGRID_F02_SPIKE === "yes" }, async (context) => {
  const runtime = await connectTenantFixtureRuntime();
  const parallel = await connectTenantFixtureRuntime();
  const pool = openTenantFixturePool();
  try {
    const owner = await account(runtime);
    const successor = await account(runtime);
    const recipient = await account(runtime);
    const a = await organization(runtime, owner.session);
    const b = await organization(runtime, successor.session);
    const replacement = await linkTenantFixtureMember(a, successor.user);
    const memberB = await linkTenantFixtureMember(b, recipient.user);
    const { rows: [backend] } = await parallel.query<{ pid: number }>("SELECT pg_backend_pid() AS pid");

    await context.test("denies unknown permissions, direct table access, and foreign references", async () => {
      for (const table of ["permissions", "role_permissions", "invitations", "invitation_budgets"]) {
        assert.equal(await resultCode(runtime.query(`SELECT * FROM public.${table}`)), "42501");
      }
      assert.equal(await resultCode(runtime.query("SELECT public.f04_seed($1)", [a])), "42501");
      assert.equal(await resultCode(runtime.query("SELECT public.f04_require($1,$2,'unknown:permission')", [a, owner.session])), "42501");
      assert.equal(await resultCode(runtime.query(
        "SELECT public.f04_change_member($1,$2,$3,ARRAY['owner'],'f04_fixture')", [a, owner.session, replacement])), "SG422");
      assert.equal(await resultCode(runtime.query(
        "SELECT public.f04_change_member($1,$2,$3,ARRAY['operations_manager'],'f04_fixture')", [a, owner.session, memberB])), "SG404");
      assert.equal((await runtime.query("SELECT * FROM public.f04_access($1,$2)", [a, successor.session])).rowCount, 0);
      assert.equal((await runtime.query("SELECT * FROM public.f04_access($1,$2)", [a, randomUUID()])).rowCount, 0);

      await withTenantFixtureMigrator(async (admin) => {
        await admin.query("BEGIN");
        try {
          await admin.query("SET LOCAL ROLE supplygrid_test_tenant_bootstrap");
          await admin.query("SAVEPOINT foreign_role");
          assert.equal(await resultCode(admin.query(`INSERT INTO public.role_permissions
            SELECT $1,id,key,'member:read' FROM public.roles WHERE organization_id=$2 AND key='operations_manager'`, [a, b])), "23503");
          await admin.query("ROLLBACK TO SAVEPOINT foreign_role");
          assert.equal(await resultCode(admin.query(`INSERT INTO public.role_permissions
            SELECT $1,id,key,'unknown:permission' FROM public.roles WHERE organization_id=$1 AND key='operations_manager'`, [a])), "23503");
          await admin.query("ROLLBACK TO SAVEPOINT foreign_role");
          const count = await admin.query("SELECT count(*)::integer AS total FROM public.role_permissions WHERE organization_id=$1", [a]);
          await admin.query("SELECT public.f04_seed($1), public.f04_seed($1)", [a]);
          assert.deepEqual((await admin.query("SELECT count(*)::integer AS total FROM public.role_permissions WHERE organization_id=$1", [a])).rows, count.rows);
          assert.equal((await admin.query("SELECT key FROM public.roles WHERE organization_id=$1", [a])).rowCount, 7);
        } finally { await admin.query("ROLLBACK"); }
      });
    });

    await context.test("serializes invitation budgets across existing runtime connections", async () => {
      async function issueBatch(client: Client) {
        const results = [];
        for (let i = 0; i < 12; i++) results.push(await issue(client, b, successor.session, `quota-${randomUUID()}@example.invalid`));
        return results;
      }
      const outcomes = (await Promise.all([issueBatch(runtime), issueBatch(parallel)])).flat();
      assert.equal(outcomes.filter(({ result }) => Boolean(result.id)).length, 20);
      assert.equal(outcomes.filter(({ result }) => result.error === "RATE_LIMITED").length, 4);
    });

    await context.test("acceptance revalidates a session revoked while waiting on the organization", async () => {
      const { result, hash } = await issue(runtime, a, owner.session, recipient.email);
      assert.ok(result.id);
      await runtime.query("BEGIN");
      try {
        await runtime.query("SELECT * FROM public.f03_lock($1,$2,true)", [a, owner.session]);
        const pending = resultCode(parallel.query("SELECT public.f04_accept($1,$2,'f04_fixture')", [recipient.session, hash]));
        try {
          await waitForBlocked(runtime, backend!.pid);
          await runtime.query("DELETE FROM public.sessions WHERE id=$1", [recipient.session]);
          await runtime.query("COMMIT");
        } finally {
          await runtime.query("ROLLBACK");
        }
        assert.equal(await pending, "SG404");
      } catch (error) {
        await runtime.query("ROLLBACK");
        throw error;
      }
      const list = await runtime.query<{ row: { status: string } }>(
        "SELECT row FROM public.f04_invitations($1,$2,NULL,'pending',20) AS f(row)", [a, owner.session]);
      assert.equal(list.rows[0]?.row.status, "pending");
    });

    await context.test("ownership transfer serializes with role changes and deactivation", async () => {
      for (const roles of [["sales_employee"], null]) {
        const previous = roles === null ? successor : owner;
        const next = roles === null ? owner : successor;
        const originalOwner = (await runtime.query<{ member_id: string }>(
          "SELECT member_id FROM public.f03_lock($1,$2,false)", [a, previous.session])).rows[0]!.member_id;
        const target = roles === null ? (await runtime.query<{ member_id: string }>(
          "SELECT member_id FROM public.f03_lock($1,$2,false)", [a, next.session])).rows[0]!.member_id : replacement;
        await runtime.query("BEGIN");
        try {
          await runtime.query("SELECT * FROM public.f03_lock($1,$2,true)", [a, previous.session]);
          const pending = resultCode(parallel.query("SELECT public.f04_change_member($1,$2,$3,$4,'f04_fixture')",
            [a, previous.session, target, roles]));
          try {
            await waitForBlocked(runtime, backend!.pid);
            await runtime.query("SELECT public.f03_transfer($1,$2,$3,'Fixture transfer','f04_fixture')", [a, previous.session, target]);
            await runtime.query("COMMIT");
          } finally { await runtime.query("ROLLBACK"); }
          assert.equal(await pending, "SG403");
          assert.notEqual(originalOwner, target);
          const ownerRows = await runtime.query<{ data: { id: string } }>(
            "SELECT data FROM public.f04_members($1,$2,NULL,NULL,NULL,'owner',NULL,3) AS f(data)", [a, next.session]);
          assert.deepEqual(ownerRows.rows.map(({ data }) => data.id), [target]);
        } catch (error) {
          await runtime.query("ROLLBACK");
          throw error;
        }
      }
    });

    await context.test("catalog detects routine, column grant and RLS drift and grant reads clear on rollback", async () => {
      await withTenantFixtureMigrator(async (admin) => {
        const drift = [
          "CREATE POLICY f04_unexpected ON public.invitations FOR SELECT TO supplygrid_test_runtime USING (true)",
          "GRANT SELECT (token_hash) ON public.invitations TO supplygrid_test_runtime",
          "GRANT SELECT (token) ON public.sessions TO supplygrid_test_tenant_bootstrap",
          `CREATE FUNCTION public.catalog_fixture() RETURNS integer LANGUAGE sql SECURITY DEFINER
            SET search_path = pg_catalog, pg_temp AS 'SELECT 1'`,
        ];
        for (const change of drift) {
          await admin.query("BEGIN");
          try {
            await admin.query(change);
            await assert.rejects(reviewState(admin, "test", false, undefined, "application"), { code: "ERR_ASSERTION" });
          } finally { await admin.query("ROLLBACK"); }
        }
      });
      assert.equal(await withTenantTransaction(pool.db, a, recipient.session, "read", readPermissionGrants), null);
      await assert.rejects(withTenantTransaction(pool.db, a, owner.session, "read", async (scope) => {
        assert.ok((await readPermissionGrants(scope)).some((grant) => grant.permission_key === "member:read"));
        throw new Error("rollback fixture grant read");
      }), /rollback fixture grant read/);
      const scope = await withTenantTransaction(pool.db, b, successor.session, "read", readPermissionGrants);
      assert.ok(scope?.some((grant) => grant.permission_key === "member:read"));
      assert.equal(await withTenantTransaction(pool.db, a, recipient.session, "read", readPermissionGrants), null);
    });

    await context.test("a queued protected read observes role removal", async () => {
      await runtime.query("SELECT public.f04_change_member($1,$2,$3,ARRAY['operations_manager'],'f04_fixture')",
        [a, owner.session, replacement]);
      await runtime.query("BEGIN");
      try {
        await runtime.query("SELECT * FROM public.f03_lock($1,$2,true)", [a, owner.session]);
        const pending = resultCode(parallel.query(
          "SELECT public.f04_members($1,$2,NULL,NULL,NULL,NULL,NULL,20)", [a, successor.session]));
        try {
          await waitForBlocked(runtime, backend!.pid);
          await runtime.query("SELECT public.f04_change_member($1,$2,$3,ARRAY[]::text[],'f04_fixture')",
            [a, owner.session, replacement]);
          await runtime.query("COMMIT");
        } finally { await runtime.query("ROLLBACK"); }
        assert.equal(await pending, "SG403");
      } catch (error) {
        await runtime.query("ROLLBACK");
        throw error;
      }
    });
  } finally {
    await Promise.all([runtime.end(), parallel.end(), pool.close()]);
  }
});
