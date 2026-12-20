import { test } from "node:test";
import assert from "node:assert/strict";
import type { Client } from "pg";
import { assertReviewedMigration, reviewState } from "../scripts/review-state.js";

test("only the independently reviewed initial migration is eligible", () => assertReviewedMigration());

for (const scenario of ["fresh", "unexpected-schema", "unexpected-relation", "runtime-ddl", "public-grant", "unsafe-defaults"]) {
  test(`fresh acceptance gate: ${scenario}`, async () => {
    const calls: string[] = [];
    const client = { query: async (sql: string) => {
      calls.push(sql);
      if (sql.includes(" AS database,")) return { rows: [{ database: "supplygrid_test", role: "supplygrid_test_migrator",
        session: "supplygrid_test_migrator", marker: "supplygrid:F01.08:local:test", database_owner: "supplygrid_test_migrator",
        schema_owner: "supplygrid_test_migrator", safe_role: true, memberships: false }] };
      if (sql.includes("pg_default_acl")) return { rows: [{ safe: scenario !== "unsafe-defaults" }] };
      if (sql.includes(" AS administration")) return { rows: [{ connect: true, administration: false, usage: true, ddl: scenario === "runtime-ddl" }] };
      if (sql.includes("a.privilege_type")) return { rows: scenario === "public-grant" ? [{ privilege_type: "CONNECT" }] : [] };
      if (sql.includes("SELECT nspname")) return { rows: [{ name: "public", owner: "supplygrid_test_migrator" },
        ...(scenario === "unexpected-schema" ? [{ name: "unexpected", owner: "supplygrid_test_migrator" }] : [])] };
      if (sql.includes("SELECT n.nspname")) return { rows: scenario === "unexpected-relation" ? [{ name: "public.unexpected", owner: "supplygrid_test_migrator" }] : [] };
      throw new Error("Unexpected query in acceptance gate");
    } } as unknown as Client;
    if (scenario === "fresh") await reviewState(client, "test", true);
    else await assert.rejects(reviewState(client, "test", true));
    assert.ok(calls.every((sql) => sql.startsWith("SELECT")), "Acceptance inspection must remain read-only");
  });
}
