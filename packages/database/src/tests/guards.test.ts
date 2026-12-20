import { test } from "node:test";
import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Client } from "pg";
import { assertIdentity, lifecycleConfig, marker, parseOptions, targets, type Target } from "../scripts/target-guard.js";
import { manageFixtures } from "../scripts/fixtures.js";

const environment = (target: Target = "test") => {
  const expected = targets[target];
  return {
    NODE_ENV: target,
    [`${expected.prefix}_HOST`]: "127.0.0.1", [`${expected.prefix}_PORT`]: "5432",
    [`${expected.prefix}_NAME`]: expected.database, [`${expected.prefix}_USER`]: expected.migrator,
    [`${expected.prefix}_PASSWORD_FILE`]: join(tmpdir(), "synthetic-credential-not-read"),
  };
};
for (const args of [[], ["--target=production"], ["--target=staging"], ["--target=unknown"],
  ["--target=test", "--target=development"], ["--target=test", "--url=secret"], ["--target="], ["--target=test", "--confirm="]]) {
  test(`rejects invalid arguments ${JSON.stringify(args)}`, () => assert.throws(() => parseOptions(args, "reset")));
}
for (const args of [["--target=test"], ["--target=test", "--confirm=supplygrid_dev"],
  ["--target=development", "--confirm=supplygrid_dev"]]) {
  test(`rejects missing reset authorization ${args.join(" ")}`, () => assert.throws(() => parseOptions(args, "reset")));
}
test("dry-run requires target but no destructive confirmation", () => {
  assert.equal(parseOptions(["--target=test", "--dry-run"], "reset").dryRun, true);
  assert.equal(parseOptions(["--target=development", "--confirm=supplygrid_dev", "--allow-development-reset"], "reset").target, "development");
});
for (const [key, value] of [
  ["NODE_ENV", "production"], ["NODE_ENV", "development"], ["NODE_ENV", ""],
  ["TEST_MIGRATION_DB_HOST", "localhost"], ["TEST_MIGRATION_DB_HOST", "192.0.2.1"],
  ["TEST_MIGRATION_DB_PORT", "5433"], ["TEST_MIGRATION_DB_PORT", "05432"],
  ["TEST_MIGRATION_DB_NAME", "supplygrid_dev"], ["TEST_MIGRATION_DB_USER", "supplygrid_app"],
  ["TEST_MIGRATION_DB_USER", "supplygrid_migrator"], ["TEST_MIGRATION_DB_PASSWORD_FILE", "relative"],
  ["DATABASE_URL", "synthetic"], ["PGHOST", "127.0.0.1"], ["PGOPTIONS", "-c role=other"],
  ["MIGRATION_DB_NAME", "supplygrid_dev"], ["TEST_MIGRATION_DB_URL", "synthetic"],
  ["pgoptions", "-c role=other"], ["database_url", "synthetic"],
] as const) {
  test(`rejects conflicting or malformed ${key}: ${value}`, () => {
    assert.throws(() => lifecycleConfig("test", { ...environment(), [key]: value }));
  });
}
test("accepts only distinct explicit local target configuration", () => {
  assert.equal(lifecycleConfig("test", environment()).user, "supplygrid_test_migrator");
  assert.equal(lifecycleConfig("development", environment("development")).database, "supplygrid_dev");
  assert.throws(() => lifecycleConfig("development", environment()));
});
const identity = { database: "supplygrid_test", role: "supplygrid_test_migrator", session: "supplygrid_test_migrator",
  marker: marker("test"), database_owner: "supplygrid_test_migrator", schema_owner: "supplygrid_test_migrator",
  safe_role: true, memberships: false };
for (const override of [{ database: "supplygrid_dev" }, { role: "supplygrid_test_runtime" },
  { session: "supplygrid_bootstrap" }, { marker: null }, { marker: "wrong" }, { database_owner: "other" },
  { schema_owner: "other" }, { safe_role: false }, { memberships: true },
  { database: null }, { role: null }, { session: null }, { database_owner: null },
  { schema_owner: null }, { safe_role: null }, { memberships: null }]) {
  test(`rejects connected identity mismatch ${JSON.stringify(override)}`, async () => {
    const client = { query: async () => ({ rows: [{ ...identity, ...override }] }) } as unknown as Client;
    await assert.rejects(assertIdentity(client, "test"), /identity/);
  });
}
test("fixture failure rolls back and never commits or leaks raw errors", async () => {
  const calls: string[] = [];
  const client = { query: async (sql: string) => {
    calls.push(sql);
    if (sql.includes("current_database")) return { rows: [identity] };
    if (sql.includes("advisory")) return { rows: [{ locked: true }] };
    if (sql.startsWith("SELECT value")) return { rows: [] };
    if (sql.startsWith("INSERT")) throw new Error("synthetic password details");
    return { rows: [] };
  } } as unknown as Client;
  await assert.rejects(manageFixtures(client, parseOptions(["--target=test"], "seed"), "seed"), /^Error: Fixture transaction failed\.$/);
  assert.equal(calls.at(-1), "ROLLBACK");
  assert.ok(!calls.includes("COMMIT"));
});
test("dry-run never issues mutation SQL and unauthorized reset never opens a transaction", async () => {
  const calls: string[] = [];
  const client = { query: async (sql: string) => {
    calls.push(sql); return { rows: sql.includes("current_database") ? [identity] : sql.includes("advisory") ? [{ locked: true }] : [] };
  } } as unknown as Client;
  await assert.rejects(manageFixtures(client, { target: "test", dryRun: false, allowDevelopmentReset: false }, "reset"));
  assert.equal(calls.length, 0);
  const result = await manageFixtures(client, parseOptions(["--target=test", "--dry-run"], "reset"), "reset");
  assert.equal(result.changed, 0);
  assert.ok(calls.every((sql) => sql === "BEGIN READ ONLY" || sql === "ROLLBACK" || sql.startsWith("SELECT")));
});
test("reserved fixture collisions fail closed", async () => {
  const calls: string[] = [];
  const client = { query: async (sql: string) => {
    calls.push(sql);
    if (sql.includes("current_database")) return { rows: [identity] };
    if (sql.includes("advisory")) return { rows: [{ locked: true }] };
    return { rows: [{ value: "unrelated" }] };
  } } as unknown as Client;
  await assert.rejects(manageFixtures(client, parseOptions(["--target=test"], "seed"), "seed"));
  assert.ok(!calls.some((sql) => /^(INSERT|DELETE|UPDATE)/.test(sql)));
  assert.equal(calls.at(-1), "ROLLBACK");
});

test("concurrent fixture operation fails before data writes and rolls back", async () => {
  const calls: string[] = [];
  const client = { query: async (sql: string) => {
    calls.push(sql);
    if (sql.includes("current_database")) return { rows: [identity] };
    return { rows: [{ locked: false }] };
  } } as unknown as Client;
  await assert.rejects(manageFixtures(client, parseOptions(["--target=test"], "seed"), "seed"));
  assert.equal(calls.at(-1), "ROLLBACK");
  assert.ok(!calls.some((sql) => /^(INSERT|UPDATE|DELETE)/.test(sql)));
});
