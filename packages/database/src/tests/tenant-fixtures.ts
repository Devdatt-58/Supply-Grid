import type { Client } from "pg";
import { createTestDatabaseClient } from "../client.js";
import { loadTestDatabaseConfig } from "../config.js";
import { openLifecycleClient, withLocalClient } from "../scripts/connection.js";
import { assertIdentity } from "../scripts/target-guard.js";

function testEnvironment(runtime: boolean) {
  if (process.env.SUPPLYGRID_TEST_LIFECYCLE_APPROVED !== "yes") {
    throw new Error("Tenant fixtures require explicit isolated test approval.");
  }
  const prefix = runtime ? "TEST_DATABASE" : "TEST_MIGRATION_DB";
  const env: Record<string, string | undefined> = { NODE_ENV: "test" };
  for (const key of ["HOST", "PORT", "NAME", "USER", "PASSWORD_FILE"]) {
    env[`${prefix}_${key}`] = process.env[`${prefix}_${key}`];
  }
  return env;
}

export function withTenantFixtureMigrator<T>(work: (client: Client) => Promise<T>) {
  return withLocalClient("test", testEnvironment(false), work);
}

export function openTenantFixturePool() {
  return createTestDatabaseClient(loadTestDatabaseConfig(testEnvironment(true)), "test");
}

export async function connectTenantFixtureRuntime() {
  const client = openLifecycleClient("test", testEnvironment(true), true);
  try {
    await client.connect();
    await assertIdentity(client, "test", true);
    return client;
  } catch {
    await client.end().catch(() => {});
    throw new Error("The restricted tenant test database connection could not be verified.");
  }
}

export function linkTenantFixtureMember(organizationId: string, userId: string, status: "active" | "inactive" = "active") {
  return withTenantFixtureMigrator(async (client) => {
    await client.query("BEGIN");
    try {
      await client.query("SET LOCAL ROLE supplygrid_test_tenant_bootstrap");
      const result = await client.query<{ id: string }>(
        "INSERT INTO public.memberships (organization_id, user_id, status) VALUES ($1, $2, $3) RETURNING id",
        [organizationId, userId, status],
      );
      await client.query("COMMIT");
      return result.rows[0]!.id;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    }
  });
}
