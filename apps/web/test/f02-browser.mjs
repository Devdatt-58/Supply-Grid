import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { pathToFileURL } from "node:url";
import { setTimeout as sleep } from "node:timers/promises";
import { test } from "node:test";

test("F02 V1.1 account pages use the real same-origin authentication lifecycle", async () => {
  const origin = process.env.AUTH_TEST_PUBLIC_ORIGIN;
  const runner = process.env.AUTH_TEST_DOCKER_RUNNER;
  const localOutbox = process.env.AUTH_TEST_OUTBOX;
  const executablePath = process.env.AUTH_TEST_BROWSER_EXECUTABLE;
  const playwright = process.env.AUTH_TEST_PLAYWRIGHT_MODULE;
  assert.ok(origin && /^https?:\/\/127\.0\.0\.1:\d+$/.test(origin));
  if (runner) assert.match(runner, /^supplygrid-f02-node-[a-f0-9]+$/);
  else {
    assert.equal(process.env.SUPPLYGRID_TEST_LIFECYCLE_APPROVED, "yes");
    assert.equal(process.env.TEST_DATABASE_NAME, "supplygrid_test");
    assert.ok(localOutbox && isAbsolute(localOutbox) && /(?:^|[\\/])f02-mail$/.test(localOutbox));
  }
  assert.ok(executablePath && playwright);
  const { chromium } = await import(pathToFileURL(playwright).href);
  const email = `f02-edge-${randomUUID()}@example.invalid`;
  const password = randomBytes(24).toString("base64url");
  const nextPassword = randomBytes(24).toString("base64url");
  const browser = await chromium.launch({ executablePath, headless: true, args: ["--disable-background-networking"] });
  const browserContext = await browser.newContext({ viewport: { width: 390, height: 844 }, ignoreHTTPSErrors: true });
  const page = await browserContext.newPage();
  page.setDefaultTimeout(20_000);
  let stage = "public routes and authenticated access";
  const goto = (route) => page.goto(new URL(route, origin).href);
  const heading = (name) => page.getByRole("heading", { name, exact: true }).waitFor();

  async function mailbox(purpose) {
    for (let i = 0; i < 40; i++) {
      const raw = runner ? execFileSync("docker", ["exec", runner, "node", "-e",
        "const fs=require('node:fs');for(const f of fs.readdirSync('/tmp/f02-mail')){try{const m=JSON.parse(fs.readFileSync('/tmp/f02-mail/'+f));if(m.to===process.argv[1]&&m.purpose===process.argv[2])process.stdout.write(m.link)}catch{}}",
        email, purpose], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }) : await localMessage(purpose);
      if (raw.startsWith(origin + "/") && URL.canParse(raw)) return raw;
      await sleep(150);
    }
    throw new Error("Disposable outbox delivery missing.");
  }

  async function localMessage(purpose) {
    for (const file of await readdir(localOutbox).catch(() => [])) {
      if (!/^[a-f0-9-]+\.json$/.test(file)) continue;
      const message = await readFile(join(localOutbox, file), "utf8").then(JSON.parse).catch(() => null);
      if (message?.to === email && message.purpose === purpose) return message.link;
    }
    return "";
  }

  async function signIn(value) {
    await goto("/login");
    await page.getByLabel("Email", { exact: true }).fill(email);
    await page.getByLabel("Password", { exact: true }).fill(value);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await heading("Choose your workspace");
    await page.getByRole("link", { name: "My account" }).click();
    await heading("My profile");
  }

  try {
    await goto("/settings/profile");
    await heading("Welcome back");
    await goto("/settings/security");
    await heading("Welcome back");
    await page.keyboard.press("Tab");
    assert.equal(await page.evaluate(() => document.activeElement?.textContent?.trim()), "Skip to content");
    await page.keyboard.press("Enter");
    assert.equal(await page.evaluate(() => document.activeElement?.id), "main-content");
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
    const theme = page.getByRole("combobox", { name: "Theme" });
    await theme.selectOption("dark");
    await page.waitForFunction(() => document.documentElement.classList.contains("dark"));
    await page.reload();
    await page.waitForFunction(() => document.documentElement.classList.contains("dark"));
    await theme.selectOption("light");
    await page.waitForFunction(() => document.documentElement.classList.contains("light"));
    await theme.selectOption("system");

    stage = "registration and verification email";
    await goto("/register");
    await heading("Create your account");
    await page.getByLabel("Full name").fill("F02 Edge fixture");
    await page.getByLabel("Email", { exact: true }).fill(email);
    await page.getByLabel("Password", { exact: true }).fill(password);
    await page.getByLabel("Confirm password").fill(nextPassword);
    await page.getByRole("button", { name: "Create account", exact: true }).click();
    await page.getByRole("alert").getByText("Enter the same password again.").waitFor();
    await page.getByLabel("Confirm password").press("ControlOrMeta+a");
    await page.getByLabel("Confirm password").fill(password);
    await page.getByLabel("Confirm password").press("Enter");
    await heading("Verify your email");
    stage = "opening and consuming the verification link in the same tab";
    await page.goto(await mailbox("verify"));
    await page.getByRole("button", { name: "Verify email", exact: true }).click();
    await page.getByRole("status").getByText("Your email is verified. You can sign in.").waitFor();
    assert.equal(new URL(page.url()).hash, "");

    stage = "cookie-only login, profile update, and session list";
    await signIn(password);
    const session = (await browserContext.cookies()).find((cookie) => /^(?:__Secure-)?supplygrid\.session_token$/.test(cookie.name));
    assert.ok(session);
    assert.equal(session.httpOnly, true);
    assert.equal(session.secure, origin.startsWith("https:"));
    assert.equal(session.name.startsWith("__Secure-"), origin.startsWith("https:"));
    assert.equal(session.sameSite, "Lax");
    assert.equal(session.path, "/");
    assert.equal(session.domain, "127.0.0.1");
    assert.equal(await page.evaluate(({ name, value }) => document.cookie.includes(name) ||
      [...Object.values(localStorage), ...Object.values(sessionStorage)].some((entry) => entry.includes(value)),
    { name: session.name, value: session.value }), false);
    await page.reload();
    await heading("My profile");
    await page.getByLabel("Full name").fill("Updated Edge fixture");
    await page.getByRole("button", { name: "Save changes" }).click();
    await page.getByRole("status").getByText("Profile saved.").waitFor();
    await goto("/settings/security");
    await heading("Security & sessions");
    await page.getByRole("table", { name: "Active sessions" }).getByText("Current session", { exact: true }).waitFor();
    await page.getByRole("button", { name: "Revoke", exact: true }).click();
    await page.getByRole("dialog", { name: "Revoke session?" }).waitFor();
    await page.keyboard.press("Escape");
    await page.getByRole("dialog").waitFor({ state: "hidden" });
    const otherContext = await browser.newContext({ ignoreHTTPSErrors: true });
    const otherPage = await otherContext.newPage();
    try {
      await otherPage.goto(origin + "/login");
      await otherPage.getByLabel("Email", { exact: true }).fill(email);
      await otherPage.getByLabel("Password", { exact: true }).fill(password);
      await otherPage.getByRole("button", { name: "Sign in", exact: true }).click();
      await otherPage.getByRole("heading", { name: "Choose your workspace", exact: true }).waitFor();
      await otherPage.getByRole("link", { name: "My account" }).click();
      await otherPage.getByRole("heading", { name: "My profile", exact: true }).waitFor();
      await page.reload();
      await page.getByRole("button", { name: "Revoke other sessions", exact: true }).click();
      await page.getByRole("dialog").getByRole("button", { name: "Revoke other sessions", exact: true }).click();
      await page.getByRole("status").getByText("Other sessions revoked.").waitFor();
      await otherPage.goto(origin + "/settings/profile");
      await otherPage.getByRole("heading", { name: "Welcome back", exact: true }).waitFor();
    } finally {
      await otherContext.close();
    }

    stage = "forgot password, one-use reset, old session denial and logout";
    await goto("/forgot-password");
    await heading("Reset your password");
    await page.getByLabel("Email", { exact: true }).fill(email);
    await page.getByRole("button", { name: "Send reset link" }).click();
    await page.getByRole("status").getByText(/If an eligible account exists/).waitFor();
    await page.goto(await mailbox("reset"));
    await heading("Choose a new password");
    await page.getByLabel("New password", { exact: true }).fill(nextPassword);
    await page.getByLabel("Confirm password").fill(nextPassword);
    await page.getByRole("button", { name: "Set new password" }).click();
    await page.getByRole("status").getByText(/Your password was updated/).waitFor();
    await goto("/settings/security");
    await heading("Welcome back");
    await signIn(nextPassword);
    await page.getByRole("button", { name: "Sign out" }).click();
    await heading("Welcome back");
    assert.equal((await browserContext.cookies()).some((cookie) => cookie.name === session.name), false);
    await goto("/settings/profile");
    await heading("Welcome back");
  } catch {
    assert.fail(`F02 browser proof failed during ${stage}. Credential-bearing diagnostics withheld.`);
  } finally {
    await browser.close();
  }
});
