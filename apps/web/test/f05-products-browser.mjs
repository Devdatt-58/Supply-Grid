import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { orgs, tenantHttpFixture } from "../../api/test/f03-http-fixtures.mjs";

test("F05 authenticated product, import, export and barcode web workflows", async () => {
  const { call, register, invitationMail, origin } = tenantHttpFixture({ localAddress: process.env.AUTH_TEST_CATALOG_LOOPBACK_SOURCE ?? "127.0.0.7" });
  assert.ok(process.env.AUTH_TEST_PLAYWRIGHT_MODULE && process.env.AUTH_TEST_BROWSER_EXECUTABLE);
  const { chromium } = await import(pathToFileURL(process.env.AUTH_TEST_PLAYWRIGHT_MODULE).href);
  const owner = await register("Product browser owner");
  const sales = await register("Product browser sales");
  const created = await call(orgs, { cookie: owner.cookie, key: randomUUID(), body: { name: "Browser products",
    slug: `products-${randomUUID()}`, currency: "INR", timezone: "UTC" } });
  assert.equal(created.status, 201);
  const { id, slug } = created.result.data;
  const root = `${orgs}/${id}`;
  const unit = await call(`${root}/units`, { cookie: owner.cookie, body: { name: "Bottle", code: "BTL", description: "",
    dimension: "count", numerator: "1", denominator: "1" } });
  assert.equal(unit.status, 201);
  assert.equal((await call(`${root}/invitations`, { cookie: owner.cookie, body: { email: sales.email, role: "sales_employee" } })).status, 201);
  const { token } = await invitationMail(sales.email);
  assert.equal((await call("/api/v1/invitations/accept", { cookie: sales.cookie, body: { token } })).status, 200);

  const browser = await chromium.launch({ headless: true, executablePath: process.env.AUTH_TEST_BROWSER_EXECUTABLE,
    args: ["--disable-background-networking"] });
  const manager = await browser.newPage({ viewport: { width: 390, height: 844 }, acceptDownloads: true });
  const reader = await browser.newPage({ viewport: { width: 1280, height: 844 } });
  const base = `/${slug}/products`;
  const go = (page, href) => page.goto(new URL(href, origin).href);
  const errors = [];
  for (const page of [manager, reader]) page.on("pageerror", () => errors.push("Unexpected browser error"));
  async function signIn(page, account) {
    await go(page, "/login");
    await page.getByLabel("Email", { exact: true }).fill(account.email);
    await page.getByLabel("Password", { exact: true }).fill(account.password);
    const login = page.waitForResponse((response) => new URL(response.url()).pathname === "/api/v1/auth/sign-in/email");
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    assert.equal((await login).status(), 200);
    await page.getByRole("heading", { name: "Choose your workspace" }).waitFor();
  }
  try {
    await signIn(manager, owner);
    await go(manager, base);
    await manager.getByRole("link", { name: "Add product", exact: true }).click();
    await manager.getByLabel("Product name", { exact: true }).fill("Browser juice");
    await manager.getByLabel("SKU", { exact: true }).fill("juice-1");
    await manager.getByLabel("Barcode", { exact: true }).fill("BROWSER-JUICE");
    await manager.getByLabel("Unit of measure", { exact: true }).selectOption(unit.result.data.id);
    await manager.getByLabel("Purchase price (INR)", { exact: true }).fill("11.22");
    await manager.getByLabel("Selling price (INR)", { exact: true }).fill("12.5");
    await manager.getByRole("button", { name: "Create product", exact: true }).click();
    await manager.getByRole("heading", { name: "Browser juice", exact: true }).waitFor();
    const productUrl = manager.url();
    await manager.getByRole("link", { name: "Edit product", exact: true }).click();
    await manager.getByLabel("Product name", { exact: true }).fill("Browser juice edited");
    await manager.getByRole("button", { name: "Save product", exact: true }).click();
    await manager.getByRole("heading", { name: "Browser juice edited", exact: true }).waitFor();
    await manager.getByRole("link", { name: "Add variant", exact: true }).click();
    await manager.getByLabel("SKU", { exact: true }).fill("juice-pack");
    await manager.getByLabel("Unit of measure", { exact: true }).selectOption(unit.result.data.id);
    await manager.getByRole("button", { name: "Add variant", exact: true }).click();
    await manager.getByRole("link", { name: "Edit JUICE-PACK", exact: true }).click();
    await manager.getByLabel("Pack multiple", { exact: true }).fill("6");
    await manager.getByRole("button", { name: "Save variant", exact: true }).click();
    const pack = manager.getByRole("row").filter({ hasText: "JUICE-PACK" });
    await pack.getByRole("cell", { name: "6", exact: true }).waitFor();
    await pack.getByRole("link", { name: "Archive JUICE-PACK", exact: true }).click();
    await manager.getByLabel("Archive reason", { exact: true }).fill("Retire this pack");
    await manager.getByRole("button", { name: "Archive variant", exact: true }).click();
    await pack.getByRole("cell", { name: "Archived", exact: true }).waitFor();
    await manager.getByRole("link", { name: "Barcode lookup", exact: true }).click();
    await manager.getByLabel("Barcode", { exact: true }).fill("browser-juice");
    await manager.getByRole("button", { name: "Look up barcode" }).click();
    await manager.getByRole("link", { name: "Browser juice edited", exact: true }).waitFor();
    assert.equal(await manager.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);

    await manager.getByRole("link", { name: "Import products", exact: true }).click();
    await manager.getByLabel("CSV file", { exact: true }).setInputFiles({ name: "catalog.csv", mimeType: "text/csv",
      buffer: Buffer.from('name,sku,unitCode\n"Orange, large",CSV-ORANGE,BTL') });
    await manager.getByRole("button", { name: "Map CSV columns", exact: true }).click();
    await manager.getByRole("button", { name: "Validate and preview" }).click();
    await manager.getByRole("cell", { name: "CSV-ORANGE", exact: true }).waitFor();
    await manager.getByRole("button", { name: "Confirm import of 1 record" }).click();
    await manager.getByText("Imported 1 product and 1 default SKU.", { exact: true }).waitFor();
    await manager.getByRole("link", { name: "View products" }).click();
    await manager.getByLabel("Search products", { exact: true }).fill("CSV-ORANGE");
    await manager.getByRole("button", { name: "Apply filters" }).click();
    await manager.getByRole("link", { name: "Orange, large", exact: true }).waitFor();
    const download = manager.waitForEvent("download");
    await manager.getByRole("button", { name: "Export CSV", exact: true }).click();
    assert.equal((await download).suggestedFilename(), "supplygrid-catalog.csv");

    await signIn(reader, sales);
    await reader.goto(productUrl);
    await reader.getByRole("heading", { name: "Browser juice edited", exact: true }).waitFor();
    await reader.getByText("INR 12.5", { exact: true }).waitFor();
    assert.equal(await reader.getByText("Purchase price", { exact: true }).count(), 0);
    assert.equal(await reader.getByText("INR 11.22", { exact: true }).count(), 0);
    assert.equal(await reader.getByRole("link", { name: "Edit product", exact: true }).count(), 0);
    await go(reader, `${base}/import`);
    await reader.getByRole("status").getByText("Catalog access unavailable", { exact: true }).waitFor();
    assert.equal(await reader.getByLabel("CSV file", { exact: true }).count(), 0);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});

test("F05 product drafts keep their currency across revalidation and workspace switching", async () => {
  const { call, register, origin } = tenantHttpFixture({ localAddress: process.env.AUTH_TEST_CATALOG_LOOPBACK_SOURCE ?? "127.0.0.7" });
  const { chromium } = await import(pathToFileURL(process.env.AUTH_TEST_PLAYWRIGHT_MODULE).href);
  const owner = await register("Currency browser owner");
  async function workspace(name, currency) {
    const created = await call(orgs, { cookie: owner.cookie, key: randomUUID(), body: {
      name, slug: `browser-${randomUUID()}`, currency, timezone: "UTC",
    } });
    assert.equal(created.status, 201);
    return created.result.data;
  }
  const source = await workspace("Currency draft workspace", "INR");
  const other = await workspace("Separate catalog workspace", "GBP");
  const root = `${orgs}/${source.id}`;
  const unit = await call(`${root}/units`, { cookie: owner.cookie, body: { name: "Draft-only unit", code: "DRAFT", description: "",
    dimension: "count", numerator: "1", denominator: "1" } });
  assert.equal(unit.status, 201);
  const peerUnit = await call(`${orgs}/${other.id}/units`, { cookie: owner.cookie, body: { name: "Peer-only unit", code: "PEER", description: "",
    dimension: "count", numerator: "1", denominator: "1" } });
  assert.equal(peerUnit.status, 201);
  const browser = await chromium.launch({ headless: true, executablePath: process.env.AUTH_TEST_BROWSER_EXECUTABLE,
    args: ["--disable-background-networking"] });
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 844 } });
    const split = owner.cookie.indexOf("=");
    await page.context().addCookies([{ name: owner.cookie.slice(0, split), value: owner.cookie.slice(split + 1), url: origin }]);
    await page.goto(new URL(`/${source.slug}/products/new`, origin).href);
    await page.getByLabel("Product name", { exact: true }).fill("Stale currency draft");
    await page.getByLabel("SKU", { exact: true }).fill("STALE-PRICE");
    await page.getByLabel("Unit of measure", { exact: true }).selectOption(unit.result.data.id);
    await page.getByLabel("Selling price (INR)", { exact: true }).fill("12.5");
    const settings = await call(`${root}/settings`, { cookie: owner.cookie, method: "PATCH", body: {
      name: "Currency draft workspace", currency: "USD", timezone: "UTC",
    } });
    assert.equal(settings.status, 200);
    const revalidated = page.waitForResponse((response) => new URL(response.url()).pathname === root && response.request().method() === "GET");
    await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    assert.equal((await revalidated).status(), 200);
    await page.getByRole("status").filter({ hasText: "Workspace currency changed to USD." }).waitFor();
    assert.equal(await page.getByLabel("Selling price (INR)", { exact: true }).inputValue(), "12.5");
    const submission = page.waitForResponse((response) => new URL(response.url()).pathname === `${root}/products` && response.request().method() === "POST");
    await page.getByRole("button", { name: "Create product", exact: true }).click();
    assert.equal((await submission).status(), 409);
    const list = await call(`${root}/products?search=STALE-PRICE`, { cookie: owner.cookie });
    assert.equal(list.status, 200);
    assert.equal(list.result.data.skuCount, 0);
    await page.getByRole("button", { name: "Switch workspace", exact: true }).click();
    await page.getByRole("menuitem", { name: "Separate catalog workspace", exact: true }).click();
    await page.waitForURL((url) => url.pathname.startsWith(`/${other.slug}/`));
    await page.getByRole("link", { name: "Products", exact: true }).click();
    await page.getByRole("link", { name: "Add product", exact: true }).click();
    assert.equal(await page.getByLabel("Selling price (GBP)", { exact: true }).inputValue(), "");
    const peerUnits = page.getByLabel("Unit of measure", { exact: true });
    await peerUnits.selectOption(peerUnit.result.data.id);
    assert.deepEqual(await peerUnits.locator("option").allTextContents(), ["Choose a unit", "Peer-only unit (PEER)"]);
  } finally { await browser.close(); }
});
