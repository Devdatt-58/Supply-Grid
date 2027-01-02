import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { orgs, tenantHttpFixture } from "../../api/test/f03-http-fixtures.mjs";
import { linkTenantFixtureMember } from "../../../packages/database/dist/tests/tenant-fixtures.js";

test("F04 built browser employee lifecycle, workspace isolation and accessible controls", async () => {
  const { call, register, invitationMail, origin } = tenantHttpFixture({ localAddress: "127.0.0.5" });
  assert.ok(process.env.AUTH_TEST_PLAYWRIGHT_MODULE && process.env.AUTH_TEST_BROWSER_EXECUTABLE);
  const { chromium } = await import(pathToFileURL(process.env.AUTH_TEST_PLAYWRIGHT_MODULE).href);
  const owner = await register("Browser workspace owner");
  const employee = await register("Browser employee");
  const other = await register("Browser second workspace owner");
  const suffix = randomUUID().slice(0, 10);

  async function create(account, name, slug) {
    const result = await call(orgs, { cookie: account.cookie, key: randomUUID(), body: { name, slug, currency: "INR", timezone: "UTC" } });
    assert.equal(result.status, 201);
    return result.result.data;
  }
  const a = await create(owner, "Browser North", `browser-north-${suffix}`);
  const b = await create(other, "Browser South", `browser-south-${suffix}`);
  await linkTenantFixtureMember(b.id, employee.id);
  const base = `/${a.slug}`;
  const browser = await chromium.launch({
    executablePath: process.env.AUTH_TEST_BROWSER_EXECUTABLE, headless: true,
    args: ["--disable-background-networking"], ignoreDefaultArgs: ["--disable-back-forward-cache"],
  });
  const ownerContext = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const employeeContext = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const manager = await ownerContext.newPage();
  const recipient = await employeeContext.newPage();
  const errors = [];
  for (const page of [manager, recipient]) page.on("pageerror", () => errors.push("browser page error"));
  const goto = (page, route) => page.goto(new URL(route, origin).href);
  const heading = (page, name) => page.getByRole("heading", { name, exact: true }).waitFor();
  const mobile = (page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
  let stage = "owner sign-in";

  async function signIn(page, account) {
    await page.getByLabel("Email", { exact: true }).fill(account.email);
    await page.getByLabel("Password", { exact: true }).fill(account.password);
    const signedIn = page.waitForResponse((response) => new URL(response.url()).pathname === "/api/v1/auth/sign-in/email");
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    const response = await signedIn;
    if (response.status() !== 200) throw new Error(`Sign-in status ${response.status()}`);
    await heading(page, "Choose your workspace");
  }

  async function duringProfileRefresh(page, url, check, onVisibilityChange = true) {
    const intercepted = Promise.withResolvers();
    const release = Promise.withResolvers();
    await page.route(url, async (route) => {
      intercepted.resolve();
      await release.promise;
      await route.continue();
    });
    try {
      const requested = page.waitForRequest(url);
      if (onVisibilityChange) await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
      await requested;
      await intercepted.promise;
      await check();
    } finally {
      release.resolve();
      await page.unrouteAll({ behavior: "wait" });
    }
  }

  try {
    await goto(manager, "/login");
    await signIn(manager, owner);
    stage = "owner creates an invitation at 390 pixels";
    await goto(manager, `${base}/employees`);
    await heading(manager, "Employees");
    stage = "open the invitation form";
    await manager.getByRole("link", { name: "Invite employee" }).click();
    await heading(manager, "Invite employee");
    stage = "fill the email and role fields";
    await manager.getByLabel("Work email").fill(employee.email);
    await manager.getByLabel("Role", { exact: true }).selectOption("operations_manager");
    stage = "submit the invitation form and confirm local delivery";
    await manager.getByRole("button", { name: "Send invitation" }).click();
    await manager.getByText("Invitation saved. Written to local outbox.").waitFor();
    assert.equal(await mobile(manager), true);

    stage = "recipient keeps the invitation in memory through separate-tab sign-in";
    const mail = await invitationMail(employee.email);
    const inviteResponse = await recipient.goto(mail.url.href);
    assert.equal(inviteResponse.headers()["referrer-policy"], "no-referrer");
    await recipient.waitForFunction(() => location.hash === "");
    const rawPersisted = await recipient.evaluate((token) =>
      [localStorage, sessionStorage].some((store) => Object.values(store).some((value) => value.includes(token))), mail.token);
    assert.equal(rawPersisted, false);
    const accept = recipient.getByRole("button", { name: "Accept invitation" });
    await accept.click();
    await recipient.getByText(/Sign in with the invited account/).waitFor();
    assert.equal(new URL(recipient.url()).hash, "");
    const opened = employeeContext.waitForEvent("page");
    await recipient.getByRole("link", { name: "Sign in in a new tab" }).click();
    const login = await opened;
    await signIn(login, employee);
    await recipient.bringToFront();
    await accept.click();
    await heading(recipient, "Operations overview");
    assert.equal(new URL(recipient.url()).pathname, `${base}/dashboard`);
    const opener = recipient.getByRole("button", { name: "Open navigation" });
    const drawer = recipient.getByRole("dialog", { name: "Workspace menu" });
    const workspaceNav = drawer.getByRole("navigation", { name: "Workspace navigation" });
    await opener.click();
    await workspaceNav.getByRole("link", { name: "Employees" }).click();
    await heading(recipient, "Employees");
    assert.equal(await drawer.count(), 0);
    await recipient.getByRole("link", { name: "Browser workspace owner" }).waitFor();
    assert.equal(await recipient.getByText(owner.email).count(), 0);
    assert.equal(await recipient.getByRole("link", { name: "Invite employee" }).count(), 0);
    assert.equal(await mobile(recipient), true);

    stage = "workspace switching clears employee data";
    await opener.click();
    const picker = drawer.getByRole("button", { name: "Switch workspace" });
    await picker.click();
    await recipient.getByRole("menuitem", { name: "Browser South" }).click();
    await heading(recipient, "Resume setup");
    assert.equal(new URL(recipient.url()).pathname, `/${b.slug}/onboarding/resume`);
    assert.equal(await drawer.count(), 0);
    assert.equal(await recipient.getByText("Browser North", { exact: true }).count(), 0);
    await opener.click();
    await drawer.waitFor();
    assert.equal(await workspaceNav.getByRole("link", { name: "Employees" }).count(), 0);
    await goto(recipient, `${base}/employees`);
    await recipient.getByRole("link", { name: "Browser workspace owner" }).waitFor();

    stage = "role editing and keyboard dialog focus in both themes";
    await manager.bringToFront();
    await goto(manager, `${base}/employees`);
    await manager.getByRole("link", { name: "Browser employee" }).click();
    await heading(manager, "Employee details");
    await manager.getByRole("combobox", { name: "Theme" }).selectOption("dark");
    await manager.waitForFunction(() => document.documentElement.classList.contains("dark"));
    const edit = manager.getByRole("button", { name: "Edit employee access" });
    await edit.focus();
    await edit.press("Enter");
    const roles = manager.getByRole("dialog", { name: "Save roles" });
    await roles.waitFor();
    stage = "open dialog stays hidden until workspace access is revalidated";
    const profileUrl = new URL(`${orgs}/${a.id}`, origin).href;
    await duringProfileRefresh(manager, profileUrl, async () => {
      await roles.waitFor({ state: "hidden" });
    });
    await roles.waitFor();
    stage = "role editing and keyboard dialog focus in both themes";
    await manager.keyboard.press("Escape");
    await roles.waitFor({ state: "hidden" });
    await manager.waitForFunction((trigger) => document.activeElement === trigger, await edit.elementHandle());
    await edit.press("Enter");
    await roles.getByRole("checkbox", { name: "Operations manager" }).uncheck();
    await roles.getByRole("checkbox", { name: "Sales employee" }).check();
    await roles.getByRole("button", { name: "Save roles" }).click();
    await manager.getByText("Employee roles updated.").waitFor();
    await manager.getByRole("combobox", { name: "Theme" }).selectOption("light");
    await manager.waitForFunction(() => document.documentElement.classList.contains("light"));
    assert.equal(await mobile(manager), true);

    stage = "foreground permission poll hides the drawer and its workspace menu";
    await manager.getByRole("button", { name: "Open navigation" }).click();
    const managerDrawer = manager.getByRole("dialog", { name: "Workspace menu" });
    await managerDrawer.getByRole("button", { name: "Switch workspace" }).click();
    const managerMenu = managerDrawer.getByRole("menu");
    await managerMenu.waitFor();
    await duringProfileRefresh(manager, profileUrl, async () => {
      await managerDrawer.waitFor({ state: "hidden" });
      await managerMenu.waitFor({ state: "hidden" });
    }, false);
    await managerMenu.waitFor();
    await manager.keyboard.press("Escape");
    await managerDrawer.getByRole("button", { name: "Close navigation" }).click();

    stage = "active session loses directory navigation and direct access after role change";
    await recipient.bringToFront();
    await opener.click();
    await picker.click();
    const workspaceMenu = drawer.getByRole("menu");
    await workspaceMenu.waitFor();
    await duringProfileRefresh(recipient, profileUrl, async () => {
      await drawer.waitFor({ state: "hidden" });
      await workspaceMenu.waitFor({ state: "hidden" });
    });
    await recipient.getByText("Employee access unavailable").waitFor({ timeout: 20000 });
    await opener.click();
    await drawer.waitFor();
    assert.equal(await workspaceNav.getByRole("link", { name: "Employees" }).count(), 0);
    await drawer.getByRole("button", { name: "Close navigation" }).click();
    assert.equal(await recipient.getByText("Browser workspace owner", { exact: true }).count(), 0);
    assert.equal((await call(orgs + "/" + a.id + "/members", { cookie: employee.cookie })).status, 403);
    await goto(recipient, `${base}/employees/invitations`);
    await recipient.getByText("Employee access unavailable").waitFor();

    stage = "membership deactivation and workspace revalidation";
    await recipient.bringToFront();
    await opener.click();
    await drawer.waitFor();
    const disable = manager.getByRole("button", { name: "Deactivate membership" });
    await disable.click();
    const confirm = manager.getByRole("dialog", { name: "Deactivate membership" });
    await confirm.getByRole("button", { name: "Deactivate membership" }).click();
    await manager.getByText("Membership deactivated.").waitFor();
    await recipient.bringToFront();
    await recipient.getByRole("status").getByText("Workspace unavailable", { exact: true }).waitFor({ timeout: 20000 });
    assert.equal(await drawer.count(), 0);
    assert.equal((await goto(recipient, `${base}/dashboard`)).status(), 404);
    await heading(recipient, "Workspace unavailable");
    assert.equal((await call(orgs + "/" + a.id, { cookie: employee.cookie })).status, 404);
    await goto(recipient, `/${b.slug}/dashboard`);
    await heading(recipient, "Operations overview");
    assert.equal(await mobile(recipient), true);
    assert.deepEqual(errors, []);
  } catch (error) {
    const kind = error instanceof Error && /^Sign-in status \d+$/.test(error.message) ? error.message
      : error instanceof Error ? error.name : "Error";
    const line = error instanceof Error ? error.stack?.match(/f04-browser\.mjs:(\d+)/)?.[1] : undefined;
    assert.fail(`Browser scenario failed during ${stage} (${kind}${line ? ` at check ${line}` : ""}).`);
  } finally {
    await browser.close();
  }
});
