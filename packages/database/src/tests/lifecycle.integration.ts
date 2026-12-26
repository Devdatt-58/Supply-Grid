import { test } from "node:test";
import assert from "node:assert/strict";
import { Client } from "pg";
import { readPasswordFile } from "../config.js";
import { withLocalClient } from "../scripts/connection.js";
import { applyMigrations } from "../scripts/migrations.js";
import { manageFixtures } from "../scripts/fixtures.js";
import { lifecycleConfig, parseOptions } from "../scripts/target-guard.js";
import { fixture } from "../seed/fixtures.js";
import { assertReviewedMigration, reviewState } from "../scripts/review-state.js";

// Deliberately separate from ordinary tests. Owner approval covers applying the
// reviewed migration and resetting ONLY the named test fixture/sentinel below.
function environment(runtime: boolean) {
  const prefix = runtime ? "TEST_DATABASE" : "TEST_MIGRATION_DB";
  const env: Record<string, string | undefined> = { NODE_ENV: "test" };
  for (const key of ["HOST", "PORT", "NAME", "USER", "PASSWORD_FILE"]) env[`${prefix}_${key}`] = process.env[`${prefix}_${key}`];
  return env;
}
async function expectCode(work: () => Promise<unknown>, code: string): Promise<void> {
  try { await work(); } catch (error: unknown) {
    // Never place a raw PostgreSQL error in assertion output.
    assert.equal(error instanceof Error && "code" in error ? error.code : "missing", code);
    return;
  }
  assert.fail("Expected PostgreSQL rejection did not occur.");
}

