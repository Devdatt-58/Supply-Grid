import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { inventoryHttpFixture } from '../../api/test/f07-http-fixtures.mjs';

test('F12 production browser maps and confirms a private catalog import',{timeout:90_000},async()=>{
  const f=await inventoryHttpFixture('127.0.0.21');
  const {AUTH_TEST_PLAYWRIGHT_MODULE:module,AUTH_TEST_BROWSER_EXECUTABLE:executablePath}=process.env;
  assert.ok(module&&executablePath);
  const {chromium}=await import(pathToFileURL(module).href);
  const browser=await chromium.launch({executablePath,headless:true,args:['--disable-background-networking']});
  const page=await browser.newPage({viewport:{width:390,height:844}});
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  const button=name=>page.getByRole('button',{name,exact:true});
  const link=name=>page.getByRole('link',{name,exact:true});
  try {
    await page.goto(new URL('/login',f.origin).href);
    await page.getByLabel('Email',{exact:true}).fill(f.owner.email);
    await page.getByLabel('Password',{exact:true}).fill(f.owner.password);
    await button('Sign in').click();
    await page.getByRole('heading',{name:'Choose your workspace'}).waitFor();
    await page.goto(new URL(`/${f.org.slug}/jobs/import`,f.origin).href);
    await page.getByLabel('CSV file',{exact:true}).setInputFiles({name:'catalog.csv',mimeType:'text/csv',
      buffer:Buffer.from('Name,SKU,Unit code\nJob browser product,JOB-BROWSER,PCS\n')});
    await button('Map CSV columns').click();
    await button('Validate and preview').click();
    await link('View validation progress').click();
    await page.getByRole('table',{name:'Validated product sample'}).getByText('JOB-BROWSER',{exact:true}).waitFor({timeout:50_000});
    await button('Confirm validated import').click();
    await link('View import progress').click();
    await page.getByText('1 product imported',{exact:true}).waitFor({timeout:50_000});
    assert.deepEqual(errors,[]);
  } finally { await browser.close(); }
});
