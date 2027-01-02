import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { withTenantFixtureMigrator } from '../../../packages/database/dist/tests/tenant-fixtures.js';
import { inventoryHttpFixture } from './f07-http-fixtures.mjs';
import { terminal } from './f14-http-fixtures.mjs';

test('F17 reconciles scoped lot valuation, date bounds, capacity gaps and private CSV snapshots', { timeout: 120_000 }, async (context) => {
  const f = await inventoryHttpFixture('127.0.0.27');
  const sku = await f.product('ANALYTICS-KNOWN');
  const site = `${f.root}/warehouses/${f.central.id}`;
  const { version, address, timezone } = await f.expect(site, f.owner, 200);
  await f.expect(site, f.owner, 200, { method: 'PATCH', body: {
    name: '=1+1 Warehouse', address, timezone, version, capacity: { dimension: 'volume', unit: 'L', value: '10' },
  } });
  await f.move(f.owner, 'opening-stock', 201, f.opening(sku, f.central.id, { accepted: '90', quarantined: '10' }));
  await f.move(f.owner, 'policies', 200, { warehouseId: f.central.id, variantId: sku.variantId, reorderPoint: '100', minShelfLife: 0 }, randomUUID(), 'PUT');
  const today = new Date().toLocaleDateString('sv-SE',{ timeZone: 'Asia/Kolkata' });
  const filters = { warehouseId: f.central.id, from: today, to: today };
  const query = new URLSearchParams(filters);
  const report = (name, actor = f.owner) => f.expect(`${f.root}/analytics/${name}?${query}`, actor, 200);
  const stock = await report('inventory');
  assert.equal(stock.snapshot.timezone, 'Asia/Kolkata');
  assert.equal(stock.snapshot.from, today);
  assert.deepEqual([stock.totals.inventoryValue,stock.totals.usableValue,stock.totals.unusableValue,stock.totals.lowStock], ['200.00','180.00','20.00','1']);
  assert.deepEqual([stock.rows[0].values.physical,stock.rows[0].values.available,stock.rows[0].values.unusable], ['100','90','10']);
  const visible = await report('inventory', f.staff);
  assert.equal(visible.totals.inventoryValue, null);
  assert.equal(visible.rows[0].values.inventoryValue, null);
  const limited = await report('inventory', f.sales);
  assert.equal(limited.rows[0].values.available, '90');
  assert.equal(limited.rows[0].values.physical, null);
  const warehouse = await report('warehouses');
  assert.equal(warehouse.rows[0].values.utilization, null);
  assert.equal(warehouse.rows[0].values.incomplete,'1');
  assert.equal((await report('turnover')).totals.turnover, '0.0000');
  assert.equal((await f.expect(`${f.root}/analytics/turnover?warehouseId=${f.north.id}`,f.owner,200)).totals.turnover,null);
  assert.equal((await report('stockouts')).totals.frequency, null);
  assert.deepEqual((await report('forecast-accuracy')).rows, []);
  const overview = await f.expect(`${f.root}/dashboard/overview?${query}`, f.owner, 200);
  assert.equal(overview.metrics.inventoryValue, stock.totals.inventoryValue);
  const restrictedOverview = await f.expect(`${f.root}/dashboard/overview?${query}`, f.sales, 200);
  assert.equal(restrictedOverview.metrics.inventoryValue, null);
  await f.expect(`${f.root}/analytics/inventory?warehouseId=${f.north.id}`, f.staff, 403);
  await f.expect(`${f.root}/analytics/suppliers?${query}`, f.staff, 403);
  await f.expect(`${f.root}/analytics/inventory?from=2026-12-30&to=2026-12-29`, f.owner, 422);
  const other = await f.workspace(f.ops);
  await f.expect(`/api/v1/organizations/${other.id}/analytics/inventory?${query}`, f.owner, 404);

  const submit = (name, actor, scope = filters, key = randomUUID()) => f.expect(`${f.root}/reports/exports`, actor, 202,
    { key, body: { report: name, filters: scope } });
  const download = async (job, actor) => {
    const result = await terminal({ ...f, owner: actor }, job);
    await f.expect(`${f.root}/exports/${result.id}`, actor, 200);
    const asset = `${f.root}/files/${result.result.fileId}/download`;
    const { url } = await f.expect(asset, actor, 200);
    assert.equal(new URL(url).hostname, '127.0.0.1');
    const response = await fetch(url, { signal: AbortSignal.timeout(10000), redirect: 'error' });
    assert.equal(response.status,200);
    return { csv: await response.text(), asset, result };
  };
  const key = randomUUID();
  const request = await submit('inventory',f.owner,filters,key);
  assert.equal((await submit('inventory',f.owner,filters,key)).id, request.id);
  const inventoryFile = await download(request,f.owner);
  assert.ok(inventoryFile.csv.includes('"inventoryValue"'));
  assert.ok(inventoryFile.csv.includes(`"${stock.totals.inventoryValue}"`));
  await f.expect(inventoryFile.asset,f.sales,404);
  const warehouseFile = await withTenantFixtureMigrator(async client => {
    assert.match(f.org.id,/^[a-f0-9-]{36}$/);
    await client.query(`CREATE FUNCTION public.f17_fixture_retry_file() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF EXISTS (SELECT FROM public.job_execution_records WHERE id=NEW.job_id AND attempts=1) THEN
          RAISE EXCEPTION USING ERRCODE='40001';
        END IF;
        RETURN NEW;
      END $$`);
    try {
      await client.query(`CREATE TRIGGER f17_fixture_retry_file BEFORE UPDATE OF state ON public.file_assets FOR EACH ROW
        WHEN (NEW.organization_id='${f.org.id}'::uuid AND NEW.purpose='analytics-export' AND NEW.state='ready')
        EXECUTE FUNCTION public.f17_fixture_retry_file()`);
      const file=await download(await submit('warehouses',f.owner),f.owner);
      assert.equal(file.result.attempts,2);
      const written=await client.query('SELECT state,report_content IS NULL AS cleared FROM public.file_assets WHERE job_id=$1',[file.result.id]);
      assert.deepEqual(written.rows,[{state:'ready',cleared:true}]);
      return file;
    } finally {
      await client.query('DROP TRIGGER IF EXISTS f17_fixture_retry_file ON public.file_assets');
      await client.query('DROP FUNCTION public.f17_fixture_retry_file()');
    }
  });
  assert.ok(warehouseFile.csv.includes(`"'=1+1 Warehouse"`));
  assert.ok(!warehouseFile.csv.includes('"=1+1 Warehouse"'));
  const scopedFile = await download(await submit('inventory',f.staff),f.staff);

  const businessDayStart = await withTenantFixtureMigrator(async client => {
    const sql = `SELECT $1::date::timestamp AT TIME ZONE 'Asia/Kolkata' AS start`;
    return (await client.query(sql,[today])).rows[0].start.toISOString();
  });
  assert.ok(businessDayStart.endsWith('T18:30:00.000Z'));
  await withTenantFixtureMigrator(async client => {
    await client.query('BEGIN');
    try {
      await client.query('SET LOCAL ROLE supplygrid_test_tenant_bootstrap');
      await client.query("SELECT set_config('app.organization_id',$1,true)",[f.org.id]);
      const result=await client.query(`EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)
        SELECT b.variant_id,sum(b.physical::numeric*b.unit_cost/v.base_per_unit)
        FROM public.stock_batches b JOIN public.product_variants v ON (v.organization_id,v.id)=(b.organization_id,b.variant_id)
        WHERE b.organization_id=$1 AND b.warehouse_id=$2 AND b.physical>0 GROUP BY b.variant_id`,[f.org.id,f.central.id]);
      const plan=result.rows[0]['QUERY PLAN'][0];
      const scans=[];
      function visit(node) {
        if (node['Relation Name']) scans.push({ relation:node['Relation Name'],type:node['Node Type'],index:node['Index Name'],rows:node['Actual Rows'] });
        for (const child of node.Plans ?? []) visit(child);
      }
      visit(plan.Plan);
      context.diagnostic(JSON.stringify({ report:'scoped lot valuation', planningMs:plan['Planning Time'],
        executionMs:plan['Execution Time'], sharedHits:plan.Plan['Shared Hit Blocks'], scans }));
    } finally { await client.query('ROLLBACK'); }
    await client.query(`CREATE FUNCTION public.f17_fixture_hold() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN NEW.available_at:=clock_timestamp()+interval '10 minutes'; RETURN NEW; END $$`);
    try {
      assert.match(f.org.id,/^[a-f0-9-]{36}$/);
      await client.query(`CREATE TRIGGER f17_fixture_hold BEFORE INSERT ON public.job_execution_records FOR EACH ROW
        WHEN (NEW.organization_id='${f.org.id}'::uuid AND NEW.type='report.export') EXECUTE FUNCTION public.f17_fixture_hold()`);
      const revoked = await submit('inventory',f.staff);
      await f.assign(f.staffId,[f.north.id]);
      await f.expect(scopedFile.asset,f.staff,404);
      await client.query('UPDATE public.job_execution_records SET available_at=clock_timestamp() WHERE id=$1',[revoked.id]);
      let row;
      for (let attempt=0; attempt<45; attempt++) {
        row=(await client.query('SELECT state,error FROM public.job_execution_records WHERE id=$1',[revoked.id])).rows[0];
        if (row?.state==='failed') break;
        await delay(500);
      }
      assert.deepEqual(row,{state:'failed',error:'authority_lost'});
      assert.equal((await client.query('SELECT id FROM public.file_assets WHERE job_id=$1',[revoked.id])).rowCount,0);
      await f.expect(`${f.root}/exports/${revoked.id}`,f.staff,404);
    } finally {
      await client.query('DROP TRIGGER IF EXISTS f17_fixture_hold ON public.job_execution_records');
      await client.query('DROP FUNCTION public.f17_fixture_hold()');
    }
  });
});