test("owner-approved isolated test database lifecycle", async (context) => {
  // node:test records a failed subtest without rejecting context.test(). Stop
  // subsequent persistent operations explicitly after any failed acceptance gate.
  const step = async (name: string, work: () => Promise<void>) => {
    let passed = false;
    await context.test(name, async () => {
      try { await work(); passed = true; }
      catch { assert.fail("Acceptance gate failed; sensitive diagnostics withheld."); }
    });
    assert.equal(passed, true, "Stopped after failed acceptance gate.");
  };
  assert.equal(process.env.SUPPLYGRID_TEST_LIFECYCLE_APPROVED, "yes", "Explicit owner approval flag is required.");
  const fresh = process.env.SUPPLYGRID_EXPECT_FRESH;
  assert.ok(fresh === "yes" || fresh === "no", "Declare whether a genuinely fresh test database is expected.");
  const spike = process.env.SUPPLYGRID_F02_SPIKE === "yes";
  if (spike) assert.equal(fresh, "yes", "F02.01 requires a fresh disposable test database.");
  const plan = spike ? "spike" : "application";
  assertReviewedMigration(plan);
  const env = environment(false);
  const runtimeEnv = environment(true);
  lifecycleConfig("test", env);
  lifecycleConfig("test", runtimeEnv, true);
  const developmentCredentials = [false, true].map((runtime) => {
    const prefix = runtime ? "DATABASE" : "MIGRATION_DB";
    return lifecycleConfig("development", {
      NODE_ENV: "development", [`${prefix}_HOST`]: "127.0.0.1", [`${prefix}_PORT`]: "5432",
      [`${prefix}_NAME`]: "supplygrid_dev", [`${prefix}_USER`]: runtime ? "supplygrid_app" : "supplygrid_migrator",
      [`${prefix}_PASSWORD_FILE`]: process.env[runtime ? "SUPPLYGRID_DEV_RUNTIME_PASSWORD_FILE" : "SUPPLYGRID_DEV_MIGRATOR_PASSWORD_FILE"],
    }, runtime);
  });
  // Any connection-string override is an error even though this suite constructs
  // dedicated credential environments for its positive and negative checks.
  for (const key of Object.keys(process.env)) {
    if (/^PG/i.test(key) || /(?:DATABASE_URL|MIGRATION_DB_URL)$/i.test(key)) assert.fail("Connection override refused.");
  }
  try {
    await withLocalClient("test", env, async (client) => {
      await step("migration application and rerun preserve the reviewed history", async () => {
        assert.equal((await client.query("SELECT pg_try_advisory_lock(71010808) AS locked")).rows[0]?.locked, true);
        try {
          if (fresh === "yes") await reviewState(client, "test", true);
          await applyMigrations(client, "test", spike);
          await reviewState(client, "test", false, undefined, plan);
        } finally { await client.query("SELECT pg_advisory_unlock(71010808)"); }
        const first = await client.query("SELECT hash, created_at FROM drizzle.__drizzle_migrations ORDER BY id");
        assert.equal(first.rows.length, assertReviewedMigration(plan).length);
        await applyMigrations(client, "test", spike);
        await reviewState(client, "test", false, undefined, plan);
        assert.deepEqual((await client.query("SELECT hash, created_at FROM drizzle.__drizzle_migrations ORDER BY id")).rows, first.rows);
      });
      await step("application and migration objects belong to the test migrator", async () => {
        const objects = await client.query<{ owner: string }>(`SELECT pg_get_userbyid(relowner) AS owner FROM pg_class
          WHERE oid IN ('public.foundation_metadata'::regclass, 'drizzle.__drizzle_migrations'::regclass)`);
        assert.equal(objects.rows.length, 2);
        assert.ok(objects.rows.every((row) => row.owner === "supplygrid_test_migrator"));
      });
      await step("all lifecycle operation pairs exclude each other and release after rollback/disconnect", async () => {
        const expectFixtureContention = async (operation: "seed" | "reset") => {
          const completed: string[] = [];
          let locked: unknown;
          const observed = { query: async (sql: string) => {
            const result = await client.query(sql);
            completed.push(sql);
            if (sql.includes("pg_try_advisory_xact_lock")) locked = result.rows[0]?.locked;
            return result;
          } } as Pick<Client, "query">;
          const args = operation === "seed" ? ["--target=test"] : ["--target=test", "--confirm=supplygrid_test"];
          // Fixture errors are intentionally redacted. Prove the exact failed
          // lock and successful rollback, so unrelated errors cannot pass.
          await assert.rejects(manageFixtures(observed, parseOptions(args, operation), operation),
            { message: "Fixture transaction failed." });
          assert.equal(locked, false);
          assert.deepEqual(completed, ["BEGIN", "SELECT pg_try_advisory_xact_lock(71010808) AS locked", "ROLLBACK"]);
        };
        for (const holder of ["migration", "seed", "reset"]) {
          await withLocalClient("test", env, async (other) => {
            if (holder !== "migration") await other.query("BEGIN");
            try {
              const held = await other.query<{ locked: boolean }>(holder === "migration"
                ? "SELECT pg_try_advisory_lock(71010808) AS locked" : "SELECT pg_try_advisory_xact_lock(71010808) AS locked");
              assert.equal(held.rows[0]?.locked, true);
              await assert.rejects(applyMigrations(client, "test", spike), { message: "Another database lifecycle operation is active." });
              await expectFixtureContention("seed");
              await expectFixtureContention("reset");
            } finally {
              if (holder !== "migration") await other.query("ROLLBACK");
              // Session lock intentionally released by withLocalClient's close.
            }
          });
          const free = await client.query<{ locked: boolean }>("SELECT pg_try_advisory_lock(71010808) AS locked");
          assert.equal(free.rows[0]?.locked, true);
          await client.query("SELECT pg_advisory_unlock(71010808)");
        }
      });
      await step("constraints, database timestamp default and rollback", async () => {
        await client.query("BEGIN");
        try {
          const inserted = await client.query<{ created_at: Date }>("INSERT INTO public.foundation_metadata(key,value) VALUES ($1,$2) RETURNING created_at", ["supplygrid.foundation.integration.constraint", "test"]);
          assert.ok(inserted.rows[0]?.created_at instanceof Date);
          for (const [key, value, code] of [["supplygrid.foundation.integration.constraint", "test", "23505"], ["", "test", "23514"], ["supplygrid.foundation.integration.null", null, "23502"]]) {
            await client.query("SAVEPOINT constraint_probe");
            await expectCode(() => client.query("INSERT INTO public.foundation_metadata(key,value) VALUES ($1,$2)", [key, value]), code!);
            await client.query("ROLLBACK TO SAVEPOINT constraint_probe");
          }
        } finally { await client.query("ROLLBACK"); }
        assert.equal((await client.query("SELECT key FROM public.foundation_metadata WHERE key = $1", ["supplygrid.foundation.integration.constraint"])).rows.length, 0);
      });
      await step("seed/reset preserves sentinel, history and unrelated environment fixtures", async () => {
        const sentinel = "supplygrid.foundation.integration.sentinel";
        let inserted = false;
        try {
          await client.query("INSERT INTO public.foundation_metadata(key,value) VALUES ($1,$2)", [sentinel, "preserve"]);
          inserted = true;
          const history = (await client.query("SELECT * FROM drizzle.__drizzle_migrations ORDER BY id")).rows;
          const otherBefore = (await client.query("SELECT * FROM public.foundation_metadata WHERE key <> $1 ORDER BY key", [fixture("test").key])).rows;
          const seed = parseOptions(["--target=test"], "seed");
          await manageFixtures(client, seed, "seed");
          const first = (await client.query("SELECT * FROM public.foundation_metadata ORDER BY key")).rows;
          assert.equal((await manageFixtures(client, seed, "seed")).changed, 0);
          assert.deepEqual((await client.query("SELECT * FROM public.foundation_metadata ORDER BY key")).rows, first);
          await manageFixtures(client, parseOptions(["--target=test", "--dry-run"], "reset"), "reset");
          await assert.rejects(manageFixtures(client, { target: "test", dryRun: false, allowDevelopmentReset: false }, "reset"));
          assert.deepEqual((await client.query("SELECT * FROM public.foundation_metadata ORDER BY key")).rows, first);
          assert.equal((await manageFixtures(client, parseOptions(["--target=test", "--confirm=supplygrid_test"], "reset"), "reset")).changed, 1);
          assert.deepEqual((await client.query("SELECT * FROM public.foundation_metadata WHERE key <> $1 ORDER BY key", [fixture("test").key])).rows, otherBefore);
          assert.deepEqual((await client.query("SELECT * FROM drizzle.__drizzle_migrations ORDER BY id")).rows, history);
          await manageFixtures(client, seed, "seed");
          assert.equal((await client.query<{ value: string }>("SELECT value FROM public.foundation_metadata WHERE key=$1", [fixture("test").key])).rows[0]?.value, fixture("test").value);
        } finally {
          if (inserted) await client.query("DELETE FROM public.foundation_metadata WHERE key=$1 AND value=$2", [sentinel, "preserve"]);
        }
      });
    });
    await step("runtime least privilege, DDL rejection and history rejection", async () => {
      await withLocalClient("test", runtimeEnv, async (runtime) => {
        const rights = await runtime.query<{ connect: boolean; usage: boolean; create: boolean; temp: boolean; ddl: boolean; metadata: boolean; table_write: boolean }>(`SELECT
          has_database_privilege(current_user,current_database(),'CONNECT') AS connect,
          has_schema_privilege(current_user,'public','USAGE') AS usage,
          has_database_privilege(current_user,current_database(),'CREATE') AS create,
          has_database_privilege(current_user,current_database(),'TEMP') AS temp,
          has_schema_privilege(current_user,'public','CREATE') AS ddl,
          has_schema_privilege(current_user,'drizzle','USAGE') AS metadata,
          has_table_privilege(current_user,'public.foundation_metadata','INSERT,UPDATE,DELETE,TRUNCATE') AS table_write`);
        assert.deepEqual(rights.rows[0], { connect: true, usage: true, create: false, temp: false, ddl: false, metadata: false, table_write: false });
        await runtime.query("BEGIN");
        try { await expectCode(() => runtime.query("CREATE TABLE public.foundation_forbidden_probe (id integer)"), "42501"); }
        finally { await runtime.query("ROLLBACK"); }
        await runtime.query("BEGIN");
        try { await expectCode(() => runtime.query("DELETE FROM drizzle.__drizzle_migrations WHERE false"), "42501"); }
        finally { await runtime.query("ROLLBACK"); }
        assert.equal((await runtime.query<{ ready: number }>("SELECT 1 AS ready")).rows[0]?.ready, 1);
      }, true);
    });
    await step("cross-database CONNECT privileges denied to all four application roles", async () => {
      await withLocalClient("test", env, async (client) => {
        for (const [role, database] of [["supplygrid_test_runtime", "supplygrid_dev"], ["supplygrid_test_migrator", "supplygrid_dev"],
          ["supplygrid_app", "supplygrid_test"], ["supplygrid_migrator", "supplygrid_test"]]) {
          assert.equal((await client.query<{ allowed: boolean }>("SELECT has_database_privilege($1,$2,'CONNECT') AS allowed", [role, database])).rows[0]?.allowed, false);
        }
      });
      // Actual TCP denial using the test runtime credentials; no fallback query.
      const config = lifecycleConfig("test", runtimeEnv, true);
      const denied = new Client({ host: config.host, port: config.port, database: "supplygrid_dev", user: config.user,
        password: readPasswordFile(config.passwordFile), ssl: false, connectionTimeoutMillis: 5000 });
      denied.on("error", () => {});
      try { await expectCode(() => denied.connect(), "42501"); } finally { await denied.end(); }
      for (const development of developmentCredentials) {
        const deniedDevelopment = new Client({ host: development.host, port: development.port,
          database: "supplygrid_test", user: development.user,
          password: readPasswordFile(development.passwordFile), ssl: false, connectionTimeoutMillis: 5000 });
        deniedDevelopment.on("error", () => {});
        try { await expectCode(() => deniedDevelopment.connect(), "42501"); }
        finally { await deniedDevelopment.end(); }
      }
    });
  } catch {
    assert.fail("Isolated database lifecycle failed; sensitive database diagnostics withheld. Review named assertion results and target configuration.");
  }
});
