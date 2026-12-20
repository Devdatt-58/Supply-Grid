// Read-only acceptance checks shared by the owner packet and integration suite.
import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import { readMigrationFiles } from "drizzle-orm/migrator";
import type { Client } from "pg";
import { migrationsFolder } from "./migrations.js";
import { assertIdentity, targets, type Target } from "./target-guard.js";
import { assertMigrationPrivileges } from "./migration-safety.js";
import { withLocalClient } from "./connection.js";

export const reviewedHash = "e977de678237f7d4b786300fff1f1f6214c26e9d6ac5b8621ba75652e946cb99";
export const reviewedTimestamp = 1797739329298;
export function assertReviewedMigration(): void {
  assert.deepEqual(readdirSync(migrationsFolder).filter((name) => name.endsWith(".sql")), ["0000_initial_foundation.sql"]);
  const files = readMigrationFiles({ migrationsFolder });
  assert.equal(files.length, 1);
  assert.equal(files[0]?.hash, reviewedHash);
  assert.equal(files[0]?.folderMillis, reviewedTimestamp);
}

export async function reviewState(client: Client, target: Target, fresh: boolean, stage: (name: string) => void = () => {}): Promise<void> {
  stage("reviewed migration files");
  assertReviewedMigration();
  stage("connected identity");
  await assertIdentity(client, target);
  stage("migration default privileges");
  await assertMigrationPrivileges(client, target);
  stage("runtime privileges");
  const runtime = targets[target].runtime;
  const rights = await client.query(`SELECT
    has_database_privilege($1,current_database(),'CONNECT') AS connect,
    has_database_privilege($1,current_database(),'CREATE,TEMP') AS administration,
    has_schema_privilege($1,'public','USAGE') AS usage,
    has_schema_privilege($1,'public','CREATE') AS ddl`, [runtime]);
  assert.deepEqual(rights.rows, [{ connect: true, administration: false, usage: true, ddl: false }]);
  stage("PUBLIC privileges");
  const publicGrants = await client.query(`SELECT a.privilege_type FROM pg_database d
    CROSS JOIN LATERAL aclexplode(COALESCE(d.datacl,acldefault('d',d.datdba))) a
    WHERE d.datname=current_database() AND a.grantee=0
    UNION ALL SELECT a.privilege_type FROM pg_namespace n
    CROSS JOIN LATERAL aclexplode(COALESCE(n.nspacl,acldefault('n',n.nspowner))) a
    WHERE n.nspname IN ('public','drizzle') AND a.grantee=0`);
  assert.equal(publicGrants.rows.length, 0);
  stage("schema inventory and ownership");
  const schemas = await client.query<{ name: string; owner: string }>(`SELECT nspname AS name,
    pg_get_userbyid(nspowner) AS owner FROM pg_namespace
    WHERE nspname !~ '^pg_' AND nspname <> 'information_schema' ORDER BY nspname`);
  assert.deepEqual(schemas.rows.map((row) => row.name), fresh ? ["public"] : ["drizzle", "public"]);
  assert.ok(schemas.rows.every((row) => row.owner === targets[target].migrator));
  stage("relation inventory and ownership");
  const relations = await client.query<{ name: string; owner: string }>(`SELECT n.nspname||'.'||c.relname AS name,
    pg_get_userbyid(c.relowner) AS owner FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname !~ '^pg_' AND n.nspname <> 'information_schema' ORDER BY name`);
  assert.deepEqual(relations.rows.map((row) => row.name), fresh ? [] : [
    "drizzle.__drizzle_migrations", "drizzle.__drizzle_migrations_id_seq", "drizzle.__drizzle_migrations_pkey",
    "public.foundation_metadata", "public.foundation_metadata_pkey",
  ]);
  assert.ok(relations.rows.every((row) => row.owner === targets[target].migrator));
  if (fresh) return; // No relation means no foundation table or migration history.
  stage("history hash and timestamp");
  const history = await client.query<{ hash: string; created_at: string }>("SELECT hash,created_at FROM drizzle.__drizzle_migrations ORDER BY id");
  assert.deepEqual(history.rows, [{ hash: reviewedHash, created_at: String(reviewedTimestamp) }]);
  stage("column definitions");
  const columns = await client.query(`SELECT column_name,data_type,is_nullable,column_default FROM information_schema.columns
    WHERE table_schema='public' AND table_name='foundation_metadata' ORDER BY ordinal_position`);
  assert.deepEqual(columns.rows, [
    { column_name: "key", data_type: "text", is_nullable: "NO", column_default: null },
    { column_name: "value", data_type: "text", is_nullable: "NO", column_default: null },
    { column_name: "created_at", data_type: "timestamp with time zone", is_nullable: "NO", column_default: "now()" },
  ]);
  stage("primary key and CHECK constraint");
  const constraints = await client.query<{ contype: string; definition: string }>(`SELECT contype,pg_get_constraintdef(oid) AS definition
    FROM pg_constraint WHERE conrelid='public.foundation_metadata'::regclass AND contype IN ('p','c') ORDER BY contype`);
  assert.deepEqual(constraints.rows, [
    { contype: "c", definition: 'CHECK ((length(key) > 0))' },
    { contype: "p", definition: 'PRIMARY KEY (key)' },
  ]);
  stage("runtime metadata and table restrictions");
  const metadata = await client.query(`SELECT has_schema_privilege($1,'drizzle','USAGE,CREATE') AS metadata,
    has_table_privilege($1,'public.foundation_metadata','SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') AS data`, [runtime]);
  assert.deepEqual(metadata.rows, [{ metadata: false, data: false }]);
}

if (require.main === module) {
  let stage = "configuration, protected loader and connection identity";
  void (async () => {
    const [target, state, ...extra] = process.argv.slice(2);
    if ((target !== "test" && target !== "development") || (state !== "fresh" && state !== "migrated") || extra.length) {
      throw new Error("Explicit target and expected state required");
    }
    await withLocalClient(target, process.env, async (client) => {
      stage = "read-only transaction and lifecycle lock";
      await client.query("BEGIN READ ONLY");
      try {
        assert.equal((await client.query("SELECT pg_try_advisory_xact_lock(71010808) AS locked")).rows[0]?.locked, true);
        await reviewState(client, target, state === "fresh", (name) => { stage = name; });
      } finally { await client.query("ROLLBACK"); }
    });
    console.log(`PASS: ${target} ${state} reviewed migration/catalog gate; no persistent changes.`);
  })().catch((error: unknown) => {
    const code = error instanceof Error && "code" in error &&
      ["ENOENT", "EACCES", "EPERM", "ECONNREFUSED", "42501", "ERR_ASSERTION"].includes(String(error.code)) ? String(error.code) : "withheld";
    console.error(`FAIL: reviewed migration/catalog gate at ${stage}; code=${code}. No repair attempted; sensitive diagnostics withheld.`);
    process.exitCode = 1;
  });
}
