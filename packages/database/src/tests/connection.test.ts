import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, unlinkSync, rmdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "pg";
import { createDatabaseClient, createTestDatabaseClient } from "../client.js";
import type { DatabaseConfig, TestDatabaseConfig } from "../config.js";
import { withLocalClient } from "../scripts/connection.js";
import { marker } from "../scripts/target-guard.js";

test("the test client factory rechecks the exact local target and mode", async () => {
  const directory = mkdtempSync(join(tmpdir(), "supplygrid-f02-client-"));
  const file = join(directory, "synthetic-password");
  writeFileSync(file, "synthetic-not-a-real-credential");
  const config = {
    host: "127.0.0.1", port: 5432, database: "supplygrid_test", user: "supplygrid_test_runtime", passwordFile: file,
  } as const;
  try {
    await createTestDatabaseClient(config, "test").close();
    assert.throws(() => createDatabaseClient(config as unknown as DatabaseConfig), /Invalid database role/);
    assert.throws(() => createTestDatabaseClient(config, "production"), /NODE_ENV/);
    for (const invalid of [
      { user: "supplygrid_app" }, { user: "supplygrid_test_migrator" }, { host: "localhost" },
      { port: 5433 }, { database: "supplygrid_dev" },
    ]) {
      assert.throws(() => createTestDatabaseClient({ ...config, ...invalid } as TestDatabaseConfig, "test"), /allowlist/);
    }
  } finally {
    unlinkSync(file); rmdirSync(directory);
  }
});

for (const failAt of ["connect", "identity", "work", "none"]) {
  test(`lifecycle connection closes after ${failAt}`, async (context) => {
    const directory = mkdtempSync(join(tmpdir(), "supplygrid-lifecycle-unit-"));
    const file = join(directory, "synthetic-password");
    writeFileSync(file, "synthetic-not-a-real-credential");
    let closed = 0;
    let worked = false;
    context.mock.method(Client.prototype, "connect", async () => { if (failAt === "connect") throw new Error("synthetic"); });
    context.mock.method(Client.prototype, "end", async () => { closed++; });
    context.mock.method(Client.prototype, "query", async () => ({ rows: [{
      database: "supplygrid_test", role: "supplygrid_test_migrator", session: "supplygrid_test_migrator",
      marker: failAt === "identity" ? null : marker("test"), database_owner: "supplygrid_test_migrator",
      schema_owner: "supplygrid_test_migrator", safe_role: true, memberships: false,
    }] }));
    try {
      const result = withLocalClient("test", { NODE_ENV: "test", TEST_MIGRATION_DB_HOST: "127.0.0.1",
        TEST_MIGRATION_DB_PORT: "5432", TEST_MIGRATION_DB_NAME: "supplygrid_test",
        TEST_MIGRATION_DB_USER: "supplygrid_test_migrator", TEST_MIGRATION_DB_PASSWORD_FILE: file }, async () => {
        worked = true;
        if (failAt === "work") throw new Error("synthetic");
      });
      if (failAt === "none") await result;
      else await assert.rejects(result);
      assert.equal(closed, 1);
      assert.equal(worked, failAt === "work" || failAt === "none");
    } finally {
      unlinkSync(file); rmdirSync(directory);
    }
  });
}
