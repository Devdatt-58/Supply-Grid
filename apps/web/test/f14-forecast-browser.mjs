
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { inventoryHttpFixture } from '../../api/test/f07-http-fixtures.mjs';

test('F14 production browser imports history and recomputes a scoped forecast', { timeout: 120_000 }, async () => {
  const f = await inventoryHttpFixture('127.0.0.23');
  const variant = await f.product('FORECAST-BROWSER');
  const { AUTH_TEST_PLAYWRIGHT_MODULE: module, AUTH_TEST_BROWSER_EXECUTABLE: executablePath } = process.env;
  assert.ok(module && executablePath);
  const { chromium } = await import(pathToFileURL(module).href);
  const browser = await chromium.launch({ executablePath, headless: true, args: ['--disable-background-networking'] });
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const button = name => page.getByRole('button', { name, exact: true });
  const base = `/${f.org.slug}/forecasting`;
  const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Kolkata' });
  const start = Date.parse(today + 'T00:00:00Z');
  const rows = Array.from({ length: 80 }, (_, index) => {
    const date = new Date(start - (80 - index) * 86_400_000).toISOString().slice(0, 10);
    return `FORECAST-BROWSER,${date},25`;
  });
  try {
    await page.goto(new URL('/login', f.origin).href);
    await page.getByLabel('Email', { exact: true }).fill(f.owner.email);
    await page.getByLabel('Password', { exact: true }).fill(f.owner.password);
    await button('Sign in').click();
    await page.getByRole('heading', { name: 'Choose your workspace' }).waitFor();
    await page.goto(new URL(`${base}/import`, f.origin).href);
    await page.getByRole('heading', { name: 'Demand forecasting' }).waitFor();
    await page.getByLabel('Warehouse', { exact: true }).selectOption(f.central.id);
    await page.getByLabel('CSV file').setInputFiles({ name: 'history.csv', mimeType: 'text/csv',
      buffer: Buffer.from(['sku,date,quantity', ...rows].join('\n')) });
    await page.getByLabel('Source', { exact: true }).fill('Verified daily records');
    await button('Validate and preview').click();
    await page.getByRole('link', { name: 'Review validation' }).click();
    await button('Confirm validated import').click({ timeout: 45_000 });
    await page.getByRole('link', { name: 'View import progress' }).click();
    await page.getByText('80 demand rows imported').waitFor({ timeout: 45_000 });
    await page.goto(new URL(base, f.origin).href);
    await page.getByLabel('Warehouse', { exact: true }).selectOption(f.central.id);
    await page.getByLabel('SKU', { exact: true }).selectOption(variant.variantId);
    await page.getByLabel('Forecast horizon').selectOption('7');
    await button('Recompute forecast').click();
    await page.getByRole('table', { name: 'Chronological holdout metrics' }).getByText('naive · Selected', { exact: true }).waitFor({ timeout: 45_000 });
    await page.getByRole('img', { name: 'Daily observed demand and forecast in base units' }).waitFor();
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
});
