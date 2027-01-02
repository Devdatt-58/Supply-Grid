import type { Client } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { readMigrationFiles } from "drizzle-orm/migrator";
import { assertIdentity, targets, type Target } from "./target-guard.js";
import { assertMigrationPrivileges } from "./migration-safety.js";
import { assertReviewedMigration, migrationsFolder, spikeMigrationsFolder } from "./reviewed-files.js";
import { reviewState } from "./review-state.js";

export { migrationsFolder } from "./reviewed-files.js";
export async function applyMigrations(client: Client, target: Target, spike = false): Promise<void> {
  if (spike && target !== "test") throw new Error("F02.01 requires the test target.");
  assertReviewedMigration(spike ? "spike" : "application");
  const folder = spike ? spikeMigrationsFolder : migrationsFolder;
  await assertIdentity(client, target);
  const locked = await client.query<{ locked: boolean }>("SELECT pg_try_advisory_lock(71010808) AS locked");
  if (locked.rows[0]?.locked !== true) throw new Error("Another database lifecycle operation is active.");
  try {
    await assertIdentity(client, target);
    await assertMigrationPrivileges(client, target);
    const owners = await client.query<{ owner: string }>(`SELECT pg_get_userbyid(nspowner) AS owner
      FROM pg_namespace WHERE nspname = 'drizzle'
      UNION ALL SELECT pg_get_userbyid(c.relowner) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname = 'drizzle' OR (n.nspname = 'public' AND c.relname = 'foundation_metadata')`);
    if (owners.rows.some((row) => row.owner !== targets[target].migrator)) throw new Error("Incompatible migration object ownership.");
    await client.query("SET search_path = public, pg_catalog");
    // Drizzle uses the newest timestamp, not a full hash consistency check.
    const files = readMigrationFiles({ migrationsFolder: folder });
    const exists = await client.query<{ relation: string | null }>("SELECT to_regclass('drizzle.__drizzle_migrations')::text AS relation");
    let applied = 0;
    if (exists.rows[0]?.relation) {
      const history = await client.query<{ hash: string; created_at: string }>("SELECT hash, created_at FROM drizzle.__drizzle_migrations ORDER BY created_at, id");
      if (history.rows.length > files.length || history.rows.some((row, index) =>
        row.hash !== files[index]?.hash || Number(row.created_at) !== files[index]?.folderMillis)) {
        throw new Error("Migration history does not match the reviewed files.");
      }
      applied = history.rows.length;
    }
    const foundation = await client.query<{ present: boolean }>("SELECT to_regclass('public.foundation_metadata') IS NOT NULL AS present");
    if (foundation.rows.length !== 1 || foundation.rows[0]?.present !== (applied > 0)) {
      throw new Error("Foundation object/history mismatch; owner review required.");
    }
    if (spike || applied > 0) {
      const applicationPlans = ["foundation", "foundation", "auth", "tenancy-base", "tenancy-audit", "tenancy-session",
        "tenancy", "employees", "masters", "products", "warehouses", "inventory", "suppliers", "procurement", "customers", "sales", "fulfillment", "returns", "transfers", "jobs", "outbox", "events", "maintenance", "files", "async", "notifications", "f13", "f14", "f15", "f16", "f17-analytics", "application"] as const;
      const plan = spike && applied > 1 ? "spike" : applicationPlans[applied]!;
      await reviewState(client, target, applied === 0, undefined, plan);
    }
    if (!spike && applied === 0) {
      const unexpected = await client.query(`SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
        WHERE n.nspname='public' AND c.relname IN ('accounts','auth_rate_limits','sessions','users','verifications',
          'organizations','memberships','roles','membership_roles','audit_logs','idempotency_keys',
          'permissions','role_permissions','invitations','invitation_budgets','brands','categories','units_of_measure',
          'products','product_variants','product_barcodes','catalog_imports','warehouses','warehouse_members')`);
      if (unexpected.rows.length) throw new Error("Application objects exist without reviewed history.");
    }
    await migrate(drizzle(client), { migrationsFolder: folder, migrationsSchema: "drizzle", migrationsTable: "__drizzle_migrations" });
    // New objects default to owner-only; explicitly preserve that policy.
    // API readiness uses SELECT 1 and requires no table grant.
    await client.query("REVOKE ALL ON SCHEMA drizzle FROM PUBLIC");
    await client.query("REVOKE ALL ON ALL TABLES IN SCHEMA drizzle FROM PUBLIC");
    await client.query("REVOKE ALL ON TABLE public.foundation_metadata FROM PUBLIC");
    // Names originate exclusively from the target allowlist, never CLI SQL.
    const runtime = targets[target].runtime;
    await client.query(`REVOKE ALL ON SCHEMA drizzle FROM "${runtime}"`);
    await client.query(`REVOKE ALL ON ALL TABLES IN SCHEMA drizzle FROM "${runtime}"`);
    await client.query(`REVOKE ALL ON ALL SEQUENCES IN SCHEMA drizzle FROM "${runtime}", PUBLIC`);
    await client.query(`REVOKE ALL ON TABLE public.foundation_metadata FROM "${runtime}"`);
    await assertMigrationPrivileges(client, target);
    await reviewState(client, target, false, undefined, spike ? "spike" : "application");
  } finally {
    await client.query("SELECT pg_advisory_unlock(71010808)");
  }
}
