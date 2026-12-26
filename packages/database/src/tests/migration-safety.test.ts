import { test } from "node:test";
import assert from "node:assert/strict";
import type { Client } from "pg";
import { readMigrationFiles } from "drizzle-orm/migrator";
import { applyMigrations, migrationsFolder } from "../scripts/migrations.js";
import { marker } from "../scripts/target-guard.js";
import * as review from "../scripts/review-state.js";

function fake(initial: { safe?: boolean | null; applied?: boolean; present?: boolean; corrupt?: boolean; hardeningFailure?: boolean } = {}) {
  const calls: string[] = [];
  const state = { safe: true as boolean | null, applied: false, present: false, corrupt: false, hardeningFailure: false, ...initial };
  const migrations = readMigrationFiles({ migrationsFolder });
  const migration = migrations.at(-1)!;
  const client = { query: async (query: string | { text: string }) => {
    const sql = typeof query === "string" ? query : query.text;
    calls.push(sql);
    if (sql.includes("current_database")) return { rows: [{ database: "supplygrid_test", role: "supplygrid_test_migrator",
      session: "supplygrid_test_migrator", marker: marker("test"), database_owner: "supplygrid_test_migrator",
      schema_owner: "supplygrid_test_migrator", safe_role: true, memberships: false }] };
    if (sql.includes("pg_try_advisory_lock")) return { rows: [{ locked: true }] };
    if (sql.includes("pg_default_acl")) return { rows: [{ safe: state.safe }] };
    if (sql.includes("nspowner")) return { rows: [] };
    if (sql.includes(" AS relation")) return { rows: [{ relation: "drizzle.__drizzle_migrations" }] };
    if (sql.includes(" AS present")) return { rows: [{ present: state.present }] };
    if (sql.startsWith("SELECT hash")) return { rows: state.applied ? migrations.map((item) =>
      ({ hash: state.corrupt ? "changed" : item.hash, created_at: String(item.folderMillis) })) : [] };
    if (sql.includes("order by created_at desc")) return { rows: state.applied ? [[1, migration.hash, String(migration.folderMillis)]] : [] };
    if (sql.includes('CREATE TABLE "foundation_metadata"')) state.present = true;
    if (sql.includes('insert into "drizzle"')) state.applied = true;
    if (sql.startsWith("REVOKE") && state.hardeningFailure) throw new Error("synthetic hardening failure");
    return { rows: [] };
  } } as unknown as Client;
  return { client, calls, state };
}
for (const config of [{ safe: false }, { safe: null }, { applied: true, present: false },
  { applied: false, present: true }, { applied: true, present: true, corrupt: true }]) {
  test(`refuses unsafe migration state ${JSON.stringify(config)} before DDL`, async () => {
    const scenario = fake(config);
    await assert.rejects(applyMigrations(scenario.client, "test"));
    assert.ok(!scenario.calls.some((sql) => /CREATE\s+(?:SCHEMA|TABLE)/i.test(sql)));
    assert.equal(scenario.calls.at(-1), "SELECT pg_advisory_unlock(71010808)");
  });
}
test("interrupted metadata-only state can finish without deleting metadata", async (context) => {
  const catalog = context.mock.method(review, "reviewState", async () => {});
  const scenario = fake();
  await applyMigrations(scenario.client, "test");
  assert.equal(scenario.state.present, true);
  assert.equal(scenario.state.applied, true);
  const replacedPolicies = new Set([
    "DROP POLICY f03_owner_settings ON public.organizations;",
    "DROP POLICY f03_audit_insert ON public.audit_logs;",
  ]);
  assert.ok(!scenario.calls.some((sql) => /^\s*(DROP|DELETE)\b/.test(sql) && !replacedPolicies.has(sql.trim())));
  assert.equal(catalog.mock.callCount(), 1);
});
test("hardening failure releases lock; safe rerun does not recreate application table", async (context) => {
  const catalog = context.mock.method(review, "reviewState", async () => {});
  const scenario = fake({ hardeningFailure: true });
  await assert.rejects(applyMigrations(scenario.client, "test"));
  assert.equal(scenario.state.applied, true);
  assert.equal(scenario.calls.at(-1), "SELECT pg_advisory_unlock(71010808)");
  scenario.state.hardeningFailure = false;
  scenario.calls.length = 0;
  await applyMigrations(scenario.client, "test");
  assert.ok(!scenario.calls.some((sql) => sql.includes('CREATE TABLE "foundation_metadata"')));
  assert.equal(catalog.mock.callCount(), 2);
});
