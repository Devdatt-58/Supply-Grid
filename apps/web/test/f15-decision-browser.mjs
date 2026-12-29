
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { inventoryHttpFixture } from '../../api/test/f07-http-fixtures.mjs';
import { confirm, preview, terminal } from '../../api/test/f14-http-fixtures.mjs';

test('F15 production browser shows scoped stockout evidence and links to it from the inbox', { timeout: 120_000 }, async () => {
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
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const button = name => page.getByRole('button', { name, exact: true });
  try {
    await page.goto(new URL('/login', f.origin).href);
    await page.getByLabel('Email', { exact: true }).fill(f.owner.email);
    await page.getByLabel('Password', { exact: true }).fill(f.owner.password);
    await button('Sign in').click();
    await page.getByRole('heading', { name: 'Choose your workspace' }).waitFor();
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
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
});
