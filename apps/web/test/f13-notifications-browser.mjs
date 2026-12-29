import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {test} from 'node:test';
import {pathToFileURL} from 'node:url';
import {inventoryHttpFixture} from '../../api/test/f07-http-fixtures.mjs';

test('F13 authenticated production browser shows live counts, preferences, and workspace isolation',{timeout:100_000},async()=>{
  const f=await inventoryHttpFixture('127.0.0.24');
  const other=await f.workspace(f.owner);
  const variant=await f.product('NOTICE-BROWSER');
  await f.move(f.owner,'policies',200,{warehouseId:f.central.id,variantId:variant.variantId,minShelfLife:0,reorderPoint:'60'},randomUUID(),'PUT');
  const {AUTH_TEST_PLAYWRIGHT_MODULE:module,AUTH_TEST_BROWSER_EXECUTABLE:executablePath}=process.env;
  const {chromium}=await import(pathToFileURL(module).href);
  const browser=await chromium.launch({executablePath,headless:true,args:['--disable-background-networking']});
  const page=await browser.newPage({viewport:{width:390,height:844}});
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  const go=path=>page.goto(new URL(path,f.origin).href);
  try {
    await go('/login');
    await page.getByLabel('Email',{exact:true}).fill(f.owner.email);
    await page.getByLabel('Password',{exact:true}).fill(f.owner.password);
    await page.getByRole('button',{name:'Sign in',exact:true}).click();
    await page.getByRole('heading',{name:'Choose your workspace'}).waitFor();
    await go(`/${f.org.slug}/dashboard`);
    await page.getByRole('link',{name:'Notifications',exact:true}).waitFor();
    await f.move(f.owner,'opening-stock',201,f.opening(variant,f.central.id,{accepted:'40',quarantined:'0'}));
    await page.getByRole('link',{name:'Notifications, 1 unread',exact:true}).click({timeout:45_000});
    await page.getByRole('link',{name:'Stock is at or below its reorder point',exact:true}).waitFor();
    await page.getByRole('button',{name:'Mark as read',exact:true}).click();
    await page.getByRole('cell',{name:'Read',exact:true}).waitFor();
    await page.getByRole('link',{name:'Notification preferences',exact:true}).click();
    const option=page.getByRole('checkbox',{name:'Stock is at or below its reorder point email',exact:true});
    const saved=page.waitForResponse(response=>response.request().method()==='PATCH'&&new URL(response.url()).pathname.endsWith('/notification-preferences'));
    await option.click();
    assert.equal((await saved).status(),200);
    await page.getByRole('checkbox',{name:'Stock is at or below its reorder point email',exact:true,checked:true}).waitFor();
    const socketRoute='**/api/realtime/socket.io/**';
    await page.route(socketRoute,route=>route.abort());
    await go(`/${other.slug}/notifications`);
    await page.getByText('No notifications',{exact:true}).waitFor();
    await page.getByText('Reconnecting to notifications…',{exact:true}).waitFor();
    await page.unroute(socketRoute);
    await page.getByText('Reconnecting to notifications…',{exact:true}).waitFor({state:'hidden',timeout:30_000});
    assert.equal(await page.getByText('No notifications',{exact:true}).count(),1);
    assert.deepEqual(errors,[]);
  } finally { await browser.close(); }
});
