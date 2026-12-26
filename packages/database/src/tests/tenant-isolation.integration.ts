import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import type { Client } from "pg";
import { sql } from "drizzle-orm";
import { getOrganization, TenantAccessLost, withTenantTransaction } from "../tenant.js";
import { reviewState } from "../scripts/review-state.js";
import {
  connectTenantFixtureRuntime, linkTenantFixtureMember, openTenantFixturePool, withTenantFixtureMigrator,
} from "./tenant-fixtures.js";

async function expectCode(work: () => Promise<unknown>, code: string) {
  try { await work(); } catch (error) {
    assert.equal(error && typeof error === "object" && "code" in error ? error.code : "missing", code);
    return;
  }
  assert.fail(`Expected PostgreSQL rejection ${code}.`);
}

async function account(client: Client, verified = true) {
  const user = randomUUID();
  const session = randomUUID();
  await client.query("INSERT INTO public.users(id, name, email, email_verified) VALUES ($1, $2, $3, $4)",
    [user, "Tenant SQL fixture", `sql-${user}@example.invalid`, verified]);
  await client.query(`INSERT INTO public.sessions(id,token,user_id,expires_at,updated_at)
    VALUES ($1,$2,$3,now() + interval '15 minutes',now())`, [session, randomUUID(), user]);
  return { user, session };
}

async function workspace(client: Client, session: string, slug: string, key = randomUUID(), name = "Tenant SQL fixture") {
  const result = await client.query<{ id: string; slug: string }>(
    "SELECT * FROM public.f03_create($1,$2,$3,$4,'INR','Asia/Kolkata','req_tenant_sql')", [session, key, name, slug],
  );
  assert.equal(result.rows.length, 1);
  return result.rows[0]!;
}

async function setScope(client: Client, organization: string, session: string) {
  await client.query("SELECT set_config('app.organization_id',$1,true),set_config('app.tenant_session',$2,true)", [organization, session]);
}

async function run(client: Client, work: () => Promise<void>) {
  await client.query("BEGIN");
  try { await work(); } finally { await client.query("ROLLBACK"); }
}

async function waitForBlockedFixture(blocker: Client, waitingPid: number) {
  for (let i = 0; i < 60; i++) {
    const result = await blocker.query("SELECT pg_backend_pid() = ANY(pg_blocking_pids($1)) AS waiting", [waitingPid]);
    if (result.rows[0]?.waiting === true) return;
    await delay(20);
  }
  assert.fail("The fixture must be waiting before its session is revoked.");
}

