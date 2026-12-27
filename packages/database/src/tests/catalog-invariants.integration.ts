import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import type { Client } from "pg";
import { reviewState } from "../scripts/review-state.js";
import { connectTenantFixtureRuntime, linkTenantFixtureMember, withTenantFixtureMigrator } from "./tenant-fixtures.js";

type Workspace = { org: string; session: string };
const request = "f05_fixture";
const product = { name: "SQL product", description: "", batchTracking: false, expiryTracking: false };

async function account(client: Client) {
  const user = randomUUID();
  const session = randomUUID();
  await client.query("INSERT INTO public.users(id,name,email,email_verified) VALUES ($1,'Catalog SQL fixture',$2,true)",
    [user, `f05-sql-${user}@example.invalid`]);
  await client.query(`INSERT INTO public.sessions(id,token,user_id,expires_at,updated_at)
    VALUES ($1,$2,$3,clock_timestamp()+interval '15 minutes',clock_timestamp())`, [session, randomUUID(), user]);
  return { user, session };
}

async function workspace(client: Client): Promise<Workspace> {
  const { session } = await account(client);
  const { rows } = await client.query<{ id: string }>("SELECT id FROM public.f03_create($1,$2,'F05 SQL fixture',$3,'INR','UTC',$4)",
    [session, randomUUID(), `f05-sql-${randomUUID()}`, request]);
  return { org: rows[0]!.id, session };
}

function master(client: Client, scope: Workspace, kind: string, input: object, id: string | null = null, version: number | null = null) {
  return client.query<{ id: string }>("SELECT public.f05_write_master($1,$2,$3,$4,$5,$6,$7) AS id",
    [scope.org, scope.session, kind, id, version, input, request]).then(({ rows }) => rows[0]!.id);
}

function unit(client: Client, scope: Workspace, code: string, numerator = "1", denominator = "1") {
  return master(client, scope, "units", { name: code, code, description: "", dimension: "mass", numerator, denominator });
}

function variant(unitId: string, sku: string, overrides: object = {}) {
  return { sku, unitId, packMultiple: "1", attributes: {}, ...overrides };
}

function command(client: Client, scope: Workspace, action: string, input: object, id: string | null = null) {
  return client.query<{ result: { id: string; variantId: string } }>("SELECT public.f05_product_command($1,$2,$3,$4,$5,$6,$7) AS result",
    [scope.org, scope.session, action, id, input, request, randomUUID()]).then(({ rows }) => rows[0]!.result);
}

function readVariant(client: Client, scope: Workspace, id: string) {
  return client.query<{ result: Record<string, unknown> }>("SELECT public.f05_read_product($1,$2,'variant',$3,NULL,NULL) AS result",
    [scope.org, scope.session, id]).then(({ rows }) => rows[0]!.result);
}

async function transaction<T>(client: Client, work: () => Promise<T>) {
  await client.query("BEGIN");
  try {
    const result = await work();
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  }
}

async function blockedBy(locker: Client, blockedPid: number) {
  for (let attempt = 0; attempt < 100; attempt++) {
    const { rows } = await locker.query<{ blocked: boolean }>(
      "SELECT pg_backend_pid() = ANY(pg_blocking_pids($1)) AS blocked", [blockedPid]);
    if (rows[0]?.blocked) return;
    await delay(20);
  }
  assert.fail("The second catalog mutation did not wait for the first transaction.");
}

async function changeCurrency(client: Client, scope: Workspace, currency: string) {
  await client.query("SELECT set_config('app.organization_id',$1,true),set_config('app.tenant_session',$2,true)", [scope.org, scope.session]);
  await client.query("SELECT public.f03_update_settings($1,$2,'F05 SQL fixture',$3,'UTC',$4)", [scope.org, scope.session, currency, request]);
}

