import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { request } from "node:http";
import { test } from "node:test";
import { connectTenantFixtureRuntime, withTenantFixtureMigrator } from "../../../packages/database/dist/tests/tenant-fixtures.js";
import { orgs, tenantHttpFixture } from "./f03-http-fixtures.mjs";

test("F05 product, variant and CSV security on guarded PostgreSQL", async (context) => {
  const fixture = tenantHttpFixture({ localAddress: "127.0.0.7" });
  const { call, register, invitationMail, origin } = fixture;
  const owner = await register("Product owner");
  const sales = await register("Product sales");
  const warehouse = await register("Product warehouse");
  const peer = await register("Other product owner");
  const workspace = async (actor, currency = "INR") => (await expect(orgs, actor, 201, { key: randomUUID(), body: {
    name: "Product workspace", slug: `p-${randomUUID()}`, currency, timezone: "UTC" } })).data;
  async function expect(path, actor, status, options = {}) {
    const response = await call(path, { cookie: actor?.cookie, ...options });
    assert.equal(response.status, status, `${options.method ?? (options.body ? "POST" : "GET")} ${path.split("?")[0]} [${response.result.error?.code ?? "ok"}]`);
    return response.result;
  }
  const a = await workspace(owner);
  const b = await workspace(peer);
  const root = `${orgs}/${a.id}`;
  const other = `${orgs}/${b.id}`;
  async function invite(actor, role) {
    await expect(`${root}/invitations`, owner, 201, { body: { email: actor.email, role } });
    const { token } = await invitationMail(actor.email);
    await expect("/api/v1/invitations/accept", actor, 200, { body: { token } });
  }
  await invite(sales, "sales_employee");
  await invite(warehouse, "warehouse_manager");
  const masterBody = { name: "Bottle", description: "", code: "BTL", dimension: "count", numerator: "1", denominator: "1" };
  const unit = (await expect(`${root}/units`, owner, 201, { body: masterBody })).data.id;
  const foreignUnit = (await expect(`${other}/units`, peer, 201, { body: masterBody })).data.id;
  const category = (await expect(`${root}/categories`, owner, 201, { body: { name: "Drinks", description: "", parentId: null } })).data.id;
  const brand = (await expect(`${root}/brands`, owner, 201, { body: { name: "Test brand", description: "" } })).data.id;
  const metadata = (name = "Product item") => ({ name, description: "Catalog description", categoryId: category, brandId: brand,
    hsn: "0123", batchTracking: true, expiryTracking: true });
  const variant = (sku, options = {}) => ({ sku, barcode: null, unitId: unit, packMultiple: "12", weightMg: "1250000",
    purchasePrice: null, sellingPrice: null, currency: null, attributes: { Size: "1 L" }, ...options });
  const body = (sku, options = {}, name) => ({ product: metadata(name), variant: variant(sku, options) });
  async function detail(id, actor = owner, status = 200) { return (await expect(`${root}/products/${id}`, actor, status)).data; }
  const create = (input, key = randomUUID()) => expect(`${root}/products`, owner, 201, { body: input, key });
  const editVariant = (id, data, status) => expect(`${root}/variants/${id}`, owner, status, { body: data, method: "PATCH" });
  const list = async (actor = owner, query = "") => (await expect(`${root}/products${query}`, actor, 200)).data;

  function raw(path, actor, bytes, contentType) {
    return new Promise((resolve, reject) => {
      const client = request(new URL(path, process.env.AUTH_TEST_API_ORIGIN), { method: "POST", localAddress: "127.0.0.7",
        headers: { Origin: origin, Cookie: actor.cookie, "Content-Type": contentType, "Content-Length": bytes.length }, signal: AbortSignal.timeout(30000),
      }, async (response) => {
        try { const parts = []; for await (const part of response) parts.push(part); resolve({ status: response.statusCode, body: Buffer.concat(parts), headers: response.headers }); }
        catch (error) { reject(error); }
      });
      client.on("error", reject); client.end(bytes);
    });
  }
  async function upload(csv, mapping, status = 200, actor = owner, currency) {
    const boundary = `fixture-${randomUUID()}`;
    const parts = [`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="test.csv"\r\nContent-Type: text/csv\r\n\r\n`, csv, "\r\n"];
    if (mapping) parts.push(`--${boundary}\r\nContent-Disposition: form-data; name="mapping"\r\n\r\n${JSON.stringify(mapping)}\r\n`);
    if (currency) parts.push(`--${boundary}\r\nContent-Disposition: form-data; name="currency"\r\n\r\n${currency}\r\n`);
    parts.push(`--${boundary}--\r\n`);
    const response = await raw(`${root}/imports`, actor, Buffer.concat(parts.map((part) => Buffer.from(part))), `multipart/form-data; boundary=${boundary}`);
    const result = JSON.parse(response.body);
    assert.equal(response.status, status, result.error?.code);
    return result.success ? result.data : result.error;
  }
  async function changeImportFixture(work) {
    await withTenantFixtureMigrator(async (db) => {
      await db.query("BEGIN");
      try {
        await db.query("SET LOCAL ROLE supplygrid_test_tenant_bootstrap");
        await db.query("SELECT set_config('app.organization_id',$1,true)", [a.id]);
        await work(db);
        await db.query("COMMIT");
      } catch (error) {
        await db.query("ROLLBACK");
        throw error;
      }
    });
  }
  const forceImportExpiry = (id) => changeImportFixture((db) => db.query(
    "UPDATE public.catalog_imports SET expires_at=clock_timestamp()-interval '1 second' WHERE organization_id=$1 AND id=$2", [a.id, id]));

  let main;
  await context.test("atomically creates products, rejects foreign and invalid values, and safely retries commands", async () => {
    await expect(`${root}/products`, sales, 403, { body: body("DENIED"), key: randomUUID() });
    await expect(`${root}/products`, owner, 422, { body: body("FOREIGN", { unitId: foreignUnit }), key: randomUUID() });
    assert.equal((await list(owner, "?search=FOREIGN")).skuCount, 0);
    assert.equal((await expect(root, owner, 200)).data.onboarding.catalog, false);
    for (const bad of [{ sellingPrice: "3.14159", currency: "INR" }, { weightMg: "9223372036854775808" }, { packMultiple: "1.5" }]) {
      await expect(`${root}/products`, owner, 400, { body: body("INVALID", bad), key: randomUUID() });
    }
    const key = randomUUID();
    const original = body(" sale-001 ", { barcode: "036000291452", purchasePrice: "13.1250", sellingPrice: "19.50", currency: "INR" }, "Shelf product");
    const race = await Promise.all([create(original, key), create(original, key)]);
    assert.deepEqual(race[0].data, race[1].data);
    main = race[0].data;
    assert.equal((await expect(`${root}/products`, owner, 409, { body: body("OTHER"), key })).error.code, "IDEMPOTENCY_KEY_CONFLICT");
    const competing = await Promise.all(["Racing A", "Racing B"].map((name) => call(`${root}/products`, { cookie: owner.cookie,
      body: body("RACE", {}, name), key: randomUUID() })));
    assert.deepEqual(competing.map((response) => response.status).sort(), [201, 409]);
    assert.equal(competing.find((response) => response.status === 409).result.error.code, "DUPLICATE_SKU");
    assert.equal((await list(owner, "?search=RACE")).productCount, 1);
    assert.equal((await expect(root, owner, 200)).data.onboarding.catalog, true);
  });

  await context.test("prices and historical identifiers are projected only within current authorized reads", async () => {
    const own = await detail(main.id);
    assert.equal(own.variants[0].purchasePrice, "13.125");
    assert.equal(own.variants[0].sellingPrice, "19.5");
    assert.equal(own.variants[0].barcode, "00036000291452");
    const seller = await detail(main.id, sales);
    assert.equal(seller.variants[0].sellingPrice, "19.5");
    assert.equal(Object.hasOwn(seller.variants[0], "purchasePrice"), false);
    const stock = (await expect(`${root}/variants/${main.variantId}`, warehouse, 200)).data;
    for (const field of ["purchasePrice", "sellingPrice", "currency"]) assert.equal(Object.hasOwn(stock, field), false);
    assert.equal((await list(sales, "?search=13.125")).skuCount, 0);
    await expect(`${root}/products?sort=purchasePrice`, sales, 400);
    await expect(`${other}/products/${main.id}`, peer, 404);
    const runtime = await connectTenantFixtureRuntime();
    try {
      for (const table of ["product_variants", "products", "product_barcodes", "catalog_imports"]) {
        await assert.rejects(runtime.query(`SELECT 1 FROM public.${table}`), { code: "42501" });
      }
    } finally { await runtime.end(); }
    const lookup = await expect(`${root}/products/barcode/036000291452`, sales, 200);
    assert.equal(lookup.data.variantId, main.variantId);
    assert.equal((await list(sales, "?search=036000291452")).skuCount, 1);
    await expect(`${root}/products/barcode/036000291453`, sales, 400);
    assert.equal((await expect(`${root}/products`, owner, 409, { body: body("BAR-DUP", { barcode: "00036000291452" }), key: randomUUID() })).error.code, "DUPLICATE_BARCODE");
  });

  await context.test("concurrent lifecycle transitions, permanent identifiers and referenced master protection", async () => {
    const original = await detail(main.id);
    const { sku: _, ...updated } = variant("SALE-001", { barcode: "INT-CORRECTED" });
    const currencyEdit = { method: "PATCH", body: { name: "Product workspace", currency: "USD", timezone: "UTC" } };
    await expect(`${root}/settings`, owner, 409, currencyEdit);
    const correction = { action: "edit", version: 1, productVersion: original.product.version, variant: updated };
    await editVariant(main.variantId, correction, 200);
    assert.equal((await editVariant(main.variantId, correction, 409)).error.code, "VERSION_CONFLICT");
    await expect(`${root}/products/barcode/036000291452`, owner, 404);
    assert.equal((await expect(`${root}/products`, owner, 409, { body: body("HIST-BAR", { barcode: "036000291452" }), key: randomUUID() })).error.code, "DUPLICATE_BARCODE");
    await expect(`${root}/settings`, owner, 409, currencyEdit);
    await expect(`${root}/units/${unit}`, owner, 409, { method: "PATCH", body: { name: "Bottle", description: "", dimension: "count", numerator: "2", denominator: "1", version: 1 } });
    await expect(`${root}/categories/${category}`, owner, 409, { method: "PATCH", body: { name: "Drinks", description: "", parentId: null, archived: true, version: 1 } });
    await expect(`${root}/brands/${brand}`, owner, 409, { method: "PATCH", body: { name: "Test brand", description: "", archived: true, version: 1 } });
    const fresh = await detail(main.id);
    await editVariant(main.variantId, { action: "archive", version: 2, productVersion: fresh.product.version, reason: "No replacement", replaceDefaultWith: null }, 409);
    const extra = (await expect(`${root}/products/${main.id}/variants`, owner, 201, { body: { productVersion: fresh.product.version, variant: variant("SALE-002") } })).data;
    const afterAdd = await detail(main.id);
    const archive = { action: "archive", version: 2, productVersion: afterAdd.product.version, reason: "Replace original pack", replaceDefaultWith: extra.variantId };
    const results = await Promise.all([1,2].map(() => call(`${root}/variants/${main.variantId}`, { cookie: owner.cookie, method: "PATCH", body: archive })));
    assert.deepEqual(results.map((response) => response.status).sort(), [200, 409]);
    const replaced = await detail(main.id);
    assert.equal(replaced.product.defaultVariantId, extra.variantId);
    assert.equal((await expect(`${root}/products/barcode/INT-CORRECTED`, owner, 200)).data.archived, true);
    await expect(`${root}/products/barcode/INT-CORRECTED`, sales, 404);
    await expect(`${root}/products/${main.id}/archive`, owner, 200, { body: { version: replaced.product.version, reason: "Discontinue product" } });
    await detail(main.id, sales, 404);
    assert.equal((await list(owner, "?status=archived&search=SALE")).skuCount, 2);
    assert.equal((await list(sales, "?status=archived&search=SALE")).skuCount, 0);
    assert.equal((await expect(`${root}/products`, owner, 409, { body: body("sale-001"), key: randomUUID() })).error.code, "DUPLICATE_SKU");
  });

  await context.test("first price and currency edit share the organization lock", async () => {
    const isolated = await workspace(owner);
    const path = `${orgs}/${isolated.id}`;
    const id = (await expect(`${path}/units`, owner, 201, { body: masterBody })).data.id;
    const input = { product: { ...metadata("Concurrent price"), categoryId: null, brandId: null },
      variant: variant("CURRENCY", { unitId: id, sellingPrice: "0", currency: "INR" }) };
    const [pricing, settings] = await Promise.all([
      call(`${path}/products`, { cookie: owner.cookie, body: input, key: randomUUID() }),
      call(`${path}/settings`, { cookie: owner.cookie, method: "PATCH", body: { name: "Changed currency", currency: "USD", timezone: "UTC" } }),
    ]);
    assert.ok(pricing.status === 201 && settings.status === 409 || pricing.status === 409 && settings.status === 200);
    const profile = (await expect(path, owner, 200)).data;
    assert.equal(profile.currency, pricing.status === 201 ? "INR" : "USD");
    if (pricing.status === 201) {
      const recorded = (await expect(`${path}/products/${pricing.result.data.id}`, owner, 200)).data;
      assert.equal(recorded.variants[0].sellingPrice, "0");
      assert.equal(recorded.variants[0].currency, "INR");
    }
  });

  await context.test("bounded CSV mapping, errors, confirm replay, stale previews and expiry", async () => {
    const mapping = { name: 0, sku: 1, unitCode: 2, description: 3 };
    const pricedFile = "name,sku,unit,sellingPrice\nPriced file,CSV-CURRENCY,BTL,0";
    const priceMapping = { name: 0, sku: 1, unitCode: 2, sellingPrice: 3 };
    assert.equal((await upload(pricedFile, priceMapping, 409, owner, "USD")).code, "CATALOG_CURRENCY_LOCKED");
    await upload(pricedFile, priceMapping, 400, owner, "!invalid");
    const pricedPreview = await upload(pricedFile, priceMapping, 200, owner, "INR");
    assert.equal((await expect(`${root}/imports/${pricedPreview.id}/confirm`, owner, 200, { method: "POST" })).data.imported, 1);
    const pricedRow = (await list(owner, "?search=CSV-CURRENCY")).items[0];
    const pricedDetail = await detail(pricedRow.productId);
    assert.equal(pricedDetail.variants[0].currency, "INR");
    assert.equal(pricedDetail.variants[0].sellingPrice, "0");
    const csv = 'name,sku,unit,description\r\n"Curry, powder",IM-001,BTL,"line one\nline two"\r\nRose,IM-002,BTL,yes';
    assert.equal((await upload(csv)).records, 2);
    await upload(csv, mapping, 403, sales);
    const duplicate = await upload("name,sku,unit,description\nOne,dupe,BTL,a\nTwo,DUPE,BTL,b", mapping);
    assert.deepEqual(duplicate.errors.map((issue) => issue.record), [2, 3]);
    assert.equal(duplicate.id, null);
    await upload("name,sku,unit,description\nOne,FIELD,BTL," + "Z".repeat(4097), mapping, 400);
    await upload(Buffer.from([0xff, 0xfe, 0x41]), mapping, 400);
    const pending = await upload(csv, mapping);
    assert.equal(pending.errors.length, 0);
    assert.equal((await list(owner, "?search=IM-001")).skuCount, 0);
    await expect(`${other}/imports/${pending.id}`, peer, 404);
    await expect(`${root}/imports/${pending.id}/confirm`, warehouse, 403, { method: "POST" });
    const url = `${root}/imports/${pending.id}/confirm`;
    const confirmed = await Promise.all([1,2].map(() => expect(url, owner, 200, { method: "POST" })));
    assert.deepEqual(confirmed.map(({ data }) => data), [{ id: pending.id, imported: 2 }, { id: pending.id, imported: 2 }]);
    const imported = (await list(owner, "?search=IM-001")).items[0];
    assert.equal((await detail(imported.productId)).product.description, "line one\nline two");
    await forceImportExpiry(pending.id);
    await expect(url, owner, 404, { method: "POST" });
    assert.equal((await list(owner, "?search=IM-001")).skuCount, 1);
    const stale = await upload("name,sku,unit,description\nOne,STALE-1,BTL,a\nTwo,STALE-2,BTL,b", mapping);
    await create(body("STALE-2"));
    assert.equal((await expect(`${root}/imports/${stale.id}/confirm`, owner, 409, { method: "POST" })).error.code, "CATALOG_PREVIEW_STALE");
    assert.equal((await list(owner, "?search=STALE-1")).skuCount, 0);
    const aPreview = await upload("name,sku,unit,description\nOne,QUOTA-1,BTL,a", mapping);
    await upload("name,sku,unit,description\nTwo,QUOTA-2,BTL,b", mapping);
    await upload("name,sku,unit,description\nThree,QUOTA-3,BTL,c", mapping, 429);
    await forceImportExpiry(aPreview.id);
    const recycled = await upload("name,sku,unit,description\nThree,QUOTA-3,BTL,c", mapping);
    assert.ok(recycled.id);
    await forceImportExpiry(recycled.id);
    const rollback = await upload("name,sku,unit,description\nRollback one,ROLLBACK-1,BTL,a\nRollback two,ROLLBACK-2,BTL,b", mapping);
    await changeImportFixture((db) => db.query(`WITH data AS (
      SELECT jsonb_set(payload,'{1,input,product,description}',to_jsonb(repeat('X',1001))) AS payload,sample
      FROM public.catalog_imports WHERE organization_id=$1 AND id=$2
      ) UPDATE public.catalog_imports i SET payload=data.payload,size_bytes=octet_length(data.payload::text)+octet_length(data.sample::text)
      FROM data WHERE i.organization_id=$1 AND i.id=$2`, [a.id, rollback.id]));
    await expect(`${root}/imports/${rollback.id}/confirm`, owner, 422, { method: "POST" });
    assert.equal((await list(owner, "?search=ROLLBACK-")).skuCount, 0);
    await forceImportExpiry(rollback.id);
  });

  await context.test("stable pagination and authorized formula-safe export", async () => {
    for (let index = 0; index < 52; index++) {
      await create(body(`PAGED-${String(index).padStart(2, "0")}`, {}, "Paged name"));
    }
    const query = "?search=Paged%20name";
    const first = await list(owner, query);
    const second = await list(owner, `${query}&cursor=${encodeURIComponent(first.nextCursor)}`);
    assert.equal(first.skuCount, 52);
    assert.equal(first.productCount, 52);
    assert.equal(new Set([...first.items, ...second.items].map(({ id }) => id)).size, 52);
    await create(body("FORMULA", { purchasePrice: "81.25", sellingPrice: "82", currency: "INR" }, '=IF(1,"quoted",0)'));
    const exportRequest = (actor, includePurchasePrice) => raw(`${root}/exports`, actor,
      Buffer.from(JSON.stringify({ filters: { search: "FORMULA" }, includePurchasePrice })), "application/json");
    assert.equal((await exportRequest(sales, false)).status, 403);
    const basic = await exportRequest(owner, false);
    assert.equal(basic.status, 200);
    assert.match(basic.headers["content-type"], /^text\/csv/);
    assert.match(basic.body.toString(), /"'=IF\(1,""quoted"",0\)"/);
    assert.doesNotMatch(basic.body.toString(), /81\.25|Purchase price/);
    assert.match((await exportRequest(owner, true)).body.toString(), /81\.25/);
  });

  await context.test("processes the approved 1,000-record synchronous limit atomically", async () => {
    const rows = Array.from({ length: 1000 }, (_, index) => `Fixture batch ${index},BOUND-${index},BTL`);
    const draft = await upload(["name,sku,unit", ...rows].join("\n"), { name: 0, sku: 1, unitCode: 2 });
    assert.equal(draft.records, 1000);
    assert.equal(draft.sample.length, 30);
    assert.equal((await expect(`${root}/imports/${draft.id}/confirm`, owner, 200, { method: "POST" })).data.imported, 1000);
    assert.equal((await list(owner, "?search=BOUND-")).skuCount, 1000);
  });

  await context.test("confirmation rechecks authorization and hides other actors' previews", async () => {
    const draft = await upload("name,sku,unit\nTransfer check,TRANSFER-CHECK,BTL", { name: 0, sku: 1, unitCode: 2 });
    const eligible = (await expect(`${root}/settings`, owner, 200)).data.eligibleOwners;
    const recipient = eligible.find((entry) => entry.email === sales.email);
    assert.ok(recipient);
    await expect(`${root}/transfer-ownership`, owner, 200, { body: { membershipId: recipient.id, password: owner.password, reason: "Verification fixture" } });
    await expect(`${root}/imports/${draft.id}/confirm`, owner, 403, { method: "POST" });
    await expect(`${root}/imports/${draft.id}/confirm`, sales, 404, { method: "POST" });
    assert.equal((await list(sales, "?search=TRANSFER-CHECK")).skuCount, 0);
  });
});
