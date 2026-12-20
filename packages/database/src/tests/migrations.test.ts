import { test } from "node:test";
import assert from "node:assert/strict";
import type { Client } from "pg";
import { applyMigrations } from "../scripts/migrations.js";
import { marker } from "../scripts/target-guard.js";

for (const failure of ["concurrent", "owner", "history"]) {
  test(`migration ${failure} conflict prevents schema mutation`, async () => {
    const calls: string[] = [];
    const client = { query: async (sql: string) => {
      calls.push(sql);
      if (sql.includes("current_database")) return { rows: [{ database: "supplygrid_test",
        role: "supplygrid_test_migrator", session: "supplygrid_test_migrator", marker: marker("test"),
        database_owner: "supplygrid_test_migrator", schema_owner: "supplygrid_test_migrator", safe_role: true, memberships: false }] };
      if (sql.includes("pg_try_advisory_lock")) return { rows: [{ locked: failure !== "concurrent" }] };
      if (sql.includes("pg_default_acl")) return { rows: [{ safe: true }] };
      if (sql.includes("nspowner")) return { rows: failure === "owner" ? [{ owner: "unexpected" }] : [] };
      if (sql.includes("to_regclass")) return { rows: [{ relation: "drizzle.__drizzle_migrations" }] };
      if (sql.startsWith("SELECT hash")) return { rows: [{ hash: "modified-historical-sql", created_at: "0" }] };
      return { rows: [] };
    } } as unknown as Client;
    await assert.rejects(applyMigrations(client, "test"));
    assert.ok(!calls.some((sql) => /^(CREATE|ALTER|INSERT|REVOKE)/.test(sql)));
    assert.equal(calls.some((sql) => sql.includes("pg_advisory_unlock")), failure !== "concurrent");
  });
}