test('F17 measures and reconciles a multi-warehouse inventory report with 960 operational lot layers', { timeout: 180_000 }, async (context) => {
  const f=await inventoryHttpFixture('127.0.0.29');
  const warehouses=[f.central,f.north];
  for (const code of ['EAST','WEST']) warehouses.push(await f.expect(`${f.root}/warehouses`,f.owner,201,{ key:randomUUID(),body:{
    code,name:`${code} report fixture`,address:{ line1:'15 River Road',locality:'Indore',country:'IN' },
  } }));
  const skus=Array.from({length:6},(_,i)=>`REPORT-PERF-${i+1}`);
  for (const sku of skus) await f.product(sku,{batchTracking:true});
  const csv=['SKU,Basis,Accepted,Quarantine,Batch,Cost',...skus.flatMap(sku=>Array.from({length:40},(_,i)=>
    `${sku},base,2,1,LOT-${i+1},2.00`))].join('\n');
  const map={sku:0,basis:1,accepted:2,quarantined:3,batchCode:4,unitCost:5};
  for (const warehouse of warehouses) {
    const preview=await f.upload(csv,map,200,f.owner,warehouse.id);
    await f.move(f.owner,`opening-stock/imports/${preview.id}/confirm`,200,{confirmed:true});
  }
  const view=await f.expect(`${f.root}/analytics/inventory`,f.owner,200);
  assert.equal(view.rows.length,24);
  assert.equal(view.totals.inventoryValue,'5760.00');
  assert.equal(view.totals.unusableValue,'1920.00');
  await withTenantFixtureMigrator(async client=>{
    await client.query('BEGIN');
    try {
      await client.query('SET LOCAL ROLE supplygrid_test_tenant_bootstrap');
      await client.query("SELECT set_config('app.organization_id',$1,true)",[f.org.id]);
      const actor=(await client.query('SELECT owner_membership_id FROM public.organizations WHERE id=$1',[f.org.id])).rows[0].owner_membership_id;
      for (const ids of [[f.central.id],warehouses.map(row=>row.id)]) {
        const result=await client.query(`EXPLAIN (ANALYZE,BUFFERS,FORMAT JSON)
          SELECT key,body FROM public.f17_inventory($1,$2,$3,true,true,'Asia/Kolkata','INR',statement_timestamp())`,[f.org.id,actor,ids]);
        const details=result.rows[0]['QUERY PLAN'][0];
        const scans=[];
        function visit(node) {
          if (node['Relation Name']==='stock_batches') scans.push({ type:node['Node Type'],index:node['Index Name'],rows:node['Actual Rows'] });
          for (const child of node.Plans ?? []) visit(child);
        }
        visit(details.Plan);
        context.diagnostic(JSON.stringify({ warehouses:ids.length, lotLayers:ids.length*240,
          planningMs:details['Planning Time'], executionMs:details['Execution Time'], sharedHits:details.Plan['Shared Hit Blocks'], scans }));
      }
    } finally { await client.query('ROLLBACK'); }
  });
});
