import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { orgs, tenantHttpFixture } from "./f03-http-fixtures.mjs";

test("F06 warehouse workflows with live authorization and PostgreSQL", async (context) => {
  const { call, register, invitationMail } = tenantHttpFixture({ localAddress: "127.0.0.8" });
  const owner = await register("Warehouse owner");
  const staff = await register("Warehouse employee");
  const ops = await register("Warehouse operations");
  const outsider = await register("Other warehouse owner");
  async function expect(path, actor, status, options = {}) {
    const response = await call(path, { cookie: actor?.cookie, ...options });
    assert.equal(response.status, status, response.result.error?.code);
    return response.result;
  }
  async function organization(actor) {
    return (await expect(orgs, actor, 201, { key: randomUUID(), body: {
      name: "Warehouse fixture", slug: `warehouse-${randomUUID()}`, currency: "INR", timezone: "Asia/Kolkata",
    } })).data;
  }
  const { id } = await organization(owner);
  const other = `${orgs}/${(await organization(outsider)).id}`;
  const root = `${orgs}/${id}`;
  const locations = `${root}/warehouses`;
  const issuedTokens = new Map();
  async function invite(actor, role) {
    await expect(`${root}/invitations`, owner, 201, { body: { email: actor.email, role } });
    const previous = issuedTokens.get(actor.email);
    const { token } = await invitationMail(actor.email, previous ? [previous] : []);
    issuedTokens.set(actor.email, token);
    await expect("/api/v1/invitations/accept", actor, 200, { body: { token } });
  }
  await invite(staff, "warehouse_manager");
  await invite(ops, "operations_manager");
  const staffId = (await expect(`${root}/members?role=warehouse_manager`, owner, 200)).data[0].id;
  const memberRoute = `${root}/members/${staffId}/warehouses`;
  const state = async () => (await expect(memberRoute, owner, 200)).data;
  const assign = async (warehouseIds, status = 200, snapshot) => expect(memberRoute, owner, status, {
    method: "PUT", body: { ...(snapshot ?? await state()), warehouseIds },
  });
  const body = (code, name, extra = {}) => ({
    code, name, address: { line1: "10 River Road", locality: "North District", country: "gb", postalCode: "SW1A 1AA" }, ...extra,
  });
  const create = (code, name, extra, key = randomUUID()) => expect(locations, owner, 201, { body: body(code, name, extra), key });
  const list = async (actor, suffix = "") => (await expect(locations + suffix, actor, 200)).data;
  let a, b, foreign;

  await context.test("creates and replays the first location with one onboarding completion", async () => {
    await expect(locations, undefined, 401);
    await expect(locations, outsider, 404);
    assert.equal((await expect(root, owner, 200)).data.onboarding.warehouse, false);
    const key = randomUUID();
    const input = { onboarding: true, capacity: { dimension: "mass", unit: "kg", value: "999999999999.125" },
      coordinates: { latitude: "90.000000", longitude: "-180.000000" } };
    const results = await Promise.all([create(" wh-a ", "Central Warehouse", input, key), create("WH-A", "Central Warehouse", input, key)]);
    assert.deepEqual(results[0].data, results[1].data);
    a = results[0].data.id;
    assert.equal((await expect(root, owner, 200)).data.onboarding.warehouse, true);
    assert.equal((await expect(locations, owner, 409, { body: body("WH-C", "Second first warehouse", { onboarding: true }), key: randomUUID() })).error.code, "CONFLICT");
    assert.equal((await expect(locations, owner, 409, { body: body("WH-C", "Changed request", input), key })).error.code, "IDEMPOTENCY_KEY_CONFLICT");
    b = (await create("WH-B", "North Warehouse")).data.id;
    foreign = (await expect(`${other}/warehouses`, outsider, 201, { body: body("WH-A", "Other warehouse"), key })).data.id;
    const detail = (await expect(`${locations}/${a}`, owner, 200)).data;
    assert.equal(detail.capacity.value, "999999999999.125");
    assert.deepEqual(detail.coordinates, input.coordinates);
    assert.equal(detail.address.postalCode, "SW1A 1AA");
    assert.equal(detail.timezone, "Asia/Kolkata");
    for (const hidden of ["creationActor", "creationKey", "creationHash"]) assert.equal(hidden in detail, false);
  });

  await context.test("validates international address, capacity, coordinate pairs and duplicate codes", async () => {
    const invalid = [{ timezone: "+00:00" }, { coordinates: { latitude: "1" } },
      { coordinates: { latitude: "90.1", longitude: "12" } }, { capacity: { dimension: "mass", unit: "L", value: "2" } },
      { capacity: { dimension: "count", unit: "pallet", value: "1.5" } }];
    for (const extra of invalid) await expect(locations, owner, 400, { body: body("INVALID", "Invalid", extra), key: randomUUID() });
    await expect(locations, owner, 409, { body: body("wh-a", "Duplicate"), key: randomUUID() });
    await expect(locations, staff, 403, { body: body("RESTRICTED", "Denied"), key: randomUUID() });
    await expect(locations, ops, 403, { body: body("RESTRICTED", "Denied"), key: randomUUID() });
  });

  await context.test("projects scope before detail, search, counts and pagination", async () => {
    assert.deepEqual((await list(staff)).items, []);
    await expect(`${locations}/${a}`, staff, 404);
    await expect(`${locations}/${foreign}`, owner, 404);
    await expect(memberRoute, ops, 403);
    await assign([foreign], 404);
    const before = await state();
    const current = (await assign([a], 200, before)).data;
    assert.deepEqual(current.warehouseIds, [a]);
    assert.notEqual(current.revision, before.revision);
    assert.equal((await assign([b], 409, before)).error.code, "VERSION_CONFLICT");
    assert.equal((await expect(memberRoute, owner, 400, { method: "PUT", body: { ...current, warehouseIds: [a, a] } })).error.code, "VALIDATION_ERROR");
    const page = await list(staff, "?limit=1&status=all");
    assert.deepEqual(page.items.map(({ id: listed }) => listed), [a]);
    assert.equal(page.total, 1);
    assert.equal(page.nextCursor, null);
    assert.equal((await list(staff, "?search=North")).total, 0);
    assert.equal((await list(staff, "?after=WH-A")).total, 1);
    assert.deepEqual((await list(staff, "?after=WH-A")).items, []);
    const opsFirst = await list(ops, "?order=desc&limit=1");
    assert.deepEqual([opsFirst.items[0].id, opsFirst.total, opsFirst.nextCursor], [b, 2, "WH-B"]);
    assert.equal((await list(ops, "?order=desc&limit=1&after=WH-B")).items[0].id, a);
    await expect(`${locations}/${a}`, staff, 200);
    await expect(`${locations}/${b}`, staff, 404);
    await expect(`${locations}/${b}`, staff, 403, { method: "PATCH", body: {} });
    await expect(`${locations}/${a}/staff`, staff, 403);
    await expect(`${locations}/${a}/staff`, ops, 403);
    const roster = (await expect(`${locations}/${a}/staff`, owner, 200)).data;
    assert.deepEqual(roster.items, [{ id: staffId, name: "Warehouse employee", assigned: true }]);
  });

  await context.test("does not inherit warehouse scope on added roles or reinvitation", async () => {
    const roles = `${root}/members/${staffId}/roles`;
    await expect(roles, owner, 200, { method: "PATCH", body: { roles: ["warehouse_manager", "inventory_staff"] } });
    assert.equal((await list(staff)).total, 1);
    await expect(roles, owner, 200, { method: "PATCH", body: { roles: ["inventory_staff"] } });
    assert.equal((await list(staff)).total, 0);
    await assign([a]);
    await expect(`${root}/members/${staffId}`, owner, 200, { method: "DELETE" });
    await expect(locations, staff, 404);
    await invite(staff, "sales_employee");
    assert.deepEqual((await state()).warehouseIds, []);
    assert.equal((await list(staff)).total, 0);
  });

  await context.test("serializes stale edits and archive, retires scope and reserves the code", async () => {
    const update = { ...body("IGNORED", "Central Updated"), version: 1, timezone: "UTC" };
    delete update.code;
    const edited = await expect(`${locations}/${a}`, owner, 200, { method: "PATCH", body: update });
    assert.equal(edited.data.version, 2);
    await expect(`${locations}/${a}`, owner, 409, { method: "PATCH", body: update });
    await assign([a]);
    const archived = await expect(`${locations}/${a}/archive`, owner, 200, { body: { version: 2 } });
    assert.equal(archived.data.status, "archived");
    assert.deepEqual((await state()).warehouseIds, []);
    assert.equal((await list(staff, "?status=all")).total, 0);
    assert.equal((await list(ops, "?status=archived")).items[0].id, a);
    assert.equal((await list(owner)).items[0].id, b);
    await expect(`${locations}/${a}`, staff, 404);
    await expect(`${locations}/${a}/archive`, ops, 403, { body: { version: 3 } });
    await expect(`${locations}/${a}/archive`, owner, 409, { body: { version: 3 } });
    await assign([a], 404);
    await expect(locations, owner, 409, { body: body("WH-A", "Still reserved"), key: randomUUID() });
  });

  await context.test("ownership transfer moves warehouse administration to the current owner", async () => {
    const operations = (await expect(`${root}/members?role=operations_manager`, owner, 200)).data[0];
    await expect(`${root}/transfer-ownership`, owner, 200, { body: {
      membershipId: operations.id, reason: "Warehouse integration ownership handover", password: owner.password,
    } });
    await expect(locations, owner, 403);
    await expect(`${locations}/${b}/staff`, owner, 403);
    await expect(`${locations}/${b}/staff`, ops, 200);
    assert.equal((await list(ops, "?status=archived")).items[0].id, a);
    await expect(locations, ops, 201, { body: body("WH-NEW", "New owner's warehouse"), key: randomUUID() });
  });
});
