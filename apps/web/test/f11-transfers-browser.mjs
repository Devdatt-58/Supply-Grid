import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { inventoryHttpFixture } from "../../api/test/f07-http-fixtures.mjs";

test("F11 production browser posts partial receipts and closes a separately reconciled loss", async () => {
  const f = await inventoryHttpFixture("127.0.0.19");
  const sku = await f.product("TRANSFER-BROWSER");
  await f.move(f.owner, "opening-stock", 201, f.opening(sku, f.central.id, { accepted: "800", quarantined: "0" }));
  await f.move(f.owner, "opening-stock", 201, f.opening(sku, f.north.id, { accepted: "50", quarantined: "0" }));
  await f.expect(`${f.root}/transfer-approval-grants`, f.owner, 200, { method: "PUT", key: randomUUID(), body: {
    sourceWarehouseId: f.central.id, destinationWarehouseId: f.north.id, membershipId: f.opsId, action: "approve", maximum: "1000",
  } });
  const { AUTH_TEST_PLAYWRIGHT_MODULE: module, AUTH_TEST_BROWSER_EXECUTABLE: executablePath } = process.env;
  assert.ok(module && executablePath);
  const { chromium } = await import(pathToFileURL(module).href);
  const browser = await chromium.launch({ executablePath, headless: true, args: ["--disable-background-networking"] });
  const owner = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const operations = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const errors = [];
  for (const page of [owner, operations]) page.on("pageerror", (error) => errors.push(error.message));
  const field = (page, name) => page.getByLabel(name, { exact: true });
  const button = (page, name) => page.getByRole("button", { name, exact: true });
  const link = (page, name) => page.getByRole("link", { name, exact: true });
  async function login(page, actor) {
    await page.goto(new URL("/login", f.origin).href);
    await field(page, "Email").fill(actor.email);
    await field(page, "Password").fill(actor.password);
    await button(page, "Sign in").click();
    await page.getByRole("heading", { name: "Choose your workspace" }).waitFor();
  }
  async function execute(page, action, input = {}) {
    await link(page, action).click();
    await field(page, "Reason").fill("Verified by the transfer operator");
    if (input.reference) await field(page, "Document reference").fill(input.reference);
    if (input.accepted) await field(page, "Accepted for lot 1").fill(input.accepted);
    await button(page, action).click();
    await page.getByRole("heading", { name: "Stock transfer", exact: true }).waitFor();
  }
  try {
    await login(owner, f.owner);
    await owner.goto(new URL(`/${f.org.slug}/transfers/new`, f.origin).href);
    await field(owner, "Source warehouse").selectOption(f.central.id);
    await field(owner, "Destination warehouse").selectOption(f.north.id);
    await field(owner, "SKU for line 1").selectOption(sku.variantId);
    await field(owner, "Quantity for line 1").fill("300");
    await field(owner, "Transfer reason").fill("Restock the north warehouse");
    await button(owner, "Request transfer").click();
    await owner.getByRole("heading", { name: /^TR-/ }).waitFor();
    const detailUrl = owner.url();
    const id = detailUrl.split("/").at(-1);
    await login(operations, f.ops);
    await operations.goto(detailUrl);
    await execute(operations, "Approve and reserve");
    await owner.goto(detailUrl);
    await execute(owner, "Dispatch transfer", { reference: "BROWSER-SHIP" });
    await execute(owner, "Receive transfer", { reference: "BROWSER-R1", accepted: "200" });
    await owner.getByRole("table", { name: "Destination receipts" }).getByText("BROWSER-R1").waitFor();
    await execute(owner, "Receive transfer", { reference: "BROWSER-R2", accepted: "100" });
    await execute(owner, "Close transfer");
    assert.equal((await f.expect(`${f.root}/transfers/${id}`, f.owner, 200)).status, "closed");
    const endpoints = { sourceWarehouseId: f.central.id, destinationWarehouseId: f.north.id };
    const reason = "Verified transit exception for browser reconciliation";
    await f.expect(`${f.root}/transfer-approval-grants`, f.owner, 200, { method: "PUT", key: randomUUID(), body: {
      ...endpoints, membershipId: f.opsId, action: "loss", maximum: "1000",
    } });
    const missing = await f.expect(`${f.root}/transfers`, f.owner, 201, { key: randomUUID(), body: {
      ...endpoints, reason, lines: [{ variantId: sku.variantId, quantity: "30" }],
    } });
    const missingApi = `${f.root}/transfers/${missing.id}`;
    const missingUrl = new URL(`/${f.org.slug}/transfers/${missing.id}`, f.origin).href;
    await f.expect(`${missingApi}/approve`, f.ops, 200, { key: randomUUID(), body: { version: 1, reason } });
    await f.expect(`${missingApi}/dispatch`, f.owner, 200, { key: randomUUID(), body: { version: 2, reason, reference: "BROWSER-LOSS-SHIP" } });
    const transit = await f.expect(missingApi, f.owner, 200);
    await owner.goto(missingUrl);
    await link(owner, "Report transit loss").click();
    await field(owner, "Transit lot").selectOption(transit.lots[0].id);
    await field(owner, "Document reference").fill("BROWSER-LOSS");
    await field(owner, "Missing quantity").fill("30");
    await field(owner, "Loss evidence").fill("Signed carrier count records 30 missing units");
    await field(owner, "Reason").fill("Destination received no units from the dispatch");
    await button(owner, "Report transit loss").click();
    await owner.getByText("BROWSER-LOSS · 30 base units · requested", { exact: true }).waitFor();
    await operations.goto(missingUrl);
    await execute(operations, "Confirm transit loss");
    await owner.goto(missingUrl);
    await execute(owner, "Close transfer");
    const resolved = await f.expect(missingApi, f.owner, 200);
    assert.equal(resolved.status, "closed");
    assert.deepEqual([resolved.lots[0].outstanding, resolved.lots[0].lost], ["0", "30"]);
    await field(owner, "Theme").selectOption("dark");
    await owner.waitForFunction(() => document.documentElement.classList.contains("dark"));
    assert.equal(await owner.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});
