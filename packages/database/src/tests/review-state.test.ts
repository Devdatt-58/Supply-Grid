import { test } from "node:test";
import assert from "node:assert/strict";
import type { Client } from "pg";
import { assertReviewedMigration, reviewState } from "../scripts/review-state.js";

test("the application plan preserves the independently reviewed foundation", () => {
  assert.deepEqual(assertReviewedMigration().slice(0, 1), assertReviewedMigration("foundation"));
  assert.deepEqual(assertReviewedMigration().slice(0, 2), assertReviewedMigration("auth"));
  assert.deepEqual(assertReviewedMigration().slice(0, 4), assertReviewedMigration("tenancy-audit"));
  assert.deepEqual(assertReviewedMigration().slice(0, 5), assertReviewedMigration("tenancy-session"));
  assert.deepEqual(assertReviewedMigration().slice(0, 6), assertReviewedMigration("tenancy"));
  assert.deepEqual(assertReviewedMigration().slice(0, 7), assertReviewedMigration("employees"));
  assert.deepEqual(assertReviewedMigration().slice(0, 8), assertReviewedMigration("masters"));
  assert.deepEqual(assertReviewedMigration().slice(0, 9), assertReviewedMigration("products"));
  assert.deepEqual(assertReviewedMigration().slice(0, 10), assertReviewedMigration("warehouses"));
  assert.deepEqual(assertReviewedMigration().slice(0, 11), assertReviewedMigration("inventory"));
  assert.deepEqual(assertReviewedMigration().slice(0, 12), assertReviewedMigration("suppliers"));
  assert.deepEqual(assertReviewedMigration().slice(0, 13), assertReviewedMigration("procurement"));
  assert.deepEqual(assertReviewedMigration().slice(0, 14), assertReviewedMigration("customers"));
  assert.deepEqual(assertReviewedMigration().slice(0, 15), assertReviewedMigration("sales"));
  assert.deepEqual(assertReviewedMigration().slice(0, 16), assertReviewedMigration("fulfillment"));
  assert.deepEqual(assertReviewedMigration().slice(0, 17), assertReviewedMigration("returns"));
  assert.deepEqual(assertReviewedMigration().slice(0, 18), assertReviewedMigration("transfers"));
  assert.deepEqual(assertReviewedMigration().slice(0, 24), assertReviewedMigration("async"));
  assert.deepEqual(assertReviewedMigration().slice(0, 25), assertReviewedMigration("notifications"));
  assert.deepEqual(assertReviewedMigration().slice(0, 26), assertReviewedMigration("f13"));
  assert.deepEqual(assertReviewedMigration().slice(0, 27), assertReviewedMigration("f14"));
  assert.deepEqual(assertReviewedMigration().slice(0, 28), assertReviewedMigration("f15"));
  assert.deepEqual(assertReviewedMigration().slice(0, 29), assertReviewedMigration("f16"));
  assert.deepEqual(assertReviewedMigration().slice(0, 30), assertReviewedMigration("f17-analytics"));
  assert.equal(assertReviewedMigration().length, 31);
});
test("the explicit F02.01 plan preserves F01 and pins the additive migration", () => {
  const foundation = assertReviewedMigration("foundation");
  const spike = assertReviewedMigration("spike");
  assert.deepEqual(spike.slice(0, 1), foundation);
  assert.equal(spike.length, 2);
});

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
