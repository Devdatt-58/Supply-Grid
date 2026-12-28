import assert from "node:assert/strict";
import { test } from "node:test";
import { connectTenantFixtureRuntime } from "./tenant-fixtures.js";
import { fixtureMember, fixtureVariant, fixtureWorkspace, mappingTerms, supplierProfile, supplierRead, supplierWrite } from "./supplier-fixtures.js";

type Page = { items: Record<string, unknown>[]; nextCursor: string | null };

test("F08 supplier records through restricted PostgreSQL entry points", { skip: process.env.SUPPLYGRID_F02_SPIKE === "yes" }, async (context) => {
  const client = await connectTenantFixtureRuntime();
  const peer = await connectTenantFixtureRuntime();
  try {
    const owner = await fixtureWorkspace(client);
    const other = await fixtureWorkspace(peer);
    const employee = await fixtureMember(client, owner, "inventory_staff");
    const catalog = await fixtureVariant(client, owner, "SUPPLY-ONE");
    const foreign = await fixtureVariant(peer, other, "SUPPLY-OTHER");
    let id: string;
    let mappingId: string;

    await context.test("isolated supplier profile, search, financial fields and write privilege", async () => {
      id = (await supplierWrite(client, owner, "create", null, supplierProfile)).id;
      const profile = await supplierRead<Record<string, unknown>>(client, owner, "detail", id);
      assert.equal(profile.paymentTerms, supplierProfile.paymentTerms);
      assert.equal((await supplierRead<Page>(client, owner, "list", null, { search: "river" })).items[0]?.id, id);
      assert.deepEqual((await supplierRead<Page>(peer, other, "list", null)).items, []);
      await assert.rejects(supplierRead(peer, other, "detail", id), { code: "SG404" });
      await assert.rejects(supplierRead(client, employee, "list", null), { code: "SG403" });
      await assert.rejects(supplierWrite(client, employee, "edit", id, { ...supplierProfile, version: 1 }), { code: "SG403" });
      for (const table of ["suppliers", "supplier_products", "supplier_price_history"]) {
        await assert.rejects(client.query(`SELECT 1 FROM public.${table}`), { code: "42501" });
      }
    });

    await context.test("valid catalog and currency, unique mapping, exact quantities and prices", async () => {
      await assert.rejects(supplierWrite(client, owner, "map", id, { ...mappingTerms, variantId: foreign.variantId }), { code: "SG404" });
      for (const invalid of [{ currency: "USD" }, { unitPrice: "-1" }, { minimum: "0" }, { multiple: "1.1" }]) {
        await assert.rejects(supplierWrite(client, owner, "map", id,
          { ...mappingTerms, variantId: catalog.variantId, ...invalid }), { code: "SG422" });
      }
      mappingId = (await supplierWrite(client, owner, "map", id, { ...mappingTerms, variantId: catalog.variantId })).id;
      await assert.rejects(supplierWrite(client, owner, "map", id, { ...mappingTerms, variantId: catalog.variantId }), { code: "23505" });
      const [mapping] = (await supplierRead<Page>(client, owner, "products", id)).items;
      assert.deepEqual([mapping?.id, mapping?.unitPrice, mapping?.minimum, mapping?.eligible], [mappingId, "2.1234", "5", true]);
    });

    await context.test("single winner for concurrent price edits, append-only price changes and supplier archive", async () => {
      const changes = await Promise.allSettled([
        supplierWrite(client, owner, "terms", mappingId, { ...mappingTerms, version: 1, unitPrice: "2.0001" }),
        supplierWrite(peer, owner, "terms", mappingId, { ...mappingTerms, version: 1, unitPrice: "2.0002" }),
      ]);
      assert.equal(changes.filter(({ status }) => status === "fulfilled").length, 1);
      const losing = changes.find((change) => change.status === "rejected");
      assert.equal((losing?.reason as { code: string }).code, "SG412");
      const prices = (await supplierRead<Page>(client, owner, "prices", id)).items;
      assert.deepEqual(prices.map((price) => price.version).sort(), [1, 2]);
      assert.equal(prices.find((price) => price.version === 1)?.unitPrice, "2.1234");
      await supplierWrite(client, owner, "archive", id, { version: 1 });
      assert.equal((await supplierRead<Page>(client, owner, "products", id)).items[0]?.eligible, false);
      await assert.rejects(supplierWrite(client, owner, "map", id, { ...mappingTerms, variantId: catalog.variantId }), { code: "SG409" });
      assert.equal((await supplierRead<Page>(client, owner, "prices", id)).items.length, 2);
    });
  } finally {
    await Promise.all([client.end(), peer.end()]);
  }
});
