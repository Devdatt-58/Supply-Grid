import assert from "node:assert/strict";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { inventoryHttpFixture } from "../../api/test/f07-http-fixtures.mjs";

test("F07 authenticated opening stock, CSV, adjustment and scope in production Next", async () => {
  const f = await inventoryHttpFixture("127.0.0.10");
  const { owner, staff, ops, org, origin, central, north, inventory, expect, move } = f;
  await f.product("BROWSER-STOCK");
  await f.product("BROWSER-CSV");
  const outside = await f.product("BROWSER-NORTH");
  await move(owner, "opening-stock", 201, f.opening(outside, north.id));
  await move(owner, "approval-grants", 200, {
    warehouseId: central.id, membershipId: f.opsId, role: "operations_manager", maximum: "1000", currency: "INR",
  }, undefined, "PUT");
  const alternate = await f.workspace(owner);
  const { AUTH_TEST_PLAYWRIGHT_MODULE: module, AUTH_TEST_BROWSER_EXECUTABLE: executablePath } = process.env;
  assert.ok(module && executablePath);
  const { chromium } = await import(pathToFileURL(module).href);
  const browser = await chromium.launch({ executablePath, headless: true, args: ["--disable-background-networking"] });
  const desktop = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const counter = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const approver = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const errors = [];
  for (const page of [desktop,counter,approver]) page.on("pageerror", (error) => errors.push(error.message));
  const root = `/${org.slug}/inventory`;
  const go = (page, route) => page.goto(new URL(route, origin).href);
  async function signIn(page, actor) {
    await go(page, "/login");
    await page.getByLabel("Email", { exact: true }).fill(actor.email);
    await page.getByLabel("Password", { exact: true }).fill(actor.password);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await page.getByRole("heading", { name: "Choose your workspace" }).waitFor();
  }
  async function reviewAdjustment(action) {
    await go(approver, root + "/adjustments");
    const row = approver.getByRole("row").filter({ hasText: action });
    await row.getByRole("button", { name: "Review", exact: true }).click();
    await approver.getByLabel("Decision reason", { exact: true }).fill("Evidence reviewed independently");
    await approver.getByRole("button", { name: "Confirm decision", exact: true }).click();
    await row.getByText("applied", { exact: true }).waitFor();
  }
  async function requestAdjustment(batchLink, kind) {
    await go(counter, batchLink);
    await counter.getByLabel("Stock action", { exact: true }).selectOption(kind);
    await counter.getByLabel("Quantity in base units", { exact: true }).fill("5");
    await counter.getByLabel("Reason", { exact: true }).fill("Rechecked in isolated browser");
    await counter.getByLabel("Evidence reference", { exact: true }).fill("Inventory inspection record");
    await counter.getByRole("button", { name: "Submit adjustment request", exact: true }).click();
    await counter.getByText("Adjustment request recorded.", { exact: true }).waitFor();
  }
  try {
    await signIn(desktop, owner);
    await go(desktop, root + "/opening-stock");
    await desktop.getByLabel("Warehouse", { exact: true }).selectOption(central.id);
    await desktop.getByLabel("SKU", { exact: true }).selectOption({ label: "BROWSER-STOCK · BROWSER-STOCK (Piece)" });
    await desktop.getByLabel("Accepted quantity", { exact: true }).fill("480");
    await desktop.getByLabel("Quarantined quantity", { exact: true }).fill("20");
    await desktop.getByLabel("Unit cost per catalog unit (INR)", { exact: true }).fill("2.00");
    await desktop.getByLabel("Opening stock source", { exact: true }).fill("Warehouse count");
    await desktop.getByLabel("Reason", { exact: true }).fill("Verified count on opening");
    await desktop.getByRole("checkbox").check();
    await desktop.getByRole("button", { name: "Confirm opening stock", exact: true }).click();
    await desktop.getByText("Opening stock recorded.", { exact: true }).waitFor();

    await desktop.getByRole("button", { name: "Import CSV", exact: true }).click();
    await desktop.getByLabel("Opening stock CSV file", { exact: true }).setInputFiles({
      name: "opening.csv", mimeType: "text/csv", buffer: Buffer.from("SKU,Basis,Accepted\nBROWSER-CSV,pack,2\n"),
    });
    await desktop.getByLabel("Warehouse", { exact: true }).selectOption(central.id);
    await desktop.getByLabel("Opening stock source", { exact: true }).fill("CSV sheet");
    await desktop.getByLabel("Reason", { exact: true }).fill("Counted original inventory");
    await desktop.getByLabel("Map SKU", { exact: true }).selectOption("0");
    await desktop.getByLabel("Map Quantity basis", { exact: true }).selectOption("1");
    await desktop.getByLabel("Map Accepted quantity", { exact: true }).selectOption("2");
    await desktop.getByRole("button", { name: "Preview opening stock", exact: true }).click();
    await desktop.getByRole("table", { name: "Opening stock preview" }).getByText("10", { exact: true }).waitFor();
    await desktop.getByRole("checkbox").check();
    await desktop.getByRole("button", { name: "Confirm stock import", exact: true }).click();
    await desktop.getByText("Opening stock imported for 1 rows.", { exact: true }).waitFor();

    await signIn(counter, staff);
    await go(counter, root);
    await counter.getByRole("link", { name: "BROWSER-STOCK", exact: true }).waitFor();
    assert.equal(await counter.getByRole("link", { name: "BROWSER-NORTH", exact: true }).count(), 0);
    assert.equal(await counter.getByRole("link", { name: "Record opening stock", exact: true }).count(), 0);
    await counter.getByRole("link", { name: "BROWSER-STOCK", exact: true }).click();
    await counter.getByRole("heading", { name: "BROWSER-STOCK", exact: true }).waitFor();
    await counter.getByRole("table", { name: "Stock movement history" }).getByText("opening stock", { exact: true }).waitFor();
    const batchLink = await counter.getByRole("link", { name: "Internal lot", exact: true }).getAttribute("href");
    assert.ok(batchLink);
    await requestAdjustment(batchLink, "inspect");

    await signIn(approver, ops);
    await reviewAdjustment("inspect");
    await requestAdjustment(batchLink, "restore");
    await reviewAdjustment("restore");
    const balance = (await expect(`${inventory}/balances?search=BROWSER-STOCK`, staff, 200)).items[0];
    assert.deepEqual([balance.physical, balance.unusable, balance.eligible], ["500", "15", "485"]);

    await go(counter, root);
    await counter.getByLabel("Theme", { exact: true }).selectOption("dark");
    await counter.waitForFunction(() => document.documentElement.classList.contains("dark"));
    await counter.getByLabel("Theme", { exact: true }).selectOption("light");
    await counter.waitForFunction(() => document.documentElement.classList.contains("light"));
    assert.equal(await counter.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
    await go(counter, root + "/opening-stock");
    await counter.getByText("Inventory action unavailable", { exact: true }).waitFor();
    await f.assign(f.staffId, []);
    await go(counter, root);
    await counter.getByText("No matching stock records", { exact: true }).waitFor();

    await go(desktop, root);
    await desktop.getByRole("button", { name: "Switch workspace", exact: true }).click();
    await desktop.getByRole("menuitem", { name: "Inventory workspace", exact: false }).filter({ hasText: "Inventory workspace" })
      .evaluateAll((items, slug) => items.find((item) => item.getAttribute("href")?.startsWith("/" + slug))?.click(), alternate.slug);
    await desktop.waitForURL(`**/${alternate.slug}/onboarding/resume`);
    await desktop.getByRole("navigation", { name: "Workspace navigation" }).getByRole("link", { name: "Inventory", exact: true }).click();
    await desktop.getByText("No matching stock records", { exact: true }).waitFor();
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
});
