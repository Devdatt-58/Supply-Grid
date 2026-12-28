import assert from "node:assert/strict";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { inventoryHttpFixture } from "../../api/test/f07-http-fixtures.mjs";

test("F09 authenticated production purchases, approval, inspection and returns", async () => {
  const f = await inventoryHttpFixture("127.0.0.16");
  const supplier = await f.expect(f.root + "/suppliers", f.owner, 201, { body: {
    name: "Browser Procurement Supplier", contactName: null, email: null, phone: null, address: null, gstin: null, paymentTerms: "Net 10",
  } });
  const product = await f.product("PROCURE-BROWSER");
  const mapping = await f.expect(`${f.root}/suppliers/${supplier.id}/products`, f.owner, 201, { body: {
    variantId: product.variantId, supplierSku: "BROWSER-PO", unitPrice: "2.0001", currency: "INR", minimum: "1", multiple: "1", active: true, leadDays: 3,
  } });
  const { AUTH_TEST_PLAYWRIGHT_MODULE: module, AUTH_TEST_BROWSER_EXECUTABLE: executablePath } = process.env;
  assert.ok(module && executablePath);
  const { chromium } = await import(pathToFileURL(module).href);
  const browser = await chromium.launch({ executablePath, headless: true, args: ["--disable-background-networking"] });
  const owner = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const approver = await browser.newPage({ viewport: { width: 1100, height: 850 } });
  const staff = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const errors = [];
  for (const page of [owner, approver, staff]) page.on("pageerror", (error) => errors.push(error.message));
  const base = `/${f.org.slug}/purchases`;
  const goto = (page, path) => page.goto(new URL(path, f.origin).href);
  const button = (page, name) => page.getByRole("button", { name, exact: true });
  const link = (page, name) => page.getByRole("link", { name, exact: true });
  async function signIn(page, account) {
    await goto(page, "/login");
    await page.getByLabel("Email", { exact: true }).fill(account.email);
    await page.getByLabel("Password", { exact: true }).fill(account.password);
    await button(page, "Sign in").click();
    await page.getByRole("heading", { name: "Choose your workspace" }).waitFor();
  }
  async function confirm(page, action, evidence) {
    await button(page, action).click();
    if (evidence) await page.getByRole("dialog").getByLabel("Reason", { exact: true }).fill(evidence);
    await button(page, "Confirm decision").click();
  }
  try {
    await signIn(owner, f.owner);
    await goto(owner, base + "/approval-limits");
    await owner.getByLabel("Warehouse", { exact: true }).selectOption(f.central.id);
    await owner.getByLabel("Operations manager", { exact: true }).selectOption(f.opsId);
    await owner.getByLabel("Maximum (INR)", { exact: true }).fill("100");
    await button(owner, "Save limit").click();
    await owner.getByText("Approval limits updated.").waitFor();

    await goto(owner, base + "/new");
    await owner.getByLabel("Supplier", { exact: true }).selectOption(supplier.id);
    await owner.getByLabel("Warehouse", { exact: true }).selectOption(f.central.id);
    await owner.getByLabel("Supplier product 1", { exact: true }).selectOption(mapping.id);
    await owner.getByLabel("Quantity (base units)", { exact: true }).fill("10");
    await owner.getByLabel("Purchase notes", { exact: true }).fill("Browser commercial notes");
    await button(owner, "Save draft").click();
    await owner.getByRole("heading", { name: "PO-00000001", exact: true }).waitFor();
    const orderPath = new URL(owner.url()).pathname;
    await confirm(owner, "Submit for approval");
    await owner.getByText("pending approval", { exact: true }).waitFor();

    await signIn(approver, f.ops);
    await goto(approver, base + "/approvals");
    await link(approver, "PO-00000001").click();
    await confirm(approver, "Approve purchase order", "Checked commercial terms");
    await approver.getByText("approved", { exact: true }).waitFor();
    await goto(owner, orderPath);
    await confirm(owner, "Mark as issued");
    await owner.getByText("sent", { exact: true }).waitFor();

    await signIn(staff, f.staff);
    await goto(staff, orderPath);
    await link(staff, "Record goods receipt").click();
    await staff.getByLabel("Supplier document number").fill("BROWSER-GRN");
    await staff.getByLabel("Accepted quantity", { exact: true }).fill("7");
    await staff.getByLabel("Quarantined quantity", { exact: true }).fill("2");
    await staff.getByLabel("Rejected without custody", { exact: true }).fill("1");
    await button(staff, "Record receipt").click();
    await staff.getByRole("heading", { name: "GRN-00000001", exact: true }).waitFor();
    const receiptPath = new URL(staff.url()).pathname;
    await button(staff, "Resolve inspection").click();
    await staff.getByLabel("Inspection result", { exact: true }).selectOption("rejected");
    await staff.getByRole("dialog").getByLabel("Quantity (base units)", { exact: true }).fill("2");
    await staff.getByRole("dialog").getByLabel("Reason", { exact: true }).fill("Supplier quality check failed");
    await button(staff, "Save inspection result").click();
    await staff.getByText("+2 after inspection", { exact: true }).waitFor();
    assert.equal(await staff.getByText("Browser commercial notes").count(), 0);
    await staff.getByLabel("Theme", { exact: true }).selectOption("dark");
    await staff.waitForFunction(() => document.documentElement.classList.contains("dark"));
    assert.equal(await staff.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);

    await goto(owner, receiptPath);
    await button(owner, "Request purchase return").click();
    let lines = owner.getByRole("dialog");
    await lines.getByLabel("Receipt lot", { exact: true }).selectOption({ label: "PROCURE-BROWSER · Rejected after inspection" });
    await lines.getByLabel("Quantity (base units)", { exact: true }).fill("2");
    await button(owner, "Add return line").click();
    lines = owner.getByRole("group", { name: "Return line 2", exact: true });
    await lines.getByLabel("Receipt lot", { exact: true }).selectOption({ label: "PROCURE-BROWSER · Accepted on receipt" });
    await lines.getByLabel("Quantity (base units)", { exact: true }).fill("1");
    await owner.getByRole("dialog").getByLabel("Reason", { exact: true }).fill("Supplier accepted the return");
    await button(owner, "Save return request").click();
    await owner.getByText("PR-00000001", { exact: true }).waitFor();

    await goto(approver, orderPath + "/returns");
    await confirm(approver, "Approve return", "Checked both receipt lots");
    await approver.getByRole("cell", { name: "approved", exact: true }).waitFor();
    await goto(staff, orderPath + "/returns");
    await confirm(staff, "Execute return", "Both lots handed to the supplier");
    await staff.getByRole("cell", { name: "executed", exact: true }).waitFor();
    await goto(owner, orderPath);
    await confirm(owner, "Close purchase order", "The outstanding quantity was cancelled");
    await owner.getByText("closed", { exact: true }).waitFor();
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
});
