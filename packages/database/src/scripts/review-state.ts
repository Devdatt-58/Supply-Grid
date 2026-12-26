// Read-only acceptance checks shared by the owner packet and integration suite.
import assert from "node:assert/strict";
import type { Client } from "pg";
import { assertIdentity, targets, type Target } from "./target-guard.js";
import { assertMigrationPrivileges } from "./migration-safety.js";
import { withLocalClient } from "./connection.js";
import { assertReviewedMigration, type MigrationPlan } from "./reviewed-files.js";

export { assertReviewedMigration, reviewedHash, reviewedTimestamp } from "./reviewed-files.js";

const authRelations = [
  "accounts", "accounts_pkey", "accounts_userId_idx",
  "sessions", "sessions_pkey", "sessions_token_unique", "sessions_userId_idx",
  "users", "users_email_unique", "users_pkey",
  "verifications", "verifications_identifier_idx", "verifications_pkey",
];

export async function reviewState(client: Client, target: Target, fresh: boolean, stage: (name: string) => void = () => {},
  plan: MigrationPlan = "foundation"): Promise<void> {
  stage("reviewed migration files");
  if (plan === "spike" && target !== "test") throw new Error("F02.01 requires the test target.");
  const application = plan === "application";
  const hasAuth = plan !== "foundation";
  const expectedHistory = assertReviewedMigration(plan);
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
    ...(hasAuth ? authRelations.map((name) => `public.${name}`) : []),
    ...(application ? ["public.auth_rate_limits", "public.auth_rate_limits_key_unique", "public.auth_rate_limits_pkey"] : []),
  ].sort());
  assert.ok(relations.rows.every((row) => row.owner === targets[target].migrator));
  if (fresh) return; // No relation means no foundation table or migration history.
  stage("history hash and timestamp");
  const history = await client.query<{ hash: string; created_at: string }>("SELECT hash,created_at FROM drizzle.__drizzle_migrations ORDER BY id");
  assert.deepEqual(history.rows, expectedHistory);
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
  if (hasAuth) {
    stage("auth constraints and indexes");
    const authTables = ["accounts", "sessions", "users", "verifications", ...(application ? ["auth_rate_limits"] : [])];
    const authConstraints = await client.query<{ definition: string }>(`SELECT relname||':'||pg_get_constraintdef(p.oid) AS definition
      FROM pg_constraint p JOIN pg_class c ON c.oid=p.conrelid JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname='public' AND relname = ANY($1::text[])`, [authTables]);
    const notNull = {
      accounts: ["account_id", "created_at", "id", "provider_id", "updated_at", "user_id"],
      sessions: ["created_at", "expires_at", "id", "token", "updated_at", "user_id"],
      users: ["created_at", "email", "email_verified", "id", "name", "updated_at"],
      verifications: ["created_at", "expires_at", "id", "identifier", "updated_at", "value"],
    };
    assert.deepEqual(authConstraints.rows.map(({ definition }) => definition).sort(), [
      "accounts:FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE",
      "accounts:PRIMARY KEY (id)",
      "sessions:FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE",
      "sessions:PRIMARY KEY (id)", "sessions:UNIQUE (token)",
      "users:PRIMARY KEY (id)", "users:UNIQUE (email)", "verifications:PRIMARY KEY (id)",
      ...Object.entries(notNull).flatMap(([table, columns]) => columns.map((name) => `${table}:NOT NULL ${name}`)),
      ...(application ? ["auth_rate_limits:PRIMARY KEY (id)", "auth_rate_limits:UNIQUE (key)",
        ...["id", "key", "count", "last_request"].map((column) => `auth_rate_limits:NOT NULL ${column}`)] : []),
    ].sort());
    const indexes = await client.query<{ name: string; column_name: string }>(`SELECT ci.relname AS name, a.attname AS column_name
      FROM pg_index i JOIN pg_class ci ON ci.oid=i.indexrelid JOIN pg_class ct ON ct.oid=i.indrelid
      JOIN pg_namespace n ON n.oid=ct.relnamespace JOIN pg_attribute a ON a.attrelid=ct.oid AND a.attnum=i.indkey[0]
      JOIN pg_am am ON am.oid=ci.relam
      WHERE n.nspname='public' AND ct.relname IN ('accounts','sessions','users','verifications')
        AND NOT i.indisunique AND i.indisvalid AND i.indnatts=1 AND i.indpred IS NULL AND am.amname='btree'`);
    assert.deepEqual(indexes.rows.sort((a, b) => a.name.localeCompare(b.name)), [
      { name: "accounts_userId_idx", column_name: "user_id" },
      { name: "sessions_userId_idx", column_name: "user_id" },
      { name: "verifications_identifier_idx", column_name: "identifier" },
    ]);
    stage("auth table privileges");
    const grants = await client.query<{ name: string; privilege: string }>(`SELECT c.relname AS name, a.privilege_type AS privilege
      FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
      CROSS JOIN LATERAL aclexplode(c.relacl) a
      WHERE n.nspname='public' AND c.relname = ANY($2::text[])
        AND a.grantee <> c.relowner AND a.grantee = $1::regrole AND NOT a.is_grantable
      ORDER BY name, privilege`, [runtime, authTables]);
    const readsAndInserts = ["INSERT", "SELECT"];
    const mutable = [...readsAndInserts, "UPDATE"];
    const fullDml = ["DELETE", ...mutable];
    const expectedGrants = application
      ? { accounts: mutable, auth_rate_limits: mutable, sessions: fullDml, users: mutable, verifications: fullDml }
      : { accounts: readsAndInserts, sessions: fullDml, users: readsAndInserts };
    assert.deepEqual(grants.rows, Object.entries(expectedGrants)
      .flatMap(([name, privileges]) => privileges.map((privilege) => ({ name, privilege }))));
    const unexpected = await client.query(`SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
      CROSS JOIN LATERAL aclexplode(c.relacl) a
      WHERE n.nspname='public' AND c.relname = ANY($2::text[])
        AND a.grantee <> c.relowner AND (a.grantee <> $1::regrole OR a.is_grantable)`, [runtime, authTables]);
    assert.equal(unexpected.rows.length, 0);
  }
}

if (require.main === module) {
  let stage = "configuration, protected loader and connection identity";
  void (async () => {
    const [target, state, ...extra] = process.argv.slice(2);
    if ((target !== "test" && target !== "development") || !["fresh", "foundation", "migrated"].includes(state ?? "") || extra.length) {
      throw new Error("Explicit target and expected state required");
    }
    await withLocalClient(target, process.env, async (client) => {
      stage = "read-only transaction and lifecycle lock";
      await client.query("BEGIN READ ONLY");
      try {
        assert.equal((await client.query("SELECT pg_try_advisory_xact_lock(71010808) AS locked")).rows[0]?.locked, true);
        await reviewState(client, target, state === "fresh", (name) => { stage = name; },
          state === "migrated" ? "application" : "foundation");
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
