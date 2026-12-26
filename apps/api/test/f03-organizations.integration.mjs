import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import {
  linkTenantFixtureMember, withTenantFixtureMigrator,
} from "../../../packages/database/dist/tests/tenant-fixtures.js";
import { orgs, tenantHttpFixture } from "./f03-http-fixtures.mjs";

test("F03 HTTP organization and ownership workflows", async (context) => {
  const { call, register } = tenantHttpFixture();
  const owner = await register("Workspace owner");
  const second = await register("Second owner");
  const both = await register("Two workspace member");
  const none = await register("User without a workspace");
  const unverified = await register("Unverified account", { verified: false });
  const input = { name: "Fixture distributor", slug: `f03-http-${randomUUID()}`, currency: "inr", timezone: "Asia/Kolkata" };
  const bInput = { ...input, name: "Second distributor", slug: `f03-other-${randomUUID()}` };
  const key = randomUUID();
  let a, b, target;

  async function step(name, work) {
    let passed = false;
    await context.test(name, async () => {
      try { await work(); passed = true; }
      catch (error) {
        if (typeof error?.actual === "number" && typeof error?.expected === "number") {
          assert.fail(`Expected ${error.expected}, received ${error.actual}.`);
        }
        if (typeof error?.actual === "string" && typeof error?.expected === "string" &&
            /^[A-Z_]+$/.test(error.actual) && /^[A-Z_]+$/.test(error.expected)) {
          assert.fail(`Expected ${error.expected}, received ${error.actual}.`);
        }
        assert.fail("F03 HTTP assertion failed. Fixture details withheld.");
      }
    });
    assert.ok(passed, "Stopped after the failed F03 HTTP assertion.");
  }

  await step("creation checks verification and strict inputs, normalizes slugs and handles concurrent replay", async () => {
    assert.equal((await call(orgs, { body: input, key })).status, 401);
    assert.equal((await call(orgs, { body: input, cookie: unverified.cookie, key })).status, 403);
    assert.equal((await call(orgs, { body: input, cookie: owner.cookie })).status, 400);
    assert.equal((await call(orgs, { body: { ...input, ownerId: second.id }, cookie: owner.cookie, key })).status, 400);
    assert.equal((await call(orgs, { body: { ...input, slug: "ADMIN" }, cookie: owner.cookie, key })).status, 400);
    assert.equal((await call(orgs, { body: { ...input, timezone: "Space/Mars" }, cookie: owner.cookie, key })).status, 400);
    assert.equal((await call(orgs, { body: input, cookie: owner.cookie, key, requestOrigin: "http://other.invalid" })).status, 403);
    const create = (body) => call(orgs, { body, cookie: owner.cookie, key });
    const [first, replay] = await Promise.all([create({ ...input, slug: input.slug.toUpperCase() }), create(input)]);
    assert.equal(first.status, 201);
    assert.equal(replay.status, 201);
    assert.deepEqual(first.result.data, replay.result.data);
    a = first.result.data;
    assert.equal(a.slug, input.slug);
    const conflict = await create({ ...input, name: "Different payload" });
    assert.equal(conflict.status, 409);
    assert.equal(conflict.result.error.code, "IDEMPOTENCY_KEY_CONFLICT");
    const duplicate = await call(orgs, { body: input, cookie: second.cookie, key });
    assert.equal(duplicate.status, 409);
    assert.equal(duplicate.result.error.code, "ORGANIZATION_SLUG_TAKEN");
    const other = await call(orgs, { body: bInput, cookie: second.cookie, key });
    assert.equal(other.status, 201);
    b = other.result.data;
    target = await linkTenantFixtureMember(a.id, both.id);
    await linkTenantFixtureMember(b.id, both.id);
    await linkTenantFixtureMember(a.id, second.id, "inactive");
    await linkTenantFixtureMember(a.id, unverified.id);
  });

  await step("scoped list and pagination reject inaccessible and inactive memberships", async () => {
    const available = await call(orgs + "?limit=1", { cookie: both.cookie });
    assert.equal(available.status, 200);
    assert.equal(available.result.data.length, 1);
    assert.equal(available.result.pagination.hasMore, true);
    const next = await call(orgs + "?after=" + available.result.pagination.nextCursor, { cookie: both.cookie });
    assert.equal(next.result.data.length, 1);
    assert.deepEqual(new Set([available.result.data[0].id, next.result.data[0].id]), new Set([a.id, b.id]));
    assert.deepEqual((await call(orgs + "?slug=" + a.slug, { cookie: second.cookie })).result.data, []);
    assert.deepEqual((await call(orgs, { cookie: none.cookie })).result.data, []);
    assert.equal((await call(`${orgs}/${a.id}`, { cookie: second.cookie })).status, 404);
    assert.equal((await call(`${orgs}/${b.id}`, { cookie: owner.cookie })).status, 404);
    assert.equal((await call(`${orgs}/${a.id}`, { cookie: both.cookie })).status, 200);
    assert.equal((await call(`${orgs}/${b.id}`, { cookie: both.cookie })).status, 200);
  });

  await step("business settings are owner-only and onboarding tracks only completed work", async () => {
    const path = `${orgs}/${a.id}/settings`;
    assert.equal((await call(path, { cookie: both.cookie })).status, 403);
    assert.equal((await call(path, { cookie: second.cookie })).status, 404);
    const view = await call(path, { cookie: owner.cookie });
    assert.equal(view.status, 200);
    assert.deepEqual(view.result.data.onboarding, {
      business: true, warehouse: false, catalog: false, openingStock: false, employees: false,
    });
    assert.deepEqual(view.result.data.eligibleOwners.map(({ id }) => id), [target]);
    const body = { name: "Updated distributor", currency: "USD", timezone: "UTC" };
    assert.equal((await call(path, { method: "PATCH", body: { ...body, slug: "new-slug" }, cookie: owner.cookie })).status, 400);
    const update = await call(path, { method: "PATCH", body, cookie: owner.cookie });
    assert.equal(update.status, 200);
    assert.equal(update.result.data.slug, a.slug);
    assert.equal(update.result.data.currency, "USD");
    assert.equal((await call(`${orgs}/${a.id}`, { cookie: both.cookie })).result.data.name, body.name);
    assert.equal((await call(`${orgs}/${b.id}`, { cookie: both.cookie })).result.data.name, bInput.name);
  });

  await step("password confirmation and eligible membership gate concurrent ownership transfer", async () => {
    const path = `${orgs}/${a.id}/transfer-ownership`;
    const body = { membershipId: target, reason: "Handover", password: owner.password };
    assert.equal((await call(path, { body: { ...body, password: "fixture incorrect" }, cookie: owner.cookie })).status, 403);
    assert.equal((await call(path, { body: { ...body, membershipId: randomUUID() }, cookie: owner.cookie })).status, 422);
    const replies = await Promise.all([
      call(path, { body, cookie: owner.cookie }), call(path, { body, cookie: owner.cookie }),
    ]);
    assert.deepEqual(replies.map(({ status }) => status).sort(), [200, 403]);
    assert.equal((await call(`${orgs}/${a.id}`, { cookie: owner.cookie })).result.data.isOwner, false);
    assert.equal((await call(`${orgs}/${a.id}/settings`, { cookie: owner.cookie })).status, 403);
    assert.equal((await call(`${orgs}/${a.id}/settings`, { cookie: both.cookie })).status, 200);
  });

  await step("archive requires full confirmation, removes access, preserves audit, and denies replay", async () => {
    const path = `${orgs}/${a.id}/archive`;
    const body = { workspaceName: "Updated distributor", reason: "Fixture archive", password: both.password };
    assert.equal((await call(path, { body, cookie: owner.cookie })).status, 403);
    assert.equal((await call(path, { body: { ...body, workspaceName: "Wrong" }, cookie: both.cookie })).status, 409);
    assert.equal((await call(path, { body, cookie: both.cookie })).status, 200);
    assert.equal((await call(`${orgs}/${a.id}`, { cookie: both.cookie })).status, 404);
    assert.deepEqual((await call(orgs + "?slug=" + a.slug, { cookie: both.cookie })).result.data, []);
    assert.equal((await call(orgs, { body: input, cookie: owner.cookie, key })).status, 404);
    assert.equal((await call(orgs, { body: input, cookie: none.cookie, key })).status, 409);
    await withTenantFixtureMigrator(async (client) => {
      await client.query("BEGIN");
      try {
        await client.query("GRANT SELECT ON public.audit_logs TO supplygrid_test_tenant_bootstrap");
        await client.query("SET LOCAL ROLE supplygrid_test_tenant_bootstrap");
        assert.equal((await client.query("SELECT status FROM public.organizations WHERE id=$1", [a.id])).rows[0]?.status, "archived");
        const audit = (await client.query("SELECT action, before, after FROM public.audit_logs WHERE organization_id=$1", [a.id])).rows;
        assert.deepEqual(new Set(audit.map(({ action }) => action)), new Set([
          "organization.created", "organization.settings_updated", "organization.ownership_transferred", "organization.archived",
        ]));
        assert.equal(JSON.stringify(audit).includes(owner.password) || JSON.stringify(audit).includes(both.password), false);
      } finally {
        await client.query("ROLLBACK");
      }
    });
  });
});
