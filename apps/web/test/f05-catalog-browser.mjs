import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { orgs, tenantHttpFixture } from "../../api/test/f03-http-fixtures.mjs";

test("F05 catalog masters in the production workspace", async () => {
  const { call, register, invitationMail, origin } = tenantHttpFixture({
    localAddress: process.env.AUTH_TEST_CATALOG_LOOPBACK_SOURCE ?? "127.0.0.6",
  });
  assert.ok(process.env.AUTH_TEST_PLAYWRIGHT_MODULE && process.env.AUTH_TEST_BROWSER_EXECUTABLE);
  const { chromium } = await import(pathToFileURL(process.env.AUTH_TEST_PLAYWRIGHT_MODULE).href);
  const owner = await register("Catalog browser owner");
  const warehouse = await register("Catalog browser warehouse manager");
  const result = await call(orgs, { cookie: owner.cookie, key: randomUUID(), body: {
    name: "Browser catalog", slug: `browser-catalog-${randomUUID()}`, currency: "INR", timezone: "UTC",
  } });
  assert.equal(result.status, 201);
  const { id, slug } = result.result.data;
  const invitation = await call(`${orgs}/${id}/invitations`, { cookie: owner.cookie, body: { email: warehouse.email, role: "warehouse_manager" } });
  assert.equal(invitation.status, 201);
  const { token } = await invitationMail(warehouse.email);
  assert.equal((await call("/api/v1/invitations/accept", { cookie: warehouse.cookie, body: { token } })).status, 200);

  const browser = await chromium.launch({ headless: true, executablePath: process.env.AUTH_TEST_BROWSER_EXECUTABLE,
    args: ["--disable-background-networking"] });
  const ownerPage = await browser.newPage({ viewport: { width: 390, height: 840 } });
  const readerPage = await browser.newPage({ viewport: { width: 1280, height: 840 } });
  const errors = [];
  for (const page of [ownerPage, readerPage]) page.on("pageerror", () => errors.push("Unexpected browser error"));
  const pagePath = (path) => new URL(`/${slug}/products/${path}`, origin).href;
  const waitHeading = (page, name) => page.getByRole("heading", { name, exact: true }).waitFor();

  async function signIn(page, account, path) {
    await page.goto(new URL("/login", origin).href);
    await page.getByLabel("Email", { exact: true }).fill(account.email);
    await page.getByLabel("Password", { exact: true }).fill(account.password);
    const response = page.waitForResponse((item) => new URL(item.url()).pathname === "/api/v1/auth/sign-in/email");
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    assert.equal((await response).status(), 200);
    await waitHeading(page, "Choose your workspace");
    await page.goto(pagePath(path));
  }

  try {
    await signIn(ownerPage, owner, "categories");
    await waitHeading(ownerPage, "Categories");
    await ownerPage.getByRole("button", { name: "Open navigation", exact: true }).click();
    await ownerPage.getByRole("navigation", { name: "Workspace navigation", exact: true }).getByRole("link", { name: "Products", exact: true }).click();
    await waitHeading(ownerPage, "Products");
    await ownerPage.getByRole("link", { name: "Categories", exact: true }).click();
    await waitHeading(ownerPage, "Categories");
    await ownerPage.getByRole("button", { name: "Add category" }).click();
    await ownerPage.getByLabel("Name", { exact: true }).fill("Browser staples");
    await ownerPage.getByRole("button", { name: "Save category" }).click();
    await ownerPage.getByRole("cell", { name: "Browser staples", exact: true }).waitFor();
    assert.equal(await ownerPage.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
    await ownerPage.getByRole("link", { name: "Units of measure", exact: true }).click();
    await ownerPage.getByRole("button", { name: "Add unit" }).click();
    await ownerPage.getByLabel("Name", { exact: true }).fill("Browser case");
    await ownerPage.getByLabel("Code", { exact: true }).fill("browser-case");
    await ownerPage.getByLabel("Conversion numerator").fill("12");
    await ownerPage.getByRole("button", { name: "Save unit" }).click();
    await ownerPage.getByRole("cell", { name: "12 × piece", exact: true }).waitFor();
    await ownerPage.getByRole("button", { name: "Edit Browser case", exact: true }).click();
    await ownerPage.getByLabel("Name", { exact: true }).fill("Case of 12");
    await ownerPage.getByRole("button", { name: "Save unit" }).click();
    await ownerPage.getByRole("cell", { name: "Case of 12", exact: true }).waitFor();
    await ownerPage.getByRole("link", { name: "Brands", exact: true }).click();
    await ownerPage.getByRole("button", { name: "Add brand" }).click();
    await ownerPage.getByLabel("Name", { exact: true }).fill("Browser brand");
    await ownerPage.getByRole("button", { name: "Save brand" }).click();
    await ownerPage.getByRole("cell", { name: "Browser brand", exact: true }).waitFor();

    await signIn(readerPage, warehouse, "categories");
    await readerPage.getByRole("navigation", { name: "Workspace navigation", exact: true }).getByRole("link", { name: "Products", exact: true }).waitFor();
    await readerPage.getByRole("cell", { name: "Browser staples", exact: true }).waitFor();
    assert.equal(await readerPage.getByRole("button", { name: "Add category" }).count(), 0);
    assert.equal(await readerPage.getByRole("button", { name: "Edit Browser staples" }).count(), 0);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
});
