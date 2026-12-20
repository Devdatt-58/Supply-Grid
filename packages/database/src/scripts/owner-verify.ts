// Prepared owner operation. Catalog mode is read-only; fixture mode mutates
// only the approved development fixture and uniquely identified sentinels.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Client } from "pg";
import { withLocalClient } from "./connection.js";
import { assertIdentity, parseOptions } from "./target-guard.js";
import { applyMigrations } from "./migrations.js";
import { assertMigrationPrivileges } from "./migration-safety.js";
import { manageFixtures } from "./fixtures.js";
import { fixture } from "../seed/fixtures.js";
import { reviewState } from "./review-state.js";

export async function catalog(client: Client) {
  await reviewState(client, "development", false);
  await assertIdentity(client, "development");
  await assertMigrationPrivileges(client, "development");
  const identity = (await client.query(`SELECT current_database() AS database, current_user AS role,
    session_user AS session, pg_get_userbyid(datdba) AS owner, shobj_description(oid,'pg_database') AS marker
    FROM pg_database WHERE datname=current_database()`)).rows;
  const roles = (await client.query(`SELECT rolname,rolcanlogin,rolsuper,rolcreatedb,rolcreaterole,rolreplication,rolbypassrls
    FROM pg_roles WHERE rolname IN ('supplygrid_migrator','supplygrid_app','supplygrid_test_migrator','supplygrid_test_runtime') ORDER BY rolname`)).rows;
  assert.equal(roles.length, 4, "All four approved roles must exist");
  assert.ok(roles.every((row) => row.rolcanlogin === true && row.rolsuper === false && row.rolcreatedb === false &&
    row.rolcreaterole === false && row.rolreplication === false && row.rolbypassrls === false));
  const memberships = (await client.query(`SELECT r.rolname AS role, u.rolname AS member FROM pg_auth_members m
    JOIN pg_roles r ON r.oid=m.roleid JOIN pg_roles u ON u.oid=m.member
    WHERE r.rolname IN ('supplygrid_migrator','supplygrid_app','supplygrid_test_migrator','supplygrid_test_runtime')
       OR u.rolname IN ('supplygrid_migrator','supplygrid_app','supplygrid_test_migrator','supplygrid_test_runtime')`)).rows;
  assert.equal(memberships.length, 0);
  const owners = (await client.query<{ name: string; owner: string }>(`SELECT nspname AS name,pg_get_userbyid(nspowner) AS owner FROM pg_namespace
    WHERE nspname IN ('public','drizzle') UNION ALL SELECT c.relname,pg_get_userbyid(c.relowner) FROM pg_class c
    WHERE c.oid IN ('public.foundation_metadata'::regclass,'drizzle.__drizzle_migrations'::regclass) ORDER BY name`)).rows;
  assert.equal(owners.length, 4);
  assert.ok(owners.every((row) => row.owner === "supplygrid_migrator"));
  const publicGrants = (await client.query(`SELECT 'database' AS kind,d.datname AS name,a.privilege_type
    FROM pg_database d CROSS JOIN LATERAL aclexplode(COALESCE(d.datacl,acldefault('d',d.datdba))) a
    WHERE d.datname IN ('supplygrid_dev','supplygrid_test') AND a.grantee=0
    UNION ALL SELECT 'schema',n.nspname,a.privilege_type FROM pg_namespace n
    CROSS JOIN LATERAL aclexplode(COALESCE(n.nspacl,acldefault('n',n.nspowner))) a
    WHERE n.nspname IN ('public','drizzle') AND a.grantee=0`)).rows;
  assert.equal(publicGrants.length, 0);
  const runtime = (await client.query(`SELECT
    has_database_privilege('supplygrid_app',current_database(),'CONNECT') AS connect,
    has_database_privilege('supplygrid_app',current_database(),'CREATE,TEMP') AS administration,
    has_schema_privilege('supplygrid_app','public','USAGE') AS usage,
    has_schema_privilege('supplygrid_app','public','CREATE') AS ddl,
    has_schema_privilege('supplygrid_app','drizzle','USAGE,CREATE') AS metadata,
    has_table_privilege('supplygrid_app','public.foundation_metadata','SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') AS table_access`)).rows;
  assert.deepEqual(runtime, [{ connect: true, administration: false, usage: true, ddl: false, metadata: false, table_access: false }]);
  const isolation = (await client.query<{ role: string; database: string; allowed: boolean }>(`SELECT r AS role,d AS database,has_database_privilege(r,d,'CONNECT') AS allowed
    FROM (VALUES ('supplygrid_app','supplygrid_test'),('supplygrid_migrator','supplygrid_test'),
      ('supplygrid_test_runtime','supplygrid_dev'),('supplygrid_test_migrator','supplygrid_dev')) pairs(r,d) ORDER BY r,d`)).rows;
  assert.ok(isolation.every((row) => row.allowed === false));
  const columns = (await client.query(`SELECT column_name,data_type,is_nullable,column_default FROM information_schema.columns
    WHERE table_schema='public' AND table_name='foundation_metadata' ORDER BY ordinal_position`)).rows;
  assert.equal(columns.length, 3);
  const constraints = (await client.query(`SELECT conname,contype,pg_get_constraintdef(oid) AS definition FROM pg_constraint
    WHERE conrelid='public.foundation_metadata'::regclass ORDER BY conname`)).rows;
  const history = (await client.query("SELECT id,hash,created_at FROM drizzle.__drizzle_migrations ORDER BY id")).rows;
  assert.equal(history.length, 1);
  return { identity, roles, memberships, owners, publicGrants, runtime, isolation, columns, constraints, history };
}

