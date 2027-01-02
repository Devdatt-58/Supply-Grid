import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { inventoryHttpFixture } from '../../api/test/f07-http-fixtures.mjs';

test('F17 production mobile dashboard and filtered reports show authorized real totals and request a private export', { timeout: 120_000 }, async () => {
  const f = await inventoryHttpFixture('127.0.0.28');
  const sku = await f.product('REPORT-BROWSER');
  await f.move(f.owner,'opening-stock',201,f.opening(sku,f.central.id,{accepted:'90',quarantined:'10'}));
  const { AUTH_TEST_PLAYWRIGHT_MODULE: module, AUTH_TEST_BROWSER_EXECUTABLE: executablePath } = process.env;
  assert.ok(module && executablePath);
  const { chromium } = await import(pathToFileURL(module).href);
  const browser = await chromium.launch({ executablePath,headless:true,args:['--disable-background-networking'] });
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  page.setDefaultTimeout(15_000);
  try {
    await page.goto(new URL('/login',f.origin).href);
    await page.getByLabel('Email',{exact:true}).fill(f.owner.email);
    await page.getByLabel('Password',{exact:true}).fill(f.owner.password);
    await page.getByRole('button',{ name:'Sign in',exact:true }).click();
    await page.getByRole('heading',{name:'Choose your workspace'}).waitFor();
    await page.goto(new URL(`/${f.org.slug}/dashboard`,f.origin).href);
    await page.getByRole('heading',{name:'Operations overview'}).waitFor();
    await page.getByLabel('Warehouse',{exact:true}).selectOption(f.central.id);
    await page.getByRole('button',{name:'Apply filters'}).click();
    await page.waitForURL(url=>url.searchParams.get('warehouseId')===f.central.id);
    const value = page.getByRole('link',{name:/Physical inventory value.*INR 200\.00/});
    await value.click();
    assert.equal(new URL(page.url()).searchParams.get('warehouseId'),f.central.id);
    await page.getByRole('table',{name:'Inventory results'}).waitFor();
    await page.getByRole('link',{name:'REPORT-BROWSER',exact:true}).waitFor();
    await page.getByRole('button',{name:'Export CSV',exact:true}).click();
    await page.getByRole('link',{name:'View export progress'}).click();
    await page.getByRole('heading',{name:'Analytics export',exact:true}).waitFor();
    await page.getByRole('button',{name:'Request download link'}).click({ timeout:45_000 });
    await page.getByRole('link',{name:'Download private CSV'}).waitFor();
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),true);
  } finally {
    await browser.close();
  }
});