test("F03 isolation against the restricted PostgreSQL login", { skip: process.env.SUPPLYGRID_F02_SPIKE === "yes" }, async (context) => {
  const runtime = await connectTenantFixtureRuntime();
  const concurrent = await connectTenantFixtureRuntime();
  try {
    const onlyA = await account(runtime);
    const onlyB = await account(runtime);
    const both = await account(runtime);
    const none = await account(runtime);
    const unverified = await account(runtime, false);
    const a = await workspace(runtime, onlyA!.session, `a-${randomUUID()}`);
    const b = await workspace(runtime, onlyB!.session, `b-${randomUUID()}`);
    const memberA = await linkTenantFixtureMember(a.id, both!.user);
    const memberB = await linkTenantFixtureMember(b.id, both!.user);
    const inactiveA = await linkTenantFixtureMember(a.id, onlyB.user, "inactive");
    const unverifiedA = await linkTenantFixtureMember(a.id, unverified.user);

    await context.test("discovery filters active memberships by session and exact slug", async () => {
      const list = async (session: string, slug: string | null = null) =>
        (await runtime.query<{ id: string }>("SELECT id FROM public.f03_list($1,$2,NULL,50)", [session, slug])).rows.map(({ id }) => id);
      assert.deepEqual(await list(onlyA!.session), [a.id]);
      assert.deepEqual(await list(onlyB!.session), [b.id]);
      assert.deepEqual(await list(both!.session), [a.id, b.id]);
      assert.deepEqual(await list(none!.session), []);
      assert.deepEqual(await list(onlyA!.session, b.slug), []);
      assert.deepEqual(await list(randomUUID()), []);
      assert.deepEqual(await list(both!.session, b.slug), [b.id]);
      await expectCode(() => linkTenantFixtureMember(a.id, both.user), "23505");
      await expectCode(() => runtime.query("SELECT public.f03_actor($1,false)", [onlyA!.session]), "42501");
      await expectCode(() => runtime.query("SET ROLE supplygrid_test_tenant_bootstrap"), "42501");
      await expectCode(() => workspace(runtime, unverified!.session, `u-${randomUUID()}`), "SG403");
      await expectCode(() => workspace(runtime, onlyA!.session, "admin"), "23514");
    });

    await context.test("same key is atomic across connections and different input conflicts", async () => {
      const key = randomUUID();
      const slug = `retry-${randomUUID()}`;
      const [first, second] = await Promise.all([
        workspace(runtime, onlyA!.session, slug, key), workspace(concurrent, onlyA!.session, slug, key),
      ]);
      assert.deepEqual(first, second);
      await expectCode(() => workspace(runtime, onlyA!.session, slug, key, "Changed"), "SG409");
      await expectCode(() => workspace(runtime, onlyB!.session, slug, key), "23505");
      assert.equal((await runtime.query("SELECT * FROM public.f03_lock($1,$2,false)", [first.id, onlyB!.session])).rowCount, 0);
      await runtime.query("SELECT public.f03_archive($1,$2,$3,'fixture archive','req_archive')", [first.id, onlyA!.session, "Tenant SQL fixture"]);
      await expectCode(() => workspace(runtime, onlyA!.session, slug, key), "SG404");
      await expectCode(() => workspace(runtime, onlyB!.session, slug), "23505");
    });

    await context.test("creation revalidates a session after waiting for its request key", async () => {
      const actor = await account(runtime);
      const key = randomUUID();
      const slug = `revoked-${randomUUID()}`;
      const { rows: [backend] } = await concurrent.query<{ pid: number }>("SELECT pg_backend_pid() AS pid");
      const lockKey = "hashtextextended(jsonb_build_array('organization.create', $1::text, $2::text)::text, 0)";
      await runtime.query(`SELECT pg_advisory_lock(${lockKey})`, [actor.user, key]);
      const creation = workspace(concurrent, actor.session, slug, key).then(
        () => "accepted", (error: unknown) => error && typeof error === "object" && "code" in error ? error.code : "unknown",
      );
      try {
        await waitForBlockedFixture(runtime, backend!.pid);
        await runtime.query("DELETE FROM public.sessions WHERE id=$1", [actor.session]);
      } finally {
        await runtime.query(`SELECT pg_advisory_unlock(${lockKey})`, [actor.user, key]);
        await creation;
      }
      assert.equal(await creation, "SG403");
      await withTenantFixtureMigrator((admin) => run(admin, async () => {
        await admin.query("SET LOCAL ROLE supplygrid_test_tenant_bootstrap");
        assert.equal((await admin.query("SELECT id FROM public.organizations WHERE slug=$1", [slug])).rowCount, 0);
        assert.equal((await admin.query("SELECT key FROM public.idempotency_keys WHERE key=$1", [key])).rowCount, 0);
      }));
    });

    await context.test("expired creation keys can be claimed again without reopening the previous workspace", async () => {
      const key = randomUUID();
      const old = await workspace(runtime, onlyA.session, `expired-${randomUUID()}`, key);
      await withTenantFixtureMigrator(async (admin) => {
        await admin.query("BEGIN");
        try {
          await admin.query("SET LOCAL ROLE supplygrid_test_tenant_bootstrap");
          const result = await admin.query(`UPDATE public.idempotency_keys
            SET created_at=clock_timestamp()-interval '25 hours', expires_at=clock_timestamp()-interval '1 hour'
            WHERE actor_id=$1 AND operation='organization.create' AND key=$2 AND organization_id=$3`, [onlyA.user, key, old.id]);
          assert.equal(result.rowCount, 1);
          await admin.query("COMMIT");
        } catch (error) {
          await admin.query("ROLLBACK");
          throw error;
        }
      });
      const slug = `renewed-${randomUUID()}`;
      const current = await workspace(runtime, onlyA.session, slug, key);
      assert.notEqual(current.id, old.id);
      assert.deepEqual(await workspace(concurrent, onlyA.session, slug, key), current);
    });

    await context.test("missing, wrong, malformed, and reused context denies cross-tenant reads and joins", async () => {
      const query = () => runtime.query<{ id: string }>("SELECT id FROM public.organizations WHERE id IN ($1,$2) ORDER BY id", [a.id, b.id]);
      assert.deepEqual((await query()).rows, []);
      await run(runtime, async () => {
        await setScope(runtime, b.id, onlyA!.session);
        assert.deepEqual((await query()).rows, []);
      });
      await run(runtime, async () => {
        await setScope(runtime, "bad-uuid", onlyA!.session);
        await expectCode(query, "22P02");
      });
      await run(runtime, async () => {
        await setScope(runtime, a.id, both!.session);
        assert.deepEqual((await query()).rows, [{ id: a.id }]);
        const visible = await runtime.query(`
          SELECT o.id, m.id AS member FROM public.organizations o
          JOIN public.memberships m ON o.id = m.organization_id
          WHERE m.id IN ($1,$2)`, [memberA, memberB]);
        assert.deepEqual(visible.rows, [{ id: a.id, member: memberA }]);
        const crossed = await runtime.query(`
          SELECT r.id FROM public.memberships m JOIN public.roles r ON r.organization_id <> m.organization_id
          WHERE m.id = $1 AND r.organization_id = $2`, [memberA, b.id]);
        assert.equal(crossed.rowCount, 0);
      });
      await runtime.query("BEGIN");
      await setScope(runtime, b.id, both!.session);
      assert.deepEqual((await query()).rows, [{ id: b.id }]);
      await runtime.query("COMMIT");
      assert.deepEqual((await query()).rows, []);
      assert.deepEqual((await query()).rows, [], "Same pooled connection retains neither context setting.");
    });

    await context.test("runtime writes remain tenant scoped and foreign keys reject foreign memberships", async () => {
      await run(runtime, async () => {
        await setScope(runtime, a.id, onlyA!.session);
        await runtime.query("SELECT public.f03_update_settings($1,$2,'Updated',NULL,NULL,'req_settings')", [a.id, onlyA.session]);
        assert.equal((await runtime.query("SELECT name FROM public.organizations WHERE id=$1", [a.id])).rows[0]?.name, "Updated");
        await expectCode(() => runtime.query("SELECT public.f03_update_settings($1,$2,'Denied',NULL,NULL,'req_denied')",
          [b.id, onlyA.session]), "SG404");
      });
      await run(runtime, async () => {
        await setScope(runtime, a.id, onlyA!.session);
        await expectCode(() => runtime.query("UPDATE public.organizations SET name='Denied' WHERE id=$1", [b.id]), "42501");
      });
      await run(runtime, async () => {
        await setScope(runtime, a.id, onlyA!.session);
        await expectCode(() => runtime.query("DELETE FROM public.organizations WHERE id=$1", [b.id]), "42501");
      });
      await run(runtime, async () => {
        await setScope(runtime, a.id, both!.session);
        await expectCode(() => runtime.query("SELECT public.f03_update_settings($1,$2,'Denied',NULL,NULL,'req_denied')",
          [a.id, both.session]), "SG403");
      });
      await run(runtime, async () => {
        await setScope(runtime, a.id, both!.session);
        await expectCode(() => runtime.query(`
          INSERT INTO public.audit_logs (organization_id,actor_membership_id,action,resource_type,resource_id,request_id)
          VALUES ($1,$2,'organization.settings_updated','organization',$1,'req_cross_tenant')`, [b.id, memberA]), "42501");
      });
      await withTenantFixtureMigrator((admin) => run(admin, async () => {
        await admin.query("SET LOCAL ROLE supplygrid_test_tenant_bootstrap");
        await expectCode(() => admin.query(`
          INSERT INTO public.audit_logs (organization_id,actor_membership_id,action,resource_type,resource_id,request_id)
          VALUES ($1,$2,'fixture','organization',$1,'req_cross_fk')`, [a.id, memberB]), "23503");
      }));
      await expectCode(() => runtime.query("SELECT * FROM public.idempotency_keys"), "42501");
      await expectCode(() => runtime.query("UPDATE public.organizations SET slug='changed' WHERE id=$1", [a.id]), "42501");
    });

    await context.test("the production-shaped pool reuses its connection after commit and rollback without tenant state", async () => {
      const pool = openTenantFixturePool();
      const probe = sql`SELECT pg_backend_pid() AS pid,
        NULLIF(current_setting('app.organization_id',true),'') AS org,
        NULLIF(current_setting('app.tenant_session',true),'') IS NOT NULL AS scoped`;
      try {
        const initial = (await pool.db.execute(probe)).rows[0];
        const committed = await withTenantTransaction(pool.db, a.id, both.session, "read",
          async ({ tx }) => (await tx.execute(probe)).rows[0]);
        assert.deepEqual(committed, { pid: initial?.pid, org: a.id, scoped: true });
        assert.deepEqual((await pool.db.execute(probe)).rows[0], initial);
        const rollback = new Error("fixture rollback");
        await assert.rejects(() => withTenantTransaction(pool.db, b.id, both.session, "write", async ({ tx }) => {
          assert.deepEqual((await tx.execute(probe)).rows[0], { pid: initial?.pid, org: b.id, scoped: true });
          throw rollback;
        }), (error) => error === rollback);
        assert.deepEqual((await pool.db.execute(probe)).rows[0], initial);
      } finally {
        await pool.close();
      }
    });

    await context.test("losing a valid session during scoped work returns typed access denial", async () => {
      const actor = await account(runtime);
      const organization = await workspace(runtime, actor.session, `signout-${randomUUID()}`);
      const pool = openTenantFixturePool();
      try {
        await assert.rejects(() => withTenantTransaction(pool.db, organization.id, actor.session, "read", async (scope) => {
          await concurrent.query("DELETE FROM public.sessions WHERE id=$1", [actor.session]);
          return getOrganization(scope);
        }), TenantAccessLost);
      } finally {
        await pool.close();
      }
    });

    await context.test("the catalog gate rejects unexpected policies and function grants", async () => {
      await withTenantFixtureMigrator(async (admin) => {
        await run(admin, async () => {
          await admin.query("CREATE POLICY fixture_review ON public.organizations FOR SELECT TO supplygrid_test_runtime USING (false)");
          await assert.rejects(reviewState(admin, "test", false, undefined, "application"), { code: "ERR_ASSERTION" });
        });
        await run(admin, async () => {
          await admin.query("SET LOCAL ROLE supplygrid_test_tenant_bootstrap");
          await admin.query("GRANT EXECUTE ON FUNCTION public.f03_list(text,text,text,integer) TO supplygrid_test_migrator");
          await admin.query("RESET ROLE");
          await assert.rejects(reviewState(admin, "test", false, undefined, "application"), { code: "ERR_ASSERTION" });
        });
        await reviewState(admin, "test", false, undefined, "application");
      });
    });

    await context.test("failure after organization insert rolls back the whole command", async () => {
      const actor = await account(runtime);
      const slug = `rollback-${randomUUID()}`;
      const key = randomUUID();
      await withTenantFixtureMigrator(async (admin) => {
        // The fixture identifier is generated locally and validated before use in DDL.
        assert.match(actor.user, /^[a-f0-9-]{36}$/);
        const fixture = `fixture_${actor.user.replaceAll("-", "")}`;
        await admin.query(`CREATE FUNCTION public.${fixture}() RETURNS trigger LANGUAGE plpgsql AS $$
          BEGIN IF NEW.user_id = '${actor.user}' THEN RAISE EXCEPTION 'fixture failure'; END IF; RETURN NEW; END $$;
          CREATE TRIGGER ${fixture} BEFORE INSERT ON public.memberships FOR EACH ROW EXECUTE FUNCTION public.${fixture}()`);
        try {
          await expectCode(() => workspace(runtime, actor.session, slug, key), "P0001");
          assert.equal((await runtime.query("SELECT * FROM public.f03_list($1,$2,NULL,1)", [actor.session, slug])).rowCount, 0);
          await run(admin, async () => {
            await admin.query("SET LOCAL ROLE supplygrid_test_tenant_bootstrap");
            assert.equal((await admin.query("SELECT id FROM public.organizations WHERE slug=$1", [slug])).rowCount, 0);
            assert.equal((await admin.query("SELECT id FROM public.memberships WHERE user_id=$1", [actor.user])).rowCount, 0);
            assert.equal((await admin.query("SELECT key FROM public.idempotency_keys WHERE key=$1", [key])).rowCount, 0);
          });
        } finally {
          await admin.query(`DROP TRIGGER ${fixture} ON public.memberships; DROP FUNCTION public.${fixture}()`);
        }
      });
      assert.equal((await workspace(runtime, actor.session, slug, key)).slug, slug);
    });

    await context.test("concurrent transfer revokes former owner and preserves exactly one active owner", async () => {
      for (const invalid of [memberB, inactiveA, unverifiedA]) {
        await expectCode(() => runtime.query("SELECT public.f03_transfer($1,$2,$3,'fixture','req_transfer')",
          [a.id, onlyA.session, invalid]), "SG422");
      }
      const transfer = (client: Client) => client.query("SELECT public.f03_transfer($1,$2,$3,'fixture','req_transfer')",
        [a.id, onlyA!.session, memberA]);
      const results = await Promise.allSettled([transfer(runtime), transfer(concurrent)]);
      assert.equal(results.filter(({ status }) => status === "fulfilled").length, 1);
      await expectCode(() => runtime.query("SELECT public.f03_archive($1,$2,$3,'fixture','req_archive')",
        [a.id, onlyA!.session, "Tenant SQL fixture"]), "SG403");
      await run(runtime, async () => {
        await setScope(runtime, a.id, both!.session);
        assert.deepEqual((await runtime.query("SELECT membership_id FROM public.membership_roles WHERE role_key='owner'")).rows, [{ membership_id: memberA }]);
      });
      await withTenantFixtureMigrator((admin) => run(admin, async () => {
        await admin.query("GRANT UPDATE(status) ON public.memberships TO supplygrid_test_tenant_bootstrap");
        await admin.query("SET LOCAL ROLE supplygrid_test_tenant_bootstrap");
        await admin.query("UPDATE public.memberships SET status='inactive' WHERE id=$1", [memberA]);
        await expectCode(() => admin.query("SET CONSTRAINTS ALL IMMEDIATE"), "23503");
      }));
    });

    await context.test("transfer revalidates the owner after waiting for the recipient profile", async () => {
      const owner = await account(runtime);
      const recipient = await account(runtime);
      const workspaceToTransfer = await workspace(runtime, owner.session, `transfer-signout-${randomUUID()}`);
      const target = await linkTenantFixtureMember(workspaceToTransfer.id, recipient.user);
      const { rows: [backend] } = await concurrent.query<{ pid: number }>("SELECT pg_backend_pid() AS pid");
      await runtime.query("BEGIN");
      let transfer: Promise<unknown> | undefined;
      try {
        await runtime.query("UPDATE public.users SET updated_at=clock_timestamp() WHERE id=$1", [recipient.user]);
        transfer = concurrent.query("SELECT public.f03_transfer($1,$2,$3,'fixture','req_transfer_session')",
          [workspaceToTransfer.id, owner.session, target]).then(
          () => "accepted", (error: unknown) => error && typeof error === "object" && "code" in error ? error.code : "unknown",
        );
        await waitForBlockedFixture(runtime, backend!.pid);
        await runtime.query("DELETE FROM public.sessions WHERE id=$1", [owner.session]);
        await runtime.query("COMMIT");
      } catch (error) {
        await runtime.query("ROLLBACK");
        await transfer;
        throw error;
      }
      assert.equal(await transfer, "SG404");
      await withTenantFixtureMigrator((admin) => run(admin, async () => {
        await admin.query("SET LOCAL ROLE supplygrid_test_tenant_bootstrap");
        const ownership = await admin.query(`SELECT m.user_id FROM public.organizations o JOIN public.memberships m
          ON m.organization_id=o.id AND m.id=o.owner_membership_id WHERE o.id=$1`, [workspaceToTransfer.id]);
        assert.deepEqual(ownership.rows, [{ user_id: owner.user }]);
      }));
    });

    await context.test("archive racing a transfer leaves an active owner and no stale authorization", async () => {
      const race = await workspace(runtime, onlyA.session, `race-${randomUUID()}`);
      const candidate = await linkTenantFixtureMember(race.id, onlyB.user);
      const results = await Promise.allSettled([
        runtime.query("SELECT public.f03_transfer($1,$2,$3,'fixture','req_race')", [race.id, onlyA.session, candidate]),
        concurrent.query("SELECT public.f03_archive($1,$2,$3,'fixture','req_race')", [race.id, onlyA.session, "Tenant SQL fixture"]),
      ]);
      assert.equal(results.filter(({ status }) => status === "fulfilled").length, 1);
      await withTenantFixtureMigrator((admin) => run(admin, async () => {
        await admin.query("SET LOCAL ROLE supplygrid_test_tenant_bootstrap");
        const ownership = (await admin.query(`
          SELECT o.status, m.id AS owner, m.status AS membership FROM public.organizations o
          JOIN public.membership_roles r ON r.organization_id=o.id AND r.role_key='owner'
          JOIN public.memberships m ON m.organization_id=o.id AND m.id=r.membership_id
          WHERE o.id=$1 AND o.owner_membership_id=m.id`, [race.id])).rows;
        assert.equal(ownership.length, 1);
        assert.equal(ownership[0]?.membership, "active");
        if (results[0]?.status === "fulfilled") assert.equal(ownership[0]?.owner, candidate);
        else assert.equal(ownership[0]?.status, "archived");
      }));
    });
  } finally {
    await Promise.all([runtime.end(), concurrent.end()]);
  }
});