test("F05 catalog invariants with the restricted PostgreSQL runtime", { skip: process.env.SUPPLYGRID_F02_SPIKE === "yes" }, async (context) => {
  const first = await connectTenantFixtureRuntime();
  const second = await connectTenantFixtureRuntime();
  try {
    const { rows: [backend] } = await second.query<{ pid: number }>("SELECT pg_backend_pid() AS pid");
    const a = await workspace(first);
    const b = await workspace(first);
    const bottle = await unit(first, a, "BTL");
    const otherUnit = await unit(first, b, "BTL");

    await context.test("enforces runtime ACLs and verifies membership and tenant references within entry points", async () => {
      for (const table of ["units_of_measure", "brands", "categories", "products", "product_variants", "product_barcodes", "catalog_imports"]) {
        await assert.rejects(first.query(`SELECT 1 FROM public.${table}`), { code: "42501" });
        await assert.rejects(first.query(`DELETE FROM public.${table} WHERE false`), { code: "42501" });
      }
      await assert.rejects(first.query("SELECT public.f05_prepare_import($1,'[]'::jsonb)", [a.org]), { code: "42501" });
      await assert.rejects(transaction(first, async () => {
        await first.query("SELECT set_config('app.organization_id',$1,true)", [a.org]);
        await command(first, { ...a, session: b.session }, "create", { product, variant: variant(bottle, "DENIED") });
      }), { code: "SG404" });
      await assert.rejects(command(first, a, "create", { product, variant: variant(otherUnit, "FOREIGN") }), { code: "SG422" });
    });

    await context.test("checks exact pack bounds, PostgreSQL overflow, referenced units and rollback of an invalid first price", async () => {
      const fractional = await unit(first, a, "FRACTION", "5", "2");
      const largest = await unit(first, a, "LARGE", "1000000000000");
      await assert.rejects(unit(first, a, "OUTSIDE", "1000000000001"), { code: "23514" });
      await assert.rejects(command(first, a, "create", { product, variant: variant(fractional, "INEXACT", { packMultiple: "2" }) }), { code: "SG422" });
      await assert.rejects(command(first, a, "create", { product, variant: variant(largest, "PACK-LIMIT", { packMultiple: "1000001" }) }), { code: "SG422" });
      await assert.rejects(command(first, a, "create", { product, variant: variant(largest, "BIGINT", { weightMg: "9223372036854775808" }) }), { code: "22003" });
      const valid = await command(first, a, "create", { product, variant: variant(largest, "EXACT", { packMultiple: "1000000" }) });
      await withTenantFixtureMigrator((admin) => transaction(admin, async () => {
        await admin.query("SET LOCAL ROLE supplygrid_test_tenant_bootstrap");
        await admin.query("SELECT set_config('app.organization_id',$1,true)", [a.org]);
        const { rows } = await admin.query<{ base: string }>("SELECT base_per_pack::text AS base FROM public.product_variants WHERE id=$1", [valid.variantId]);
        assert.equal(rows[0]?.base, "1000000000000000000");
      }));
      await assert.rejects(master(first, a, "units", { name: "Changed", description: "", dimension: "mass", numerator: "1", denominator: "1" },
        largest, 1), { code: "SG409" });
      await master(first, a, "units", { name: "Renamed", description: "", dimension: "mass", numerator: "1000000000000", denominator: "1" }, largest, 1);
      await assert.rejects(command(first, a, "create", { product, variant: variant(bottle, "PRECISION", { purchasePrice: "1.00001", currency: "INR" }) }),
        { code: "23514", constraint: "variants_prices" });
      await transaction(first, () => changeCurrency(first, a, "USD"));
    });

    await context.test("keeps archived SKU and corrected barcode reservations across competing writers", async () => {
      const barcode = "00036000291452";
      const initial = await command(first, a, "create", { product, variant: variant(bottle, "PERMANENT", { barcode }) });
      const held: Promise<void>[] = [];
      try {
        await transaction(first, async () => {
          await command(first, a, "variant-change", { productVersion: 1, version: 1, action: "edit",
            variant: variant(bottle, "PERMANENT", { barcode: "CORRECTED" }) }, initial.variantId);
          held.push(assert.rejects(command(second, a, "create", { product, variant: variant(bottle, "BARCODE-REUSE", { barcode }) }), { code: "SGC02" }));
          void held[0]!.catch(() => {});
          await blockedBy(first, backend!.pid);
        });
        await held[0];
        await transaction(first, async () => {
          await command(first, a, "archive", { version: 2, reason: "Keep identifiers" }, initial.id);
          held.push(assert.rejects(command(second, a, "create", { product, variant: variant(bottle, "PERMANENT") }),
            { code: "23505", constraint: "product_variants_sku" }));
          void held[1]!.catch(() => {});
          await blockedBy(first, backend!.pid);
        });
        await held[1];
      } finally { await Promise.allSettled(held); }
      const peer = await command(second, b, "create", { product, variant: variant(otherUnit, "PERMANENT", { barcode }) });
      assert.ok(peer.variantId);
    });

    await context.test("serializes both first-price and workspace-settings lock orders and keeps the lock after clearing prices", async () => {
      const price = { purchasePrice: "0", currency: "INR" };
      const pending: Promise<void>[] = [];
      try {
        await transaction(first, () => changeCurrency(first, a, "INR"));
        await transaction(first, async () => {
          await changeCurrency(first, a, "USD");
          pending.push(assert.rejects(command(second, a, "create", { product, variant: variant(bottle, "STALE-CURRENCY", price) }), { code: "SGC01" }));
          void pending[0]!.catch(() => {});
          await blockedBy(first, backend!.pid);
        });
        await pending[0];
        const priced = await transaction(first, async () => {
          const created = await command(first, b, "create", { product, variant: variant(otherUnit, "FIRST-PRICE", price) });
          pending.push(assert.rejects(transaction(second, () => changeCurrency(second, b, "USD")), { code: "SGC01" }));
          void pending[1]!.catch(() => {});
          await blockedBy(first, backend!.pid);
          return created;
        });
        await pending[1];
        assert.equal((await readVariant(first, b, priced.variantId)).purchasePrice, "0");
        await command(first, b, "variant-change", { productVersion: 1, version: 1, action: "edit", variant: variant(otherUnit, "FIRST-PRICE") }, priced.variantId);
        await assert.rejects(transaction(first, () => changeCurrency(first, b, "USD")), { code: "SGC01" });
      } finally { await Promise.allSettled(pending); }
    });

    await context.test("enforces persisted actor and tenant byte budgets below their record caps", async () => {
      const fixture = await workspace(first);
      const fixtureUnit = await unit(first, fixture, "BTL");
      const preview = () => first.query("SELECT public.f05_import($1,$2,'preview',NULL,$3,$4)", [fixture.org, fixture.session,
        JSON.stringify([{ record: 2, unitCode: "BTL", input: { product, variant: variant(fixtureUnit, "BUDGET") } }]), request]);
      const peers: string[] = [];
      for (let index = 0; index < 6; index++) {
        const user = await account(first);
        peers.push(await linkTenantFixtureMember(fixture.org, user.user));
      }
      await withTenantFixtureMigrator(async (admin) => {
        function stage(target: "actor" | "tenant" | "clear") {
          return transaction(admin, async () => {
            await admin.query("SET LOCAL ROLE supplygrid_test_tenant_bootstrap");
            await admin.query("SELECT set_config('app.organization_id',$1,true)", [fixture.org]);
            await admin.query("DELETE FROM public.catalog_imports WHERE organization_id=$1", [fixture.org]);
            if (target === "clear") return;
            const { rows } = await admin.query<{ owner_membership_id: string }>("SELECT owner_membership_id FROM public.organizations WHERE id=$1", [fixture.org]);
            const owner = rows[0]!.owner_membership_id;
            const actors = target === "actor" ? [owner, owner] : peers;
            const bytes = (target === "actor" ? 3 : 4) * 1024 * 1024;
            await admin.query(`INSERT INTO public.catalog_imports(organization_id, actor_id, payload, sample, row_count, size_bytes, expires_at)
              SELECT $1, actor, data, '[]'::jsonb, 1, octet_length(data::text)+2, clock_timestamp()+interval '30 minutes'
              FROM unnest($2::uuid[]) AS actor CROSS JOIN (SELECT jsonb_build_array(repeat('x',$3::integer)) AS data) staged`,
            [fixture.org, actors, bytes - 6]);
          });
        }
        try {
          await stage("actor");
          await assert.rejects(preview(), { code: "SGC05" });
          await stage("tenant");
          await assert.rejects(preview(), { code: "SGC05" });
        } finally { await stage("clear"); }
      });
    });

    await context.test("rejects uniqueness and trigger drift with matching object names", async () => {
      await withTenantFixtureMigrator(async (admin) => {
        for (const [change, message] of [
          ["ALTER TABLE public.product_variants DROP CONSTRAINT product_variants_sku; CREATE INDEX product_variants_sku ON public.product_variants (organization_id, sku)",
            /Catalog primary and unique keys/],
          [`SET LOCAL ROLE supplygrid_test_tenant_bootstrap;
            GRANT EXECUTE ON FUNCTION public.f05_protect_currency() TO supplygrid_test_migrator;
            RESET ROLE;
            CREATE OR REPLACE TRIGGER f05_currency_lock BEFORE UPDATE OF currency ON public.organizations
              FOR EACH ROW EXECUTE FUNCTION public.f05_protect_currency();
            SET LOCAL ROLE supplygrid_test_tenant_bootstrap;
            REVOKE EXECUTE ON FUNCTION public.f05_protect_currency() FROM supplygrid_test_migrator;
            RESET ROLE`,
            /catalog_currency_locked/],
        ] as const) {
          await admin.query("BEGIN");
          try {
            await admin.query(change);
            await assert.rejects(reviewState(admin, "test", false, undefined, "application"), message);
          } finally { await admin.query("ROLLBACK"); }
        }
        await reviewState(admin, "test", false, undefined, "application");
      });
    });
  } finally {
    await Promise.all([first.end(), second.end()]);
  }
});
