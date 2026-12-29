import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { connectTenantFixtureRuntime } from "../../../packages/database/dist/tests/tenant-fixtures.js";
import { orgs, tenantHttpFixture } from "./f03-http-fixtures.mjs";

test("F05 catalog master workflows on guarded PostgreSQL", async (context) => {
  const { call, register, invitationMail } = tenantHttpFixture({ localAddress: "127.0.0.6" });
  const owner = await register("Catalog owner");
  const warehouse = await register("Catalog warehouse manager");
  const otherOwner = await register("Other catalog owner");

  async function request(path, actor, status, options = {}) {
    const response = await call(path, { cookie: actor?.cookie, ...options });
    assert.equal(response.status, status, `${options.method ?? (options.body ? "POST" : "GET")} ${path.split("?")[0]} (${response.result.error?.code ?? "success"})`);
    return response.result;
  }
  async function workspace(actor) {
    const result = await request(orgs, actor, 201, {
      key: randomUUID(), body: { name: "Catalog workspace", slug: `catalog-${randomUUID()}`, currency: "INR", timezone: "UTC" },
    });
    return `${orgs}/${result.data.id}`;
  }
  const a = await workspace(owner);
  const b = await workspace(otherOwner);
  const invite = await request(`${a}/invitations`, owner, 201, { body: { email: warehouse.email, role: "warehouse_manager" } });
  assert.equal(invite.data.delivery, "outbox_written");
  const { token } = await invitationMail(warehouse.email);
  await request("/api/v1/invitations/accept", warehouse, 200, { body: { token } });

  async function create(root, kind, body, actor = owner) {
    return (await request(`${root}/${kind}`, actor, 201, { body })).data.id;
  }
  async function edit(kind, id, body, status = 200) {
    return request(`${a}/${kind}/${id}`, owner, status, { method: "PATCH", body });
  }
  async function list(kind, actor = owner, query = "") {
    return (await request(`${a}/${kind}${query}`, actor, 200)).data;
  }
  const category = (name, parentId = null) => ({ name, parentId, description: "" });
  const brand = (name) => ({ name, description: "" });

  await context.test("the restricted role cannot bypass protected catalog entry points", async () => {
    const runtime = await connectTenantFixtureRuntime();
    try {
      for (const table of ["units_of_measure", "categories", "brands"]) {
        await assert.rejects(runtime.query(`SELECT id FROM public.${table}`), { code: "42501" });
      }
      await runtime.query("SELECT set_config('app.organization_id', $1, false)", [a.split("/").at(-1)]);
      await assert.rejects(runtime.query("SELECT * FROM public.f05_list_masters($1, $2, 'brands', null, null, false)",
        [a.split("/").at(-1), randomUUID()]), { code: "SG404" });
    } finally {
      await runtime.end();
    }
    await request(`${a}/brands`, null, 401);
    await request(`${b}/categories`, warehouse, 404);
    await request(`${a}/brands`, warehouse, 403, { body: brand("Forbidden") });
    assert.deepEqual((await request(a, warehouse, 200)).data.permissions, [
      "inventory:adjust:approve", "inventory:adjust:request", "inventory:read", "product:read", "purchase:receive", "recommendation:read", "sales:dispatch", "sales:fulfill",
      "transfer:create", "transfer:dispatch", "transfer:read", "transfer:receive", "warehouse:read",
    ]);
  });

  await context.test("unit conversions persist as reduced strings and reject invalid input and duplicates", async () => {
    const input = { name: "Liquid measure", code: "liq", description: "", dimension: "volume", numerator: "10", denominator: "4" };
    const id = await create(a, "units", input);
    assert.deepEqual((await list("units", warehouse)).items[0], { ...input, id, code: "LIQ", kind: "units", numerator: "5", denominator: "2", version: 1, archived: false });
    await request(`${a}/units`, owner, 409, { body: { ...input, code: " LIQ " } });
    await create(b, "units", input, otherOwner);
    await request(`${a}/units`, owner, 400, { body: { ...input, numerator: "1000000000001" } });
    await request(`${a}/units`, owner, 400, { body: { ...input, dimension: "count" } });
    const { code: _code, ...updated } = input;
    await edit("units", id, { ...updated, name: "Liquid measure updated", version: 1 });
    const stale = await edit("units", id, { ...updated, version: 1 }, 409);
    assert.equal(stale.error.code, "VERSION_CONFLICT");
  });

  await context.test("category sibling identity, tenant references, archival and cycles are enforced", async () => {
    const parent = await create(a, "categories", category("  Food staples "));
    const child = await create(a, "categories", category("Flour", parent));
    const otherRoot = await create(b, "categories", category("Foreign root"), otherOwner);
    await request(`${a}/categories`, owner, 409, { body: category("food STAPLES") });
    await request(`${a}/categories`, owner, 422, { body: category("Foreign child", otherRoot) });
    await edit("categories", parent, { ...category("Food staples", child), version: 1, archived: false }, 422);
    await edit("categories", parent, { ...category("Food staples"), version: 1, archived: true }, 409);
    await edit("categories", child, { ...category("Flour", parent), version: 1, archived: true });
    await edit("categories", parent, { ...category("Food staples"), version: 1, archived: true });
    assert.equal((await list("categories", warehouse)).items.length, 0);
    assert.equal((await list("categories")).items.length, 2);
  });

  await context.test("concurrent reparenting and concurrent edits commit only one valid mutation", async () => {
    const first = await create(a, "categories", category("First"));
    const second = await create(a, "categories", category("Second"));
    const pair = await Promise.all([
      call(`${a}/categories/${first}`, { cookie: owner.cookie, method: "PATCH", body: { ...category("First", second), version: 1, archived: false } }),
      call(`${a}/categories/${second}`, { cookie: owner.cookie, method: "PATCH", body: { ...category("Second", first), version: 1, archived: false } }),
    ]);
    assert.deepEqual(pair.map(({ status }) => status).sort(), [200, 422]);
    const id = await create(a, "brands", brand("Edit race"));
    const edits = await Promise.all(["Left", "Right"].map((name) =>
      call(`${a}/brands/${id}`, { cookie: owner.cookie, method: "PATCH", body: { ...brand(name), version: 1, archived: false } })));
    assert.deepEqual(edits.map(({ status }) => status).sort(), [200, 409]);
    assert.equal(edits.find(({ status }) => status === 409).result.error.code, "VERSION_CONFLICT");
  });

  await context.test("brands retain normalized names and codes through archival and search", async () => {
    const id = await create(a, "brands", brand("Café   House"));
    await request(`${a}/brands`, owner, 409, { body: brand("Cafe\u0301 house") });
    const before = (await list("brands", owner, "?search=caf%C3%A9")).items[0];
    await edit("brands", id, { ...brand("Café House"), version: 1, archived: true });
    const after = (await list("brands", owner, "?search=caf%C3%A9")).items[0];
    assert.equal(before.code, after.code);
    assert.equal(after.archived, true);
    assert.equal(after.version, 2);
    assert.equal((await list("brands", warehouse, "?search=caf%C3%A9")).items.length, 0);
    await request(`${a}/brands`, owner, 409, { body: brand("CAFÉ HOUSE") });
  });
});
