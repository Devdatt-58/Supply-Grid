import assert from "node:assert/strict";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { inventoryHttpFixture } from "../../api/test/f07-http-fixtures.mjs";

test("F08 authenticated supplier profile and commercial terms in production Next", async () => {
  const f = await inventoryHttpFixture("127.0.0.13");
  const product = await f.product("SUPPLIER-BROWSER");
  const { AUTH_TEST_PLAYWRIGHT_MODULE: module, AUTH_TEST_BROWSER_EXECUTABLE: executablePath } = process.env;
  assert.ok(module && executablePath);
  const { chromium } = await import(pathToFileURL(module).href);
  const browser = await chromium.launch({ executablePath, headless: true, args: ["--disable-background-networking"] });
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const button = (name) => page.getByRole("button", { name, exact: true });
  const link = (name) => page.getByRole("link", { name, exact: true });
  try {
    await page.goto(new URL("/login", f.origin).href);
    await page.getByLabel("Email", { exact: true }).fill(f.owner.email);
    await page.getByLabel("Password", { exact: true }).fill(f.owner.password);
    await button("Sign in").click();
    await page.getByRole("heading", { name: "Choose your workspace" }).waitFor();
    await page.goto(new URL(`/${f.org.slug}/suppliers`, f.origin).href);
    await link("Add supplier").click();
    await page.getByLabel("Supplier name", { exact: true }).fill("Browser River Foods");
    await page.getByLabel("Payment terms", { exact: true }).fill("Net 30");
    await button("Save supplier").click();
    await page.getByRole("heading", { name: "Browser River Foods" }).waitFor();
    await link("Supplied products").click();
    await button("Add product mapping").click();
    await page.getByLabel("Search catalog", { exact: true }).fill("SUPPLIER-BROWSER");
    await page.getByLabel("Product variant", { exact: true }).selectOption(product.variantId);
    await page.getByLabel("Supplier SKU", { exact: true }).fill("BROWSER-001");
    await page.getByLabel("Price per catalog unit (INR)", { exact: true }).fill("1.2345");
    await button("Save mapping").click();
    await page.getByRole("table", { name: "Supplied products" }).getByText("BROWSER-001").waitFor();
    await link("Price history").click();
    await page.getByRole("table", { name: "Price history" }).getByText("INR 1.2345").waitFor();
    await page.getByLabel("Theme", { exact: true }).selectOption("dark");
    await page.waitForFunction(() => document.documentElement.classList.contains("dark"));
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
});
