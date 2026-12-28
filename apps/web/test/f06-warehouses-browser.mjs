import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { orgs, tenantHttpFixture } from "../../api/test/f03-http-fixtures.mjs";

test("F06 authenticated warehouse onboarding, staff scope, lifecycle and responsive navigation", async () => {
  const { call, register, invitationMail, origin } = tenantHttpFixture({ localAddress: "127.0.0.8" });
  assert.ok(process.env.AUTH_TEST_PLAYWRIGHT_MODULE && process.env.AUTH_TEST_BROWSER_EXECUTABLE);
  const { chromium } = await import(pathToFileURL(process.env.AUTH_TEST_PLAYWRIGHT_MODULE).href);
  const owner = await register("Browser warehouse owner");
  const employee = await register("Browser warehouse staff");
  const runId = randomUUID().slice(0, 8);
  const go = (page, href) => page.goto(new URL(href, origin).href);
  async function expect(uri, actor, status, options = {}) {
    const response = await call(uri, { cookie: actor.cookie, ...options });
    assert.equal(response.status, status, response.result.error?.code);
    return response.result.data;
  }
  const first = await expect(orgs, owner, 201, { key: randomUUID(), body: {
    name: "Browser warehouse workspace", slug: `warehouse-first-${runId}`, currency: "INR", timezone: "Asia/Kolkata",
  } });
  const second = await expect(orgs, owner, 201, { key: randomUUID(), body: {
    name: "Second warehouse workspace", slug: `warehouse-second-${runId}`, currency: "EUR", timezone: "UTC",
  } });
  const root = `${orgs}/${first.id}`;
  const list = `/${first.slug}/warehouses`;
  const baseBody = { address: { line1: "24 Storage Lane", locality: "Indore", country: "IN" } };
  const north = await expect(`${orgs}/${second.id}/warehouses`, owner, 201, { key: randomUUID(),
    body: { ...baseBody, code: "WH-OTHER", name: "Other workspace warehouse" } });
  await expect(`${root}/invitations`, owner, 201, { body: { email: employee.email, role: "inventory_staff" } });
  await expect("/api/v1/invitations/accept", employee, 200, { body: { token: (await invitationMail(employee.email)).token } });
  const browser = await chromium.launch({ headless: true, executablePath: process.env.AUTH_TEST_BROWSER_EXECUTABLE,
    args: ["--disable-background-networking"] });
  const manager = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const reader = await browser.newPage({ viewport: { width: 1280, height: 844 } });
  const errors = [];
  for (const page of [manager, reader]) page.on("pageerror", (error) => errors.push(error.message));
  async function signIn(page, actor) {
    await go(page, "/login");
    await page.getByLabel("Email", { exact: true }).fill(actor.email);
    await page.getByLabel("Password", { exact: true }).fill(actor.password);
    const login = page.waitForResponse((response) => new URL(response.url()).pathname === "/api/v1/auth/sign-in/email");
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    assert.equal((await login).status(), 200);
    await page.getByRole("heading", { name: "Choose your workspace" }).waitFor();
  }
  try {
    await signIn(manager, owner);
    await go(manager, `/${first.slug}/onboarding/resume`);
    await manager.getByRole("link", { name: "Create your first warehouse" }).click();
    await manager.getByLabel("Warehouse name", { exact: true }).fill("Browser central");
    await manager.getByLabel("Warehouse code", { exact: true }).fill("wh-main");
    assert.equal(await manager.getByLabel("Time zone", { exact: true }).inputValue(), "Asia/Kolkata");
    await manager.getByLabel("Address line 1", { exact: true }).fill(baseBody.address.line1);
    await manager.getByLabel("City or locality", { exact: true }).fill("Indore");
    await manager.getByLabel("Country code", { exact: true }).fill("IN");
    await manager.getByLabel("Capacity unit", { exact: true }).selectOption("count");
    await manager.getByLabel("Capacity value", { exact: true }).fill("45");
    await manager.getByRole("button", { name: "Create warehouse" }).click();
    await manager.getByRole("link", { name: "Set up your catalog" }).waitFor();
    await go(manager, `/${first.slug}/onboarding/warehouse`);
    await manager.getByRole("link", { name: "Continue setup" }).waitFor();
    assert.equal((await expect(`${root}/warehouses`, owner, 200)).total, 1);
    const central = (await expect(`${root}/warehouses`, owner, 200)).items[0];
    const south = await expect(`${root}/warehouses`, owner, 201, { key: randomUUID(),
      body: { ...baseBody, code: "WH-SOUTH", name: "Browser south" } });
    const centralUrl = `${list}/${central.id}`;
    await go(manager, list);
    await manager.getByRole("link", { name: "Browser central" }).click();
    await manager.getByRole("link", { name: "Capacity", exact: true }).click();
    await manager.getByText("45 pallet positions", { exact: true }).waitFor();
    await manager.getByLabel("Theme", { exact: true }).selectOption("dark");
    await manager.waitForFunction(() => document.documentElement.classList.contains("dark"));
    await manager.getByLabel("Theme", { exact: true }).selectOption("light");
    await manager.waitForFunction(() => document.documentElement.classList.contains("light"));
    assert.equal(await manager.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);

    await manager.getByRole("link", { name: "Staff", exact: true }).click();
    await manager.getByRole("button", { name: "Show eligible staff" }).click();
    await manager.getByRole("button", { name: "Assign Browser warehouse staff" }).click();
    await manager.getByRole("button", { name: "Remove Browser warehouse staff" }).waitFor();
    await signIn(reader, employee);
    await go(reader, list);
    await reader.getByRole("link", { name: "Browser central" }).waitFor();
    assert.equal(await reader.getByRole("link", { name: "Browser south" }).count(), 0);
    const selector = reader.getByLabel("Select warehouse", { exact: true });
    await selector.selectOption(central.id);
    assert.equal(await selector.locator(`option[value="${south.id}"]`).count(), 0);
    await reader.getByRole("button", { name: "Open", exact: true }).click();
    await reader.getByRole("heading", { name: "Browser central", exact: true }).waitFor();
    assert.equal(await reader.getByRole("link", { name: "Staff", exact: true }).count(), 0);
    assert.equal(await reader.getByRole("link", { name: "Edit warehouse" }).count(), 0);
    await go(reader, `${list}/${south.id}`);
    await reader.getByText("Warehouse unavailable", { exact: true }).waitFor();
    await manager.getByRole("button", { name: "Remove Browser warehouse staff" }).click();
    await manager.getByRole("button", { name: "Assign Browser warehouse staff" }).waitFor();
    await go(reader, centralUrl);
    await reader.getByText("Warehouse unavailable", { exact: true }).waitFor();
    assert.equal(await reader.getByLabel("Select warehouse", { exact: true }).count(), 0);

    await manager.getByRole("link", { name: "Edit warehouse" }).click();
    await manager.getByLabel("Warehouse name", { exact: true }).fill("Stale browser edit");
    const change = (name, version) => expect(`${root}/warehouses/${central.id}`, owner, 200,
      { method: "PATCH", body: { ...baseBody, name, version, timezone: "Asia/Kolkata" } });
    await change("Externally updated", 1);
    await manager.getByRole("button", { name: "Save changes", exact: true }).click();
    await manager.getByText("This record changed. Load the latest version before saving.").waitFor();
    await manager.getByRole("button", { name: "Load latest", exact: true }).click();
    await manager.waitForFunction(() => document.querySelector('input[name="name"]')?.value === "Externally updated");
    await manager.getByRole("button", { name: "Save changes", exact: true }).click();
    await manager.getByRole("heading", { name: "Externally updated", exact: true }).waitFor();
    await manager.getByRole("button", { name: "Archive warehouse", exact: true }).click();
    await change("Archive conflict", 3);
    await manager.getByRole("button", { name: "Confirm archive" }).click();
    await manager.getByText("This record changed. Load the latest version before saving.").waitFor();
    await manager.getByRole("button", { name: "Load latest", exact: true }).click();
    await manager.getByRole("heading", { name: "Archive conflict", exact: true }).waitFor();
    await manager.getByRole("button", { name: "Archive warehouse", exact: true }).click();
    await manager.getByRole("button", { name: "Confirm archive" }).click();
    await manager.getByText("WH-MAIN · Archived", { exact: true }).waitFor();

    await manager.setViewportSize({ width: 1280, height: 844 });
    await manager.getByRole("button", { name: "Switch workspace", exact: true }).click();
    await manager.getByRole("menuitem", { name: "Second warehouse workspace" }).click();
    await manager.getByLabel("Select warehouse", { exact: true }).selectOption(north.id);
    assert.equal(await manager.getByLabel("Select warehouse", { exact: true }).locator(`option[value="${south.id}"]`).count(), 0);
    await manager.getByRole("navigation", { name: "Workspace navigation" }).getByRole("link", { name: "Products", exact: true }).click();
    await manager.getByRole("heading", { name: "Products", exact: true }).waitFor();
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
});
