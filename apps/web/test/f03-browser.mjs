import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";
import { test } from "node:test";
import { orgs, tenantHttpFixture } from "../../api/test/f03-http-fixtures.mjs";
import { linkTenantFixtureMember } from "../../../packages/database/dist/tests/tenant-fixtures.js";

test("F03 browser workspace lifecycle and tenant navigation", async () => {
  const { origin, call, register } = tenantHttpFixture({ localAddress: "127.0.0.7" });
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

    stage = "mobile drawer keyboard controls and light theme at 390 pixels";
    const navigation = page.getByRole("navigation", { name: "Workspace navigation" });
    const opener = page.getByRole("button", { name: "Open navigation" });
    const drawer = page.getByRole("dialog", { name: "Workspace menu" });
    const close = drawer.getByRole("button", { name: "Close navigation" });
    const picker = drawer.getByRole("button", { name: "Switch workspace" });
    const focus = (locator) => locator.evaluate((element) => document.activeElement === element);
    const restoreFocus = async () => {
      await drawer.waitFor({ state: "hidden" });
      await page.waitForFunction((trigger) => document.activeElement === trigger, await opener.elementHandle());
    };
    assert.equal(await navigation.count(), 0);
    await opener.press("Enter");
    await drawer.waitFor();
    assert.equal(await drawer.getAttribute("aria-modal"), "true");
    assert.equal(await page.locator('button[aria-label="Open navigation"]').getAttribute("aria-expanded"), "true");
    const bounds = await drawer.boundingBox();
    assert.deepEqual(bounds, { x: 0, y: 0, width: 260, height: 844 });
    const theme = page.getByRole("combobox", { name: "Theme" });
    const dashboard = drawer.getByRole("link", { name: "Dashboard", exact: true });
    const settings = drawer.getByRole("link", { name: "Business settings", exact: true });
    assert.equal(await focus(dashboard), true);
    await picker.focus();
    await page.keyboard.press("Shift+Tab");
    assert.equal(await focus(settings), true);
    await page.keyboard.press("Tab");
    assert.equal(await focus(picker), true);
    await page.keyboard.press("Escape");
    await restoreFocus();
    await theme.selectOption("dark");
    await page.waitForFunction(() => document.documentElement.classList.contains("dark"));
    await opener.click();
    assert.equal(await drawer.evaluate((element) => getComputedStyle(element).backgroundColor), "rgb(24, 24, 27)");
    await close.click();
    await restoreFocus();
    await theme.selectOption("light");
    await opener.click();
    assert.equal(await drawer.evaluate((element) => getComputedStyle(element).backgroundColor), "rgb(255, 255, 255)");
    await page.mouse.click(355, 200);
    await restoreFocus();

    stage = "768, 900 and 901 pixel navigation breakpoints and desktop sidebar";
    await page.setViewportSize({ width: 768, height: 844 });
    await opener.click();
    await drawer.waitFor();
    await page.setViewportSize({ width: 900, height: 844 });
    assert.equal(await drawer.isVisible(), true);
    await page.setViewportSize({ width: 901, height: 844 });
    await opener.waitFor({ state: "hidden" });
    await page.locator('[role="dialog"]').waitFor({ state: "detached" });
    await navigation.waitFor();
    await page.waitForFunction(() => document.activeElement?.getAttribute("aria-current") === "page");
    await page.setViewportSize({ width: 1280, height: 850 });
    assert.equal((await navigation.locator("..").boundingBox()).width, 235);
    assert.equal(await opener.count(), 0);
    assert.equal(await navigation.getByRole("link", { name: "Resume setup", exact: true }).getAttribute("aria-current"), "page");
    await page.setViewportSize({ width: 390, height: 844 });
    await opener.waitFor();
    assert.equal(await drawer.count(), 0);

    stage = "dark theme and keyboard workspace selector inside the drawer";
    await theme.selectOption("dark");
    await opener.click();
    await picker.focus();
    await picker.press("Enter");
    await drawer.getByRole("menuitem", { name: nameB, exact: true }).waitFor();
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "Switch workspace");
    assert.equal(await drawer.isVisible(), true);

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
      assert.equal(await drawer.count(), 0);
      assert.equal(await page.getByText(nameA, { exact: true }).count(), 0);
      stage = "returning to the previous workspace while a response is pending";
      await page.evaluate(() => window.history.back());
      await heading(page, "Resume setup");
      await page.getByRole("banner").getByText(nameA).waitFor();
      assert.equal(new URL(page.url()).pathname, `/${slugA}/onboarding/resume`);
      release();
    } finally {
      release();
      await page.unroute(delayedPath);
    }
    stage = "forward navigation and theme restore";
    await page.evaluate(() => window.history.forward());
    await heading(page, "Resume setup");
    await page.getByRole("banner").getByText(nameB).waitFor();
    assert.equal(new URL(page.url()).pathname, `/${slugB}/onboarding/resume`);
    assert.equal(await page.getByText(nameA, { exact: true }).count(), 0);
    assert.equal(await drawer.count(), 0);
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
    await page.waitForFunction((trigger) => document.activeElement === trigger, await transfer.elementHandle());
    await transfer.click();
    await dialog.getByLabel("New owner").selectOption({ label: `Browser recipient (${other.email})` });
    await dialog.getByLabel("Reason").fill("Browser transfer");
    await dialog.getByLabel("Current password").fill("wrong test password");
    await dialog.getByRole("button", { name: "Confirm transfer" }).click();
    await dialog.getByRole("alert").getByText("The current password is incorrect.").waitFor();
    await dialog.getByLabel("Current password").fill(owner.password);
    await dialog.getByRole("button", { name: "Confirm transfer" }).click();
    await heading(page, "Operations overview");
    await opener.click();
    await drawer.waitFor();
    assert.equal(await drawer.getByRole("link", { name: "Business settings" }).count(), 0);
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