async function verify(client: Client): Promise<void> {
  const expected = fixture("development");
  const sentinel = `supplygrid.foundation.owner-verification.${randomUUID()}`;
  const rollbackKey = `${sentinel}.rollback`;
  let inserted = false;
  const lock = await client.query<{ locked: boolean }>("SELECT pg_try_advisory_lock(71010808) AS locked");
  assert.equal(lock.rows[0]?.locked, true);
  try {
    const before = await catalog(client);
    await applyMigrations(client, "development");
    await applyMigrations(client, "development");
    assert.deepEqual(await catalog(client), before);
    await client.query("INSERT INTO public.foundation_metadata(key,value) VALUES($1,$2)", [sentinel, sentinel]);
    inserted = true; // Never clean a colliding pre-existing row.
    console.log(JSON.stringify({ createdVerificationSentinel: sentinel }));
    const unrelated = async () => (await client.query("SELECT * FROM public.foundation_metadata WHERE key<>$1 ORDER BY key", [expected.key])).rows;
    const preserved = await unrelated();
    const seed = parseOptions(["--target=development"], "seed");
    await manageFixtures(client, seed, "seed");
    const fixtureBefore = (await client.query("SELECT * FROM public.foundation_metadata WHERE key=$1", [expected.key])).rows;
    assert.equal((await manageFixtures(client, seed, "seed")).changed, 0);
    assert.deepEqual((await client.query("SELECT * FROM public.foundation_metadata WHERE key=$1", [expected.key])).rows, fixtureBefore);
    await manageFixtures(client, parseOptions(["--target=development", "--dry-run"], "reset"), "reset");
    assert.deepEqual((await client.query("SELECT * FROM public.foundation_metadata WHERE key=$1", [expected.key])).rows, fixtureBefore);
    await assert.rejects(manageFixtures(client, { target: "development", dryRun: false, allowDevelopmentReset: false }, "reset"));
    assert.equal((await manageFixtures(client, parseOptions(["--target=development", "--confirm=supplygrid_dev", "--allow-development-reset"], "reset"), "reset")).changed, 1);
    assert.deepEqual(await unrelated(), preserved);
    await manageFixtures(client, seed, "seed");
    await client.query("BEGIN");
    try { await client.query("INSERT INTO public.foundation_metadata(key,value) VALUES($1,$2)", [rollbackKey, sentinel]); }
    finally { await client.query("ROLLBACK"); }
    assert.equal((await client.query("SELECT key FROM public.foundation_metadata WHERE key=$1", [rollbackKey])).rows.length, 0);
    assert.deepEqual(await unrelated(), preserved);
    assert.deepEqual(await catalog(client), before);
  } finally {
    try {
      if (inserted) {
        const cleanup = await client.query("DELETE FROM public.foundation_metadata WHERE key=$1 AND value=$2", [sentinel, sentinel]);
        assert.equal(cleanup.rowCount, 1, "Sentinel changed; manual review required");
      }
    } finally { await client.query("SELECT pg_advisory_unlock(71010808)"); }
  }
}

if (require.main === module) {
  void (async () => {
    const args = process.argv.slice(2);
    const readOnly = args.length === 1 && args[0] === "--catalog-only";
    if (!readOnly && !(args.length === 1 && args[0] === "--verify-fixtures" &&
      process.env.SUPPLYGRID_OWNER_VERIFY_APPROVED === "supplygrid_dev")) throw new Error("Explicit owner verification approval required");
    await withLocalClient("development", process.env, async (client) => {
      if (readOnly) {
        await client.query("BEGIN READ ONLY");
        try {
          const lock = await client.query<{ locked: boolean }>("SELECT pg_try_advisory_xact_lock(71010808) AS locked");
          assert.equal(lock.rows[0]?.locked, true);
          console.log(JSON.stringify(await catalog(client), null, 2));
        }
        finally { await client.query("ROLLBACK"); }
      } else { await verify(client); console.log("PASS: development catalog, migration rerun, fixture and sentinel verification; deterministic fixture retained."); }
    });
  })().catch(() => {
    console.error("Owner verification failed; inspect database state before retry. Sensitive details withheld; any interrupted sentinel is identifiable by supplygrid.foundation.owner-verification. prefix.");
    process.exitCode = 1;
  });
}
