import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";
import { test } from "node:test";
import { orgs, tenantHttpFixture } from "../../api/test/f03-http-fixtures.mjs";
import { linkTenantFixtureMember } from "../../../packages/database/dist/tests/tenant-fixtures.js";

test("F03 browser workspace lifecycle and tenant navigation", async () => {
  const { origin, call, register } = tenantHttpFixture();
  const executablePath = process.env.AUTH_TEST_BROWSER_EXECUTABLE;
  const playwright = process.env.AUTH_TEST_PLAYWRIGHT_MODULE;
  assert.ok(executablePath && playwright);
  const { chromium } = await import(pathToFileURL(playwright).href);
  const owner = await register("Browser owner");
  const other = await register("Browser recipient");
  const outsider = await register("Browser outsider");
  const suffix = randomUUID().slice(0, 12);
  const nameA = `North Distributor ${suffix}`;
  const nameB = `South Distributor ${suffix}`;
  const amended = `Updated North Distributor ${suffix}`;
  const slugA = `north-${suffix}`;
  const slugB = `south-${suffix}`;
  const createdB = await call(orgs, { cookie: other.cookie, key: randomUUID(),
    body: { name: nameB, slug: slugB, currency: "INR", timezone: "Asia/Kolkata" } });
  assert.equal(createdB.status, 201);
  const b = createdB.result.data;
  await linkTenantFixtureMember(b.id, owner.id);

  const browser = await chromium.launch({
    executablePath, headless: true, args: ["--disable-background-networking"],
    ignoreDefaultArgs: ["--disable-back-forward-cache"],
  });
  const main = await browser.newContext({ viewport: { width: 390, height: 844 }, ignoreHTTPSErrors: true });
  const alternate = await browser.newContext({ viewport: { width: 1280, height: 850 }, ignoreHTTPSErrors: true });
  const page = await main.newPage();
  const second = await alternate.newPage();
  page.setDefaultTimeout(20000);
  second.setDefaultTimeout(20000);
  const errors = [];
  for (const tab of [page, second]) tab.on("pageerror", () => errors.push("browser error"));
  let stage = "sign in and create a workspace";
  const goto = (tab, route) => tab.goto(new URL(route, origin).href);
  const heading = (tab, name) => tab.getByRole("heading", { name, exact: true }).waitFor();

  async function signIn(tab, account) {
    await goto(tab, "/login");
    await tab.getByLabel("Email", { exact: true }).fill(account.email);
    await tab.getByLabel("Password", { exact: true }).fill(account.password);
    await tab.getByRole("button", { name: "Sign in", exact: true }).click();
    await heading(tab, "Choose your workspace");
  }

  try {
    await signIn(page, owner);
    await page.getByRole("link", { name: nameB, exact: true }).waitFor();
    stage = "workspace creation form and validation";
    await page.getByRole("link", { name: "Create workspace" }).click();
    await heading(page, "Set up your business");
    await page.getByLabel("Business name").fill(nameA);
    await page.getByLabel("Workspace slug").fill("admin");
    await page.getByRole("button", { name: "Create workspace" }).click();
    stage = "workspace setup progress and redirected route";
    await page.getByRole("alert").getByText(/reserved/i).waitFor();
    await page.getByLabel("Workspace slug").fill(slugA.toUpperCase());
    await page.getByRole("button", { name: "Create workspace" }).click();
    await heading(page, "Resume setup");
    await page.getByText("1 of 5 steps complete").waitFor();
    assert.equal(new URL(page.url()).pathname, `/${slugA}/onboarding/resume`);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
    const a = (await call(orgs + "?slug=" + slugA, { cookie: owner.cookie })).result.data[0];
    await linkTenantFixtureMember(a.id, other.id);

    stage = "dark theme and keyboard workspace selector";
    const theme = page.getByRole("combobox", { name: "Theme" });
    await theme.selectOption("dark");
    await page.waitForFunction(() => document.documentElement.classList.contains("dark"));
    const picker = page.getByRole("button", { name: "Switch workspace" });
    await picker.focus();
    await picker.press("Enter");
    await page.getByRole("menuitem", { name: nameB, exact: true }).waitFor();
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "Switch workspace");

    let release;
    const hold = new Promise((resolve) => { release = resolve; });
    const delayedPath = `**/api/v1/organizations/${b.id}`;
    await page.route(delayedPath, async (route) => {
      await hold;
      await route.continue().catch(() => {});
    });
    try {
      stage = "switching while the new tenant profile is delayed";
      await picker.click();
      await page.getByRole("menuitem", { name: nameB, exact: true }).click();
      await page.getByText("Checking workspace access…").waitFor();
      assert.equal(await page.getByText(nameA, { exact: true }).count(), 0);
      stage = "returning to the previous workspace while a response is pending";
      await page.evaluate(() => window.history.back());
      await heading(page, "Resume setup");
      await page.getByText(nameA, { exact: true }).waitFor();
      release();
    } finally {
      release();
      await page.unroute(delayedPath);
    }
    stage = "forward navigation and theme restore";
    await page.evaluate(() => window.history.forward());
    await heading(page, "Resume setup");
    await page.getByText(nameB, { exact: true }).waitFor();
    assert.equal(await page.getByText(nameA, { exact: true }).count(), 0);
    await theme.selectOption("light");
    await page.waitForFunction(() => document.documentElement.classList.contains("light"));

    stage = "settings, confirmation focus and ownership transfer";
    await goto(page, `/${slugA}/settings/business`);
    await heading(page, "Business settings");
    await page.getByLabel("Business name").fill(amended);
    await page.getByLabel("Currency").selectOption("USD");
    await page.getByRole("button", { name: "Save changes" }).click();
    await page.getByRole("status").getByText("Business settings saved.").waitFor();
    await page.reload();
    await page.getByLabel("Business name").waitFor();
    assert.equal(await page.getByLabel("Business name").inputValue(), amended);
    assert.equal(await page.getByLabel("Slug", { exact: true }).getAttribute("readonly") !== null, true);
    const transfer = page.getByRole("button", { name: "Transfer ownership" });
    await transfer.click();
    const dialog = page.getByRole("dialog", { name: "Transfer ownership" });
    await dialog.waitFor();
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "hidden" });
    assert.equal(await transfer.evaluate((element) => document.activeElement === element), true);
    await transfer.click();
    await dialog.getByLabel("New owner").selectOption({ label: `Browser recipient (${other.email})` });
    await dialog.getByLabel("Reason").fill("Browser transfer");
    await dialog.getByLabel("Current password").fill("wrong test password");
    await dialog.getByRole("button", { name: "Confirm transfer" }).click();
    await dialog.getByRole("alert").getByText("The current password is incorrect.").waitFor();
    await dialog.getByLabel("Current password").fill(owner.password);
    await dialog.getByRole("button", { name: "Confirm transfer" }).click();
    await heading(page, "Workspace overview");
    assert.equal(await page.getByRole("link", { name: "Business settings" }).count(), 0);
    await goto(page, `/${slugA}/settings/business`);
    await page.getByText("Only the workspace owner can manage business settings.").waitFor();

    stage = "unauthorized deep links and archive with back-navigation recheck";
    await signIn(second, outsider);
    await second.getByText("No workspaces yet").waitFor();
    assert.equal((await goto(second, `/${slugA}/dashboard`))?.status(), 404);
    await heading(second, "Workspace unavailable");
    assert.equal(await second.getByText(amended, { exact: true }).count(), 0);
    await second.context().clearCookies();
    await signIn(second, other);
    await goto(second, `/${slugA}/settings/business`);
    await second.getByRole("button", { name: "Archive workspace", exact: true }).click();
    const archive = second.getByRole("dialog", { name: "Archive workspace" });
    await archive.getByLabel("Workspace name").fill(amended);
    await archive.getByLabel("Reason").fill("Browser archive");
    await archive.getByLabel("Current password").fill(other.password);
    await archive.getByRole("button", { name: "Confirm archive" }).click();
    await heading(second, "Choose your workspace");
    await second.getByRole("link", { name: nameB, exact: true }).waitFor();
    assert.equal(await second.getByText(amended, { exact: true }).count(), 0);
    await page.evaluate(() => window.history.back());
    await heading(page, "Workspace unavailable");
    assert.equal(await page.getByText(amended, { exact: true }).count(), 0);
    await goto(second, `/${slugA}/dashboard`);
    await heading(second, "Workspace unavailable");
    assert.deepEqual(errors, []);
  } catch (error) {
    if (typeof error?.actual === "number" && typeof error?.expected === "number") {
      assert.fail(`F03 browser proof failed during ${stage}. Expected ${error.expected}, received ${error.actual}.`);
    }
    if (error?.name === "TimeoutError") assert.fail(`F03 browser proof timed out during ${stage}.`);
    const line = typeof error?.stack === "string" ? error.stack.match(/f03-browser\.mjs:(\d+)/)?.[1] : undefined;
    assert.fail(`F03 browser proof failed during ${stage}${line ? ` at check ${line}` : ""}. Fixture details withheld.`);
  } finally {
    await browser.close();
  }
});
