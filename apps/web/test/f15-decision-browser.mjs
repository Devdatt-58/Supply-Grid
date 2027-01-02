
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { inventoryHttpFixture } from '../../api/test/f07-http-fixtures.mjs';
import { confirm, preview, terminal } from '../../api/test/f14-http-fixtures.mjs';

test('F15 and F16 production browser shows scoped evidence and supports mobile recommendation review', { timeout: 150_000 }, async (context) => {
  const f = await inventoryHttpFixture('127.0.0.25');
  const sku = 'DECISION-BROWSER';
  const stock = await f.product(sku);
  await f.move(f.owner, 'opening-stock', 201, f.opening(stock, f.central.id, { accepted: '240', quarantined: '20' }));
  const end = Date.parse(new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Kolkata' }) + 'T00:00:00Z');
  const rows = Array.from({ length: 80 }, (_, index) =>
    `${sku},${new Date(end - (80 - index) * 86_400_000).toISOString().slice(0, 10)},40`);
  const job = await preview(f, ['sku,date,quantity', ...rows].join('\n'));
  await confirm(f, job.id);
  await terminal(f, await f.expect(`${f.root}/forecast-runs`, f.owner, 202, { key: randomUUID(),
    body: { warehouseId: f.central.id, variantId: stock.variantId, horizon: 30 } }));

  const { AUTH_TEST_PLAYWRIGHT_MODULE: module, AUTH_TEST_BROWSER_EXECUTABLE: executablePath } = process.env;
  assert.ok(module && executablePath);
  const { chromium } = await import(pathToFileURL(module).href);
  const browser = await chromium.launch({ executablePath, headless: true, args: ['--disable-background-networking'] });
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  page.setDefaultTimeout(15_000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const button = name => page.getByRole('button', { name, exact: true });
  try {
    await page.goto(new URL('/login', f.origin).href);
    await page.getByLabel('Email', { exact: true }).fill(f.owner.email);
    await page.getByLabel('Password', { exact: true }).fill(f.owner.password);
    await button('Sign in').click();
    await page.getByRole('heading', { name: 'Choose your workspace' }).waitFor();
    await page.goto(new URL(`/${f.org.slug}/dashboard?warehouseId=${f.central.id}`, f.origin).href);
    await page.getByRole('heading', { name: /Demand forecast.*DECISION-BROWSER.*Central inventory warehouse/ }).waitFor();
    await page.goto(new URL(`/${f.org.slug}/analytics/forecast-accuracy?warehouseId=${f.central.id}`, f.origin).href);
    await page.getByRole('link', { name: sku, exact: true }).click();
    await page.waitForURL(url => url.pathname.endsWith(`/forecasting/${stock.variantId}`));
    await page.getByLabel('SKU', { exact: true }).waitFor();
    assert.equal(await page.getByLabel('Warehouse', { exact: true }).inputValue(), f.central.id);
    assert.equal(await page.getByLabel('SKU', { exact: true }).inputValue(), stock.variantId);
    await page.goto(new URL(`/${f.org.slug}/forecasting/replenishment`, f.origin).href);
    await page.getByLabel('Warehouse', { exact: true }).selectOption(f.central.id);
    await page.getByLabel('SKU', { exact: true }).selectOption(stock.variantId);
    await button('Recompute recommendations').click();
    await page.getByRole('heading', { name: 'Projected stockout' }).waitFor({ timeout: 45_000 });
    await page.getByText('Review evidence', { exact: true }).click();
    await page.getByText('Confirmed receipts arrive at the beginning of their scheduled business date.', { exact: true }).waitFor();
    assert.equal(await page.getByRole('button', { name: /approve|create draft|execute/i }).count(), 0);
    await page.goto(new URL(`/${f.org.slug}/notifications`, f.origin).href);
    await page.getByRole('link', { name: 'Recommendation ready for review' }).first().click();
    await page.getByRole('heading', { name: 'Recommendation evidence' }).waitFor();
    await page.getByRole('heading', { name: 'Projected stockout' }).waitFor();
    await page.goto(new URL(`/${f.org.slug}/action-center`, f.origin).href);
    await page.getByRole('heading', { name: 'Action Center', exact: true }).waitFor();
    await page.getByLabel('Warehouse', { exact: true }).selectOption(f.central.id);
    await page.getByLabel('Priority', { exact: true }).selectOption('2');
    await page.getByLabel('Type', { exact: true }).selectOption('stockout');
    await page.getByRole('link', { name: sku, exact: true }).click();
    await button('Approve recommendation').click();
    const form = page.getByRole('dialog');
    await form.getByLabel('Reason').fill('Reviewed the shortage evidence');
    await form.getByRole('button', { name: 'Approve recommendation', exact: true }).click();
    await page.getByRole('status').filter({ hasText: 'Approved' }).waitFor();
    await page.getByRole('heading', { name: 'Audit timeline' }).waitFor();
    await page.getByText('Reviewed the shortage evidence', { exact: true }).waitFor();
    assert.equal(await button('Revalidate and create draft').count(), 0);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
    assert.deepEqual(errors, []);
  } catch (error) {
    try {
      context.diagnostic(`Screen headings: ${(await page.getByRole('heading').allTextContents()).join(', ')}`);
      context.diagnostic(`Alerts: ${(await page.getByRole('alert').allTextContents()).join(', ')}`);
    } catch {
      context.diagnostic('Screen diagnostics were unavailable during navigation.');
    }
    throw error;
  } finally {
    await browser.close();
  }
});
