import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { request } from "node:http";
import { orgs, tenantHttpFixture } from "./f03-http-fixtures.mjs";

export async function inventoryHttpFixture(localAddress = "127.0.0.9") {
  const { call, register, invitationMail, origin } = tenantHttpFixture({ localAddress });
  const owner = await register("Inventory owner");
  const ops = await register("Inventory approver");
  const staff = await register("Inventory counter");
  const sales = await register("Availability viewer");
  async function expect(path, actor, status, options = {}) {
    const response = await call(path, { cookie: actor?.cookie, ...options });
    assert.equal(response.status, status, `${options.method ?? (options.body ? "POST" : "GET")} ${path.split("?")[0]} [${response.result.error?.code ?? "ok"}]`);
    return response.result.success ? response.result.data : response.result.error;
  }
  const workspace = (actor) => expect(orgs, actor, 201, { key: randomUUID(), body: {
    name: "Inventory workspace", slug: `f07-${randomUUID()}`, currency: "INR", timezone: "Asia/Kolkata",
  } });
  const org = await workspace(owner);
  const root = `${orgs}/${org.id}`;
  const inventory = root + "/inventory";
  const warehouse = (code) => expect(root + "/warehouses", owner, 201, { key: randomUUID(), body: {
    code, name: code === "CENTRAL" ? "Central inventory warehouse" : "North inventory warehouse",
    address: { line1: "15 River Road", locality: "Indore", country: "IN" },
  } });
  const central = await warehouse("CENTRAL");
  const north = await warehouse("NORTH");
  const unit = await expect(root + "/units", owner, 201, { body: {
    code: "PCS", name: "Piece", description: "", dimension: "count", numerator: "1", denominator: "1",
  } });
  const product = (sku, extra = {}) => expect(root + "/products", owner, 201, { key: randomUUID(), body: {
    product: { name: sku, description: "", categoryId: null, brandId: null, hsn: null,
      batchTracking: false, expiryTracking: false, ...extra },
    variant: { sku, barcode: null, unitId: unit.id, packMultiple: "5", weightMg: null, attributes: {},
      currency: null, purchasePrice: null, sellingPrice: null },
  } });
  const move = (actor, route, status, body, key = randomUUID(), method = "POST") =>
    expect(`${inventory}/${route}`, actor, status, { body, key, method });
  async function invite(actor, role) {
    await expect(root + "/invitations", owner, 201, { body: { email: actor.email, role } });
    await expect("/api/v1/invitations/accept", actor, 200, { body: { token: (await invitationMail(actor.email)).token } });
    return (await expect(`${root}/members?role=${role}`, owner, 200)).find((member) => member.email === actor.email)?.id;
  }
  const opsId = await invite(ops, "operations_manager");
  const staffId = await invite(staff, "inventory_staff");
  const salesId = await invite(sales, "sales_employee");
  assert.ok(opsId && staffId && salesId);
  async function assign(member, locations) {
    const path = `${root}/members/${member}/warehouses`;
    const revision = (await expect(path, owner, 200)).revision;
    await expect(path, owner, 200, { method: "PUT", body: { revision, warehouseIds: locations } });
  }
  await assign(staffId, [central.id]);
  await assign(salesId, [central.id]);
  const opening = (stock, warehouseId = central.id, line = {}) => ({
    confirmed: true, source: "Verified baseline", reason: "Count before SupplyGrid",
    line: { variantId: stock.variantId, warehouseId, basis: "base", accepted: "480", quarantined: "20",
      unitCost: "2.00", currency: "INR", ...line },
  });
  async function upload(csv, mapping, status = 200, actor = owner, warehouseId = central.id) {
    const boundary = `fixture-${randomUUID()}`;
    const part = (name, value) => `--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`;
    const form = [`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="stock.csv"\r\nContent-Type: text/csv\r\n\r\n${csv}\r\n`];
    if (mapping) form.push(part("mapping", JSON.stringify(mapping)), part("warehouseId", warehouseId),
      part("source", "CSV count"), part("reason", "Approved opening import"), part("currency", "INR"));
    form.push(`--${boundary}--\r\n`);
    const bytes = Buffer.from(form.join(""));
    const output = await new Promise((resolve, reject) => {
      const client = request(new URL(inventory + "/opening-stock/imports", process.env.AUTH_TEST_API_ORIGIN), {
        method: "POST", localAddress, headers: { Origin: origin, Cookie: actor.cookie, "Content-Length": bytes.length,
          "Content-Type": `multipart/form-data; boundary=${boundary}` }, signal: AbortSignal.timeout(15000),
      }, async (response) => {
        try {
          const chunks = [];
          for await (const chunk of response) chunks.push(chunk);
          resolve({ status: response.statusCode, result: JSON.parse(Buffer.concat(chunks).toString("utf8")) });
        } catch (error) { reject(error); }
      });
      client.on("error", reject); client.end(bytes);
    });
    assert.equal(output.status, status, output.result.error?.code);
    return output.result.success ? output.result.data : output.result.error;
  }
  return { owner, ops, staff, sales, opsId, staffId, salesId, org, root, inventory, central, north, product,
    expect, move, opening, upload, assign, origin, register, workspace };
}
