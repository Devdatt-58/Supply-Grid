import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { readFile, rename, unlink, writeFile } from "node:fs/promises";
import { test } from "node:test";
import { permissionSchema } from "@supplygrid/contracts";
import { linkTenantFixtureMember, withTenantFixtureMigrator } from "../../../packages/database/dist/tests/tenant-fixtures.js";
import { orgs, tenantHttpFixture } from "./f03-http-fixtures.mjs";

const acceptPath = "/api/v1/invitations/accept";

function fixtureChange(update, args) {
  return withTenantFixtureMigrator(async (client) => {
    await client.query("BEGIN");
    try {
      await client.query("SET LOCAL ROLE supplygrid_test_tenant_bootstrap");
      await client.query(update, args);
      await client.query("COMMIT");
    } catch {
      await client.query("ROLLBACK");
      throw new Error("Isolated fixture update failed.");
    }
  });
}

test("F04 employee authorization and invitation HTTP integration", async (context) => {
  const { call, register, invitationMail } = tenantHttpFixture({ localAddress: "127.0.0.3" });
  const alternate = tenantHttpFixture({ localAddress: "127.0.0.4" });
  const owner = await register("F04 owner");
  const otherOwner = await register("F04 other owner");
  const operations = await register("F04 operations");
  const warehouse = await register("F04 warehouse");
  const procurement = await register("F04 procurement");
  const sales = await register("F04 sales");
  const staff = await alternate.register("F04 inventory staff");
  const outsider = await alternate.register("F04 nonmember");
  const unverified = await alternate.register("F04 unverified", { verified: false });
  const accounts = [
    [operations, "operations_manager"], [warehouse, "warehouse_manager"], [procurement, "procurement_manager"],
    [sales, "sales_employee"], [staff, "inventory_staff"],
  ];
  const roleMembers = new Map();
  const tokens = new Set();
  const rolePermissions = (role) => [
    ...({
      operations_manager: ["inventory:adjust:approve", "inventory:read", "purchase:read", "purchase:approve", "customer:read", "sales:create", "sales:read", "sales:dispatch", "sales:exception:approve", "transfer:read", "transfer:create", "transfer:approve"],
      warehouse_manager: ["inventory:adjust:approve", "inventory:adjust:request", "inventory:read", "purchase:receive", "sales:fulfill", "sales:dispatch", "transfer:read", "transfer:create", "transfer:dispatch", "transfer:receive"],
      procurement_manager: ["inventory:availability:read", "supplier:read", "supplier:write", "purchase:read",
        "purchase:create", "purchase:submit", "purchase:cost:read", "transfer:read"],
      sales_employee: ["inventory:availability:read", "customer:read", "sales:create", "sales:read"],
      inventory_staff: ["inventory:adjust:request", "inventory:count", "inventory:read", "purchase:receive", "sales:fulfill", "transfer:read"],
    })[role],
    ...(role === "operations_manager" ? ["member:read"] : []), "product:read",
    ...(["operations_manager", "sales_employee"].includes(role) ? ["product:sell-price:read"] : []),
    ...(["operations_manager", "procurement_manager"].includes(role) ? ["forecast:read"] : []),
    ...(role === "operations_manager" ? ["recommendation:approve"] : []),
    ...(role === "procurement_manager" ? ["recommendation:draft", "analytics:procurement:read"] : []),
    "warehouse:read", "recommendation:read",
  ].sort();

  async function expect(path, account, status, options = {}) {
    const response = await call(path, { cookie: account?.cookie, ...options });
    assert.equal(response.status, status, `${options.method ?? (options.body ? "POST" : "GET")} ${path.split("?")[0]} (${response.result.error?.code ?? "success"})`);
    return response.result;
  }
  async function workspace(account) {
    return (await expect(orgs, account, 201, {
      body: { name: "F04 fixture workspace", slug: `rbac-${randomUUID()}`, currency: "INR", timezone: "Asia/Kolkata" },
      key: randomUUID(),
    })).data;
  }
  async function invitation(path, account, email, role) {
    const result = await expect(path + "/invitations", account, 201, { body: { email: ` ${email.toUpperCase()} `, role } });
    assert.equal(result.data.delivery, "outbox_written");
    assert.equal(result.data.email, email);
    assert.deepEqual(Object.keys(result.data).sort(), ["createdAt", "delivery", "email", "expiresAt", "id", "issuedAt", "role", "status"]);
    const { token, url } = await invitationMail(email, tokens);
    assert.equal(url.pathname, "/organizations/accept-invitation");
    assert.equal(url.search, "");
    tokens.add(token);
    return { token, id: result.data.id };
  }

  const a = await workspace(owner);
  const b = await workspace(otherOwner);
  const path = orgs + "/" + a.id;
  const other = orgs + "/" + b.id;
  const shared = await linkTenantFixtureMember(b.id, operations.id);

  await context.test("seeds seven roles atomically and keeps future capabilities inactive", async () => {
    const roles = (await expect(path + "/roles", owner, 200)).data;
    const catalog = (await expect(path + "/permissions", owner, 200)).data;
    const active = new Set(catalog.filter((item) => item.active).map((item) => item.key));
    assert.deepEqual([...active].sort(), [...permissionSchema.options].sort());
    assert.equal(roles.length, 7);
    assert.equal(roles.find((entry) => entry.key === "delivery_personnel").active, false);
    assert.equal(catalog.find((entry) => entry.key === "delivery:assigned:read").active, false);
    assert.deepEqual(roles.find((entry) => entry.key === "owner").permissions.filter((key) => active.has(key)).sort(), [...permissionSchema.options].sort());
    for (const [, key] of accounts) {
      assert.deepEqual(roles.find((entry) => entry.key === key).permissions.filter((value) => active.has(value)),
        rolePermissions(key));
    }
    const second = (await expect(other + "/roles", otherOwner, 200)).data;
    assert.deepEqual(second, roles);
    await expect(path + "/members", null, 401);
    await expect(path + "/members", outsider, 404);
    await expect(path + "/invitations", owner, 400, { body: { email: outsider.email, role: "owner" } });
  });

  await context.test("verified invite consume is atomic and every business role gets its exact active permissions", async () => {
    for (const [account, role] of accounts) {
      const { token } = await invitation(path, owner, account.email, role);
      await expect(acceptPath, outsider, 404, { body: { token } });
      const outcomes = await Promise.all([call(acceptPath, { cookie: account.cookie, body: { token }, requestId: token }),
        call(acceptPath, { cookie: account.cookie, body: { token } })]);
      assert.deepEqual(outcomes.map(({ status }) => status).sort(), [200, 404]);
      assert.equal(outcomes.some(({ result }) => result.requestId === token), false);
      const profile = (await expect(path, account, 200)).data;
      assert.deepEqual(profile.permissions, rolePermissions(role));
      const rows = (await expect(path, owner, 200)).data;
      assert.equal(rows.onboarding.employees, true);
      const member = (await expect(path + "/members?search=" + encodeURIComponent(account.email), owner, 200)).data;
      assert.equal(member.length, 1);
      assert.deepEqual(member[0].roles, [role]);
      roleMembers.set(role, member[0].id);
    }
  });

  await context.test("enforces field projection, direct API denials and cross-tenant object boundaries", async () => {
    const member = roleMembers.get("operations_manager");
    assert.ok(member);
    const page = await expect(path + "/members?limit=1", owner, 200);
    assert.equal(page.pagination.hasMore, true);
    assert.equal((await expect(path + "/members?after=" + page.pagination.nextCursor, owner, 200)).data
      .some((row) => row.id === page.data[0].id), false);
    const visible = (await expect(path + "/members/" + member, operations, 200)).data;
    assert.deepEqual(Object.keys(visible).sort(), ["id", "name", "roles"]);
    assert.deepEqual((await expect(path + "/members?search=" + encodeURIComponent(owner.email), operations, 200)).data, []);
    await expect(path + "/members?sort=email", operations, 400);
    await expect(path + "/members/" + shared, owner, 404);
    await expect(other + "/members/" + member, otherOwner, 404);
    await expect(path + "/members/" + shared + "/roles", owner, 404, { method: "PATCH", body: { roles: ["sales_employee"] } });
    await expect(path + "/members/" + member + "/roles", operations, 403, { method: "PATCH", body: { roles: ["sales_employee"] } });
    await expect(path + "/members/" + member, operations, 403, { method: "DELETE" });
    await expect(path + "/members", sales, 403);
    const ownerMember = (await expect(path + "/members?role=owner", owner, 200)).data[0];
    await expect(path + "/members/" + ownerMember.id, owner, 403, { method: "DELETE" });
    await expect(path + "/members/" + ownerMember.id + "/roles", owner, 403, { method: "PATCH", body: { roles: [] } });
    await expect(path + "/members/" + member + "/roles", owner, 400, { method: "PATCH", body: { roles: ["delivery_personnel"] } });
    for (const route of ["/invitations", "/roles", "/permissions", "/audit-logs"]) await expect(path + route, operations, 403);
    await expect(path + "/invitations", operations, 403, { body: { email: outsider.email, role: "sales_employee" } });
  });

  await context.test("role replacement is fresh, deactivation is tenant-local, and reinvitation discards historical grants", async () => {
    const id = roleMembers.get("operations_manager");
    await expect(path + "/members/" + id + "/roles", owner, 200, { method: "PATCH", body: { roles: ["operations_manager", "inventory_staff"] } });
    const combinedPermissions = [...new Set([...rolePermissions("operations_manager"), ...rolePermissions("inventory_staff")])].sort();
    assert.deepEqual((await expect(path, operations, 200)).data.permissions, combinedPermissions);
    await expect(path + "/members/" + id + "/roles", owner, 200, { method: "PATCH", body: { roles: ["inventory_staff"] } });
    await expect(path + "/members", operations, 403);
    await expect(path + "/members/" + id, owner, 200, { method: "DELETE" });
    await expect(path, operations, 404);
    await expect(other, operations, 200);
    const prior = await invitationMail(operations.email);
    const issued = await expect(path + "/invitations", owner, 201, { body: { email: operations.email, role: "sales_employee" } });
    assert.equal(issued.data.status, "pending");
    const { token } = await invitationMail(operations.email, prior.token);
    tokens.add(token);
    await expect(acceptPath, operations, 200, { body: { token } });
    const active = (await expect(path + "/members/" + id, owner, 200)).data;
    assert.deepEqual(active.roles, ["sales_employee"]);
    assert.equal(active.status, "active");
    const relevant = (await expect(path + "/audit-logs?member=" + id, owner, 200)).data;
    assert.ok(relevant.some((entry) => entry.action === "member.deactivated"));
    assert.ok(relevant.some((entry) => entry.action === "member.reinvited"));
    assert.ok(relevant.some((entry) => entry.action === "member.roles_changed"));
    assert.equal(JSON.stringify(relevant).includes(operations.email), false);
  });

  await context.test("resend rotates tokens, cooldown serializes, and expiry and revocation prevent acceptance", async () => {
    const issued = await invitation(path, owner, outsider.email, "warehouse_manager");
    const uri = path + "/invitations/" + issued.id;
    await expect(uri + "/resend", operations, 403, { method: "POST" });
    await expect(uri, operations, 403, { method: "DELETE" });
    await expect(uri + "/resend", owner, 429, { method: "POST" });
    await expect(other + "/invitations/" + issued.id, otherOwner, 404, { method: "DELETE" });
    await fixtureChange(`UPDATE public.invitations SET created_at=clock_timestamp()-interval '73 hours',
      issued_at=clock_timestamp()-interval '73 hours' + interval '1 second',
      expires_at=clock_timestamp()-interval '1 hour' WHERE id=$1`, [issued.id]);
    await expect(acceptPath, outsider, 404, { body: { token: issued.token } });
    assert.ok((await expect(path + "/invitations?status=expired", owner, 200)).data.some((entry) => entry.id === issued.id));
    const [first, second] = await Promise.all([call(uri + "/resend", { cookie: owner.cookie, method: "POST" }),
      call(uri + "/resend", { cookie: owner.cookie, method: "POST" })]);
    assert.deepEqual([first.status, second.status].sort(), [200, 429]);
    const { token } = await invitationMail(outsider.email, issued.token);
    tokens.add(token);
    await expect(acceptPath, outsider, 404, { body: { token: issued.token } });
    await expect(uri, owner, 200, { method: "DELETE" });
    await expect(acceptPath, outsider, 404, { body: { token } });
    await expect(uri + "/resend", owner, 404, { method: "POST" });
  });

  await context.test("a local delivery failure leaves a durable invitation with truthful status", async () => {
    const email = `delivery-${randomUUID()}@example.invalid`;
    const outbox = process.env.AUTH_TEST_OUTBOX;
    const held = outbox + ".f04-held-" + randomUUID();
    await rename(outbox, held);
    let fileCreated = false;
    try {
      await writeFile(outbox, "Isolated outbox failure fixture.", { flag: "wx" });
      fileCreated = true;
      const issued = (await expect(path + "/invitations", owner, 201, { body: { email, role: "inventory_staff" } })).data;
      assert.equal(issued.delivery, "failed");
      const pending = (await expect(path + "/invitations?status=pending", owner, 200)).data;
      assert.ok(pending.some((entry) => entry.id === issued.id && entry.delivery === "failed"));
    } finally {
      if (fileCreated) await unlink(outbox);
      await rename(held, outbox);
    }
  });

  await context.test("ownership transfer permanently revokes outstanding invites across restoration of ownership", async () => {
    const unverifiedInvite = await invitation(path, owner, unverified.email, "sales_employee");
    await expect(acceptPath, unverified, 404, { body: { token: unverifiedInvite.token } });
    const issued = await invitation(path, owner, outsider.email, "sales_employee");
    const [original] = (await expect(path + "/members?role=owner", owner, 200)).data;
    const successor = roleMembers.get("warehouse_manager");
    await expect(path + "/transfer-ownership", owner, 200, {
      body: { membershipId: successor, reason: "Fixture transfer", password: owner.password },
    });
    await expect(path + "/invitations", owner, 403);
    await expect(path + "/transfer-ownership", warehouse, 200, {
      body: { membershipId: original.id, reason: "Fixture return", password: warehouse.password },
    });
    const list = (await expect(path + "/invitations?status=revoked", owner, 200)).data;
    assert.ok(list.some((entry) => entry.id === issued.id));
    await expect(path + "/invitations/" + issued.id + "/resend", owner, 404, { method: "POST" });
    await expect(acceptPath, outsider, 404, { body: { token: issued.token } });
    assert.equal((await expect(path + "/members?role=owner", owner, 200)).data.length, 1);
  });

  await context.test("revoke and accept serialize, archived tenants reject new acceptance, and secrets stay out of logs", async () => {
    const issued = await invitation(other, otherOwner, outsider.email, "sales_employee");
    const [joined, revoked] = await Promise.all([
      call(acceptPath, { cookie: outsider.cookie, body: { token: issued.token } }),
      call(other + "/invitations/" + issued.id, { cookie: otherOwner.cookie, method: "DELETE" }),
    ]);
    assert.deepEqual([joined.status, revoked.status].sort(), [200, 404]);
    await expect(acceptPath, outsider, 404, { body: { token: issued.token } });
    const another = await invitation(other, otherOwner, staff.email, "sales_employee");
    await expect(other + "/archive", otherOwner, 200, {
      body: { workspaceName: "F04 fixture workspace", reason: "Fixture archive", password: otherOwner.password },
    });
    await expect(acceptPath, staff, 404, { body: { token: another.token } });
    const log = await readFile(process.env.AUTH_TEST_LOG_FILE, "utf8");
    assert.ok([...tokens].every((token) => !log.includes(token)));
    const hashes = [...tokens].map((token) => createHash("sha256").update(token).digest("hex"));
    await withTenantFixtureMigrator(async (client) => {
      await client.query("BEGIN READ ONLY");
      try {
        await client.query("SET LOCAL ROLE supplygrid_test_tenant_bootstrap");
        const result = await client.query(`SELECT EXISTS(SELECT FROM public.audit_logs
          WHERE organization_id = ANY($1::uuid[])
            AND encode(sha256(convert_to(request_id, 'UTF8')), 'hex') = ANY($2::text[])) AS leaked`, [[a.id, b.id], hashes]);
        assert.equal(result.rows[0].leaked, false);
      } finally {
        await client.query("ROLLBACK");
      }
    });
  });
});
