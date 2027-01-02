
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { withLocalClient } from '../../../packages/database/dist/scripts/connection.js';
import { assertIdentity } from '../../../packages/database/dist/scripts/target-guard.js';
import { withTenantFixtureMigrator } from '../../../packages/database/dist/tests/tenant-fixtures.js';
import { setTimeout as delay } from 'node:timers/promises';
import { inventoryHttpFixture } from './f07-http-fixtures.mjs';
import { confirm, preview, terminal } from './f14-http-fixtures.mjs';

const terms = { currency: 'INR', minimum: '20', multiple: '10', active: true };

async function recommend(f, input) {
  const key = randomUUID();
  for (let attempt = 0; attempt < 20; attempt++) {
    try {
      const accepted = await f.expect(`${f.root}/recommendation-runs`, f.owner, 202, { key, body: input });
      return terminal(f, accepted);
    } catch (error) {
      if (error.actual !== 409 || attempt === 19) throw error;
      await delay(500);
    }
  }
}

test('F15 and F16 reconcile recommendation evidence, lifecycle and purchase execution', { timeout: 240_000 }, async () => {
  const f = await inventoryHttpFixture('127.0.0.24');
  const sku = 'DECISION-FIXTURE';
  const unit = await f.expect(`${f.root}/units`, f.owner, 201, {
    body: { code: 'BOX', name: 'Box', description: '', dimension: 'count', numerator: '1', denominator: '1' },
  });
  const variant = await f.expect(`${f.root}/products`, f.owner, 201, {
    key: randomUUID(), body: { product: { name: sku, description: '', categoryId: null, brandId: null, hsn: null,
      batchTracking: false, expiryTracking: false },
    variant: { sku, barcode: null, unitId: unit.id, packMultiple: '5', weightMg: '1000', attributes: {},
      currency: null, purchasePrice: null, sellingPrice: null } },
  });
  const warehousePath = `${f.root}/warehouses/${f.central.id}`;
  const { name, address, timezone, version } = await f.expect(warehousePath, f.owner, 200);
  await f.expect(warehousePath, f.owner, 200, { method: 'PATCH', body: { name, address, timezone, version,
    capacity: { dimension: 'mass', unit: 'kg', value: '50' } } });
  await f.move(f.owner, 'opening-stock', 201, f.opening(variant, f.central.id, { accepted: '237', quarantined: '20' }));
  const input = { warehouseId: f.central.id, variantId: variant.variantId };
  const query = new URLSearchParams(input);
  const forecastPath = `${f.root}/forecasts?${query}`;
  const decisionPath = `${f.root}/recommendations?${query}`;
  const today = (await f.expect(forecastPath, f.owner, 200)).businessDate;
  const end = Date.parse(today + 'T00:00:00Z');
  const lines = Array.from({ length: 80 }, (_, index) =>
    `${sku},${new Date(end - (80 - index) * 86_400_000).toISOString().slice(0, 10)},40`);
  const historic = await preview(f, ['sku,date,quantity', ...lines].join('\n'));
  await confirm(f, historic.id);
  await terminal(f, await f.expect(`${f.root}/forecast-runs`, f.owner, 202, { key: randomUUID(), body: { ...input, horizon: 30 } }));
  const suppliers = [];
  for (const [label, unitPrice, leadDays] of [['A','100',7], ['B','110',2], ['C','95',10]]) {
    const supplier = await f.expect(`${f.root}/suppliers`, f.owner, 201, { body: { name: `Supplier ${label}`, contactName: null, email: null, phone: null, address: null, gstin: null, paymentTerms: null } });
    const mapping = await f.expect(`${f.root}/suppliers/${supplier.id}/products`, f.owner, 201, {
      body: { ...terms, variantId: variant.variantId, supplierSku: `ITEM-${label}`, unitPrice, leadDays },
    });
    suppliers.push({ supplier, mapping });
  }
  await receiveSupplierHistory(f, suppliers[1], today);
  const policy = { ...input, safetyStock: '80', reviewDays: 7, budget: '100000', transferTerms: [], supplierShelfLife: [],
    thresholds: { nearExpiryDays: 20, overstockCoverageDays: 45, slowMovingAgeDays: 75, deadStockDays: 100 } };
  await f.expect(`${f.root}/recommendation-policies`, f.ops, 403, { method: 'PUT', body: policy });
  assert.equal((await f.expect(`${f.root}/recommendation-policies`, f.owner, 200, { method: 'PUT', body: policy })).revision, 1);
  const inventoryPath = `${f.inventory}/balances?search=${sku}`;
  const availableBefore = await f.expect(inventoryPath, f.owner, 200);
  const purchasingBefore = await f.expect(`${f.root}/purchase-orders`, f.owner, 200);
  const transfersBefore = await f.expect(`${f.root}/transfers`, f.owner, 200);
  const initial = await recommend(f, input);
  const current = await f.expect(decisionPath, f.owner, 200);
  assert.equal(current.state, 'current');
  assert.equal(current.summary.available, '240');
  assert.equal(current.summary.coverageDays, 6);
  assert.equal(current.summary.daily.find(day => day.shortage !== '0').day, 7);
  const comparison = current.items.find(item => item.kind === 'supplier-comparison');
  assert.deepEqual(comparison.financial.suppliers.filter(supplier => supplier.excluded.length === 0).map(supplier => supplier.name), ['Supplier B']);
  assert.deepEqual(comparison.financial.suppliers.filter(supplier => supplier.name === 'Supplier B').map(supplier => ({
    samples: supplier.receivedOrders, lastPrice: supplier.lastPurchasePrice, onTime: supplier.onTimeRate,
    quality: supplier.acceptedQualityRate, rejected: supplier.rejectedUnits,
  })), [{ samples: 3, lastPrice: '110', onTime: 100, quality: 5, rejected: '57' }]);
  assert.ok(comparison.financial.suppliers.filter(supplier => supplier.name !== 'Supplier B').every(supplier => supplier.onTimeRate === null));
  const plan = current.items.find(item => item.kind === 'replenishment');
  assert.equal(plan.financial.supplierId, suppliers[1].supplier.id);
  assert.ok(plan.financial.estimatedCashOutlay);
  assert.equal(plan.evidence.reorderPoint, '160');
  assert.equal(plan.action.quantity, '200');

  const limited = await f.expect(decisionPath, f.staff, 200);
  assert.ok(limited.items.length);
  assert.ok(limited.items.every(item => item.financial === null && item.kind !== 'supplier-comparison'));
  await f.expect(`${f.root}/recommendations/${comparison.id}?${query}`, f.staff, 404);
  await f.expect(`${f.root}/recommendations?warehouseId=${f.north.id}&variantId=${variant.variantId}`, f.staff, 403);
  const other = await f.workspace(f.owner);
  await f.expect(`/api/v1/organizations/${other.id}/recommendations?${query}`, f.owner, 403);
  const notification = await f.expect(`${f.root}/notifications?type=recommendation.ready`, f.owner, 200);
  assert.ok(notification.items.some(item => item.resource === 'recommendation' && item.warehouseId === f.central.id));

  const duplicate = await recommend(f, input);
  assert.equal(duplicate.result.runId, initial.result.runId);
  assert.equal(duplicate.result.deduplicated, true);
  const action = (id, name, actor, status, body) => f.expect(`${f.root}/recommendations/${id}/${name}`, actor, status,
    { body: { reason: 'Reviewed controlled fixture', ...body } });
  const approvedBeforePriceChange = await action(plan.id, 'approve', f.owner, 200, { version: 1 });
  await f.expect(`${f.root}/supplier-products/${suppliers[1].mapping.id}`, f.owner, 200, { method: 'PATCH',
    body: { ...terms, supplierSku: 'ITEM-B', leadDays: 2, unitPrice: '115', version: 1 } });
  await action(plan.id, 'execute', f.owner, 409, { version: approvedBeforePriceChange.version });
  const stale = await f.expect(decisionPath, f.owner, 200);
  assert.equal(stale.state, 'stale');
  assert.equal(stale.items.find(item => item.kind === 'replenishment').state, 'stale');
  const refreshed = await recommend(f, input);
  assert.notEqual(refreshed.result.runId, initial.result.runId);
  const history = await f.expect(`${decisionPath}&history=true`, f.owner, 200);
  assert.ok(history.items.some(item => item.id === plan.id && item.state === 'superseded'));
  assert.deepEqual(await f.expect(inventoryPath, f.owner, 200), availableBefore);
  assert.deepEqual(await f.expect(`${f.root}/purchase-orders`, f.owner, 200), purchasingBefore);
  assert.deepEqual(await f.expect(`${f.root}/transfers`, f.owner, 200), transfersBefore);
  await verifySchedule(f, input);

  const page = await f.expect(`${f.root}/recommendations?warehouseId=${f.central.id}&search=${sku}&kind=replenishment&status=pending&limit=1`, f.owner, 200);
  const [candidate] = page.items;
  assert.ok(candidate && candidate.id !== plan.id);
  const path = `${f.root}/recommendations/${candidate.id}`;
  const detail = await f.expect(path, f.owner, 200);
  assert.equal(detail.runId, refreshed.result.runId);
  assert.equal(detail.item.forecastId, current.items.find(item => item.id === plan.id).forecastId);
  assert.equal((await f.expect(path, f.staff, 200)).item.financial, null);
  assert.equal((await f.expect(`${f.root}/recommendations/summary?kind=replenishment`, f.owner, 200)).pending, '1');
  await f.expect(`/api/v1/organizations/${other.id}/recommendations/${candidate.id}/execute`, f.owner, 404,
    { body: { version: 1, reason: 'Cross-tenant access test' } });
  await action(candidate.id, 'approve', f.staff, 403, { version: 1 });
  await action(candidate.id, 'approve', f.owner, 400, { version: 1, action: { kind: 'anything' } });
  const attempts = await Promise.allSettled([f.owner, f.owner].map(actor => action(candidate.id, 'approve', actor, 200, { version: 1 })));
  assert.equal(attempts.filter(attempt => attempt.status === 'fulfilled').length, 1);
  assert.equal(attempts.find(attempt => attempt.status === 'rejected').reason.actual, 409);
  const modified = await action(candidate.id, 'modify', f.owner, 200, { version: 2, quantity: '190' });
  assert.equal(modified.status, 'pending');
  await action(candidate.id, 'execute', f.owner, 409, { version: modified.version });
  const snoozed = await action(candidate.id, 'snooze', f.owner, 200, { version: modified.version,
    until: new Date(Date.now() + 180_000).toISOString() });
  await action(candidate.id, 'execute', f.owner, 409, { version: snoozed.version });
  await action(candidate.id, 'snooze', f.owner, 422, { version: snoozed.version,
    until: new Date(Date.now() + 86_400_000).toISOString() });
  const reviewable = await action(candidate.id, 'modify', f.owner, 200, { version: snoozed.version, quantity: '180' });
  const approved = await action(candidate.id, 'approve', f.owner, 200, { version: reviewable.version });
  await action(candidate.id, 'execute', f.ops, 403, { version: approved.version });
  await withTenantFixtureMigrator(async client => {
    assert.match(candidate.id, /^[a-f0-9-]{36}$/);
    await client.query(`CREATE FUNCTION public.f16_fixture_outcome_failure() RETURNS trigger LANGUAGE plpgsql
      AS $$ BEGIN RAISE EXCEPTION USING ERRCODE='SG409'; END $$`);
    try {
      await client.query(`CREATE TRIGGER f16_fixture_outcome_failure AFTER INSERT ON public.recommendation_outcomes
        FOR EACH ROW WHEN (NEW.recommendation_id='${candidate.id}'::uuid) EXECUTE FUNCTION public.f16_fixture_outcome_failure()`);
      await action(candidate.id, 'execute', f.owner, 409, { version: approved.version });
      assert.deepEqual(await f.expect(`${f.root}/purchase-orders`, f.owner, 200), purchasingBefore);
      assert.equal((await f.expect(path, f.owner, 200)).version, approved.version);
      assert.equal(await f.expect(`${path}/outcome`, f.owner, 200), null);
    } finally {
      await client.query('DROP TRIGGER IF EXISTS f16_fixture_outcome_failure ON public.recommendation_outcomes');
      await client.query('DROP FUNCTION public.f16_fixture_outcome_failure()');
    }
  });
  const results = await Promise.all([f.owner, f.owner].map(actor => action(candidate.id, 'execute', actor, 200, { version: approved.version })));
  assert.equal(results[0].outcome.id, results[1].outcome.id);
  assert.equal(results[0].outcome.fulfilled, '0');
  const linked = await f.expect(`${f.root}/purchase-orders/${results[0].outcome.id}`, f.owner, 200);
  assert.equal(linked.status, 'draft');
  assert.equal(linked.items[0].ordered, '180');
  assert.equal(linked.items[0].unitPrice, '115');
  await f.expect(`${f.root}/purchase-orders/${linked.id}/approve`, f.ops, 409,
    { key: randomUUID(), body: { version: linked.version, reason: 'Normal approval still required' } });
  assert.deepEqual(await f.expect(inventoryPath, f.owner, 200), availableBefore);
  const historyDetail = await f.expect(path, f.owner, 200);
  assert.deepEqual(historyDetail.history.map(row => row.action), ['approve','modify','snooze','modify','approve','execute']);
  assert.equal((await f.expect(`${path}/outcome`, f.owner, 200)).id, linked.id);
  const linkedPath = `${f.root}/purchase-orders/${linked.id}`;
  for (const [command, actor] of [['submit', f.owner], ['approve', f.ops], ['send', f.owner]]) {
    const { version } = await f.expect(linkedPath, f.owner, 200);
    await f.expect(`${linkedPath}/${command}`, actor, 200, { key: randomUUID(),
      body: command === 'approve' ? { version, reason: 'Verified linked purchase' } : { version } });
  }
  const sent = await f.expect(linkedPath, f.owner, 200);
  await f.expect(`${linkedPath}/receipts`, f.staff, 200, { key: randomUUID(), body: {
    version: sent.version, supplierDocument: 'F16-LINKED-RECEIPT',
    lines: [{ itemId: sent.items[0].id, accepted: '25', quarantined: '0', rejected: '0',
      batchCode: null, manufacturedOn: null, expiresOn: null }],
  } });
  const received = await f.expect(`${path}/outcome`, f.owner, 200);
  assert.equal(received.quantity, '180');
  assert.equal(received.fulfilled, '25');
  assert.equal(received.status, 'partially_received');

  async function approveCurrentPurchase() {
    await recommend(f,input);
    const view = await f.expect(decisionPath,f.owner,200);
    const next = view.items.find(item=>item.kind==='replenishment');
    assert.ok(next);
    const proposal = await f.expect(`${f.root}/recommendations/${next.id}`,f.owner,200);
    return { id: next.id, approval: await action(next.id,'approve',f.owner,200,{version:proposal.version}) };
  }
  const withStock = await approveCurrentPurchase();
  const latest = await f.expect(linkedPath,f.owner,200);
  await f.expect(`${linkedPath}/receipts`,f.staff,200,{key:randomUUID(),body:{version:latest.version,supplierDocument:'F16-STOCK-CHANGE',
    lines:[{itemId:latest.items[0].id,accepted:'1',quarantined:'0',rejected:'0',batchCode:null,manufacturedOn:null,expiresOn:null}]} });
  await action(withStock.id,'execute',f.owner,409,{version:withStock.approval.version});
  const withBudget = await approveCurrentPurchase();
  await f.expect(`${f.root}/recommendation-policies`,f.owner,200,{method:'PUT',body:{...policy,budget:'0'}});
  await action(withBudget.id,'execute',f.owner,409,{version:withBudget.approval.version});
  await f.expect(`${f.root}/recommendation-policies`,f.owner,200,{method:'PUT',body:{...policy,budget:'99990'}});
  const withSpace = await approveCurrentPurchase();
  const site = await f.expect(warehousePath,f.owner,200);
  await f.expect(warehousePath,f.owner,200,{ method:'PATCH',body:{name:site.name,address:site.address,timezone:site.timezone,
    version:site.version,capacity:{dimension:'mass',unit:'kg',value:'0.001'}} });
  await action(withSpace.id,'execute',f.owner,409,{version:withSpace.approval.version});
  const latestSite = await f.expect(warehousePath,f.owner,200);
  await f.expect(warehousePath,f.owner,200,{ method:'PATCH',body:{name:latestSite.name,address:latestSite.address,timezone:latestSite.timezone,
    version:latestSite.version,capacity:{dimension:'mass',unit:'kg',value:'50'}} });
  const withForecast = await approveCurrentPurchase();
  const priorDay = new Date(end-81*86_400_000).toISOString().slice(0,10);
  await confirm(f,(await preview(f,`sku,date,quantity\n${sku},${priorDay},100`)).id);
  await action(withForecast.id,'execute',f.owner,409,{version:withForecast.approval.version});
  await withTenantFixtureMigrator(async client => {
    await client.query('BEGIN');
    try {
      await client.query("SELECT set_config('app.organization_id',$1,true)",[f.org.id]);
      await client.query(`UPDATE public.recommendations SET created_at=clock_timestamp()-interval '2 hours',
        expires_at=clock_timestamp()-interval '1 hour' WHERE (organization_id,id)=($1,$2)`,[f.org.id,withForecast.id]);
      await client.query('COMMIT');
    } catch (error) { await client.query('ROLLBACK'); throw error; }
  });
  assert.equal((await f.expect(`${f.root}/recommendations/${withForecast.id}`,f.owner,200)).status,'expired');
  await action(withForecast.id,'execute',f.owner,409,{version:withForecast.approval.version});
  assert.equal((await f.expect(`${f.root}/purchase-orders`,f.owner,200)).items.length,purchasingBefore.items.length+1);
  await withTenantFixtureMigrator(async client => {
    await client.query('BEGIN');
    let pending;
    try {
      await client.query('SET LOCAL ROLE supplygrid_test_tenant_bootstrap');
      assert.equal((await client.query('SELECT id FROM public.organizations WHERE id=$1 FOR UPDATE',[f.org.id])).rowCount,1);
      pending=Promise.allSettled([action(candidate.id,'execute',f.owner,404,{version:approved.version})]);
      let waiting=false;
      for (let attempt=0; attempt<50; attempt++) {
        const { rows } = await client.query(`SELECT EXISTS (SELECT FROM pg_stat_activity activity
          WHERE activity.usename='supplygrid_test_runtime' AND pg_backend_pid()=ANY(pg_blocking_pids(activity.pid))) AS waiting`);
        if (rows[0].waiting) { waiting=true; break; }
        await delay(30);
      }
      assert.equal(waiting,true);
      await client.query('RESET ROLE');
      await client.query(`UPDATE public.sessions SET expires_at=(clock_timestamp() AT TIME ZONE 'UTC')-interval '1 second' WHERE user_id=$1`,[f.owner.id]);
      await client.query('COMMIT');
      const [result] = await pending;
      if (result.status==='rejected') throw result.reason;
    } catch (error) { await client.query('ROLLBACK'); await pending; throw error; }
  });
});


async function verifySchedule(f, input) {
  assert.equal(process.env.SUPPLYGRID_TEST_LIFECYCLE_APPROVED, 'yes');
  const env = Object.fromEntries(Object.entries(process.env)
    .filter(([key]) => key === 'NODE_ENV' || key.startsWith('TEST_MIGRATION_DB_')));
  await withLocalClient('test', env, async client => {
    await assertIdentity(client, 'test');
    await client.query(`UPDATE public.job_execution_records SET created_at=statement_timestamp()-interval '2 hours'
      WHERE organization_id=$1 AND type='recommendation.run' AND actor_id IS NOT NULL`, [f.org.id]);
    const shard = Number.parseInt(f.org.id.slice(0, 2), 16);
    await client.query('SELECT public.f15_schedule($1)', [shard]);
    await client.query('SELECT public.f15_schedule($1)', [shard]);
    let scheduled;
    for (let attempt = 0; attempt < 70; attempt++) {
      const { rows } = await client.query(`SELECT state FROM public.job_execution_records
        WHERE organization_id=$1 AND type='recommendation.run' AND request_id='recommendation-scheduler'
          AND payload @> $2::jsonb`, [f.org.id, JSON.stringify(input)]);
      assert.ok(rows.length <= 1);
      scheduled = rows[0];
      if (scheduled && ['succeeded', 'failed'].includes(scheduled.state)) break;
      await delay(400);
    }
    assert.equal(scheduled?.state, 'succeeded');
  });
}

test('F15 allocates the same source lot across competing destinations without claiming it twice', { timeout: 180_000 }, async () => {
  const f = await inventoryHttpFixture('127.0.0.26');
  const sku = 'REDISTRIBUTION-FIXTURE';
  const unit = await f.expect(`${f.root}/units`, f.owner, 201, {
    body: { code: 'BOX', name: 'Box', description: '', dimension: 'count', numerator: '1', denominator: '1' },
  });
  const stock = await f.expect(`${f.root}/products`, f.owner, 201, { key: randomUUID(), body: {
    product: { name: sku, description: '', categoryId: null, brandId: null, hsn: null, batchTracking: false, expiryTracking: false },
    variant: { sku, barcode: null, unitId: unit.id, packMultiple: '1', weightMg: '1000', attributes: {},
      currency: null, purchasePrice: null, sellingPrice: null },
  } });
  const capacity = { dimension: 'mass', unit: 'kg', value: '50' };
  const east = await f.expect(`${f.root}/warehouses`, f.owner, 201, { key: randomUUID(), body: {
    code: 'EAST', name: 'East warehouse', address: { line1: '15 River Road', locality: 'Indore', country: 'IN' }, capacity,
  } });
  const northPath = `${f.root}/warehouses/${f.north.id}`;
  const { name, address, timezone, version } = await f.expect(northPath, f.owner, 200);
  await f.expect(northPath, f.owner, 200, { method: 'PATCH', body: { name, address, timezone, version, capacity } });
  const start = Date.parse(new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Kolkata' }) + 'T00:00:00Z');
  for (const [location, quantity, daily, horizon] of [[f.central,800,20,30],[f.north,50,50,7],[east,50,50,7]]) {
    const input = { warehouseId: location.id, variantId: stock.variantId };
    await f.move(f.owner, 'opening-stock', 201, f.opening(stock, location.id, { accepted: String(quantity), quarantined: '0' }));
    const rows = Array.from({ length: 80 }, (_, index) =>
      `${sku},${new Date(start - (80 - index) * 86_400_000).toISOString().slice(0, 10)},${daily}`);
    const checked = await preview(f, ['sku,date,quantity', ...rows].join('\n'), false, location.id);
    await confirm(f, checked.id);
    await terminal(f, await f.expect(`${f.root}/forecast-runs`, f.owner, 202, { key: randomUUID(), body: { ...input, horizon } }));
    await f.expect(`${f.root}/recommendation-policies`, f.owner, 200, { method: 'PUT', body: {
      ...input, safetyStock: location.id === f.central.id ? '140' : '0', reviewDays: 7, budget: null, supplierShelfLife: [],
      transferTerms: location.id === f.central.id ? [] : [{ sourceWarehouseId: f.central.id, days: 1, cost: '1500' }],
    } });
  }
  const inputs = [f.north.id,east.id].map(warehouseId => ({ warehouseId, variantId: stock.variantId }));
  await Promise.all(inputs.map(input => recommend(f, input)));
  const result = await Promise.all(inputs.map(input => f.expect(`${f.root}/recommendations?${new URLSearchParams(input)}`, f.owner, 200)));
  const proposals = result.map(record => record.items.find(item => item.kind === 'redistribution'));
  assert.deepEqual(proposals.map(item => item.action.quantity).sort(), ['200','300']);
  assert.ok(proposals.every(item => item.sourceWarehouseId === f.central.id && item.evidence.protectedSourceUnits === '300'));
  assert.equal(proposals[0].evidence.lots[0].id, proposals[1].evidence.lots[0].id);
  await f.assign(f.staffId, [f.north.id]);
  const scoped = await f.expect(`${f.root}/recommendations?${new URLSearchParams(inputs[0])}`, f.staff, 200);
  assert.ok(scoped.items.some(item => item.kind === 'stockout'));
  assert.ok(scoped.items.every(item => item.kind !== 'redistribution'));
  assert.equal((await f.expect(`${f.root}/transfers`, f.owner, 200)).items.length, 0);
  for (const proposal of proposals) await f.expect(`${f.root}/recommendations/${proposal.id}`, f.staff, 404);
  // The later projection includes the earlier claim. Its exact snapshot is eligible for execution.
  const [candidate, competitor] = [...proposals].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const purchasePath = `${f.root}/recommendations/${candidate.id}`;
  const approved = await f.expect(`${purchasePath}/approve`, f.owner, 200, { body: { version: 1, reason: 'Reviewed source protection' } });
  const before = await f.expect(`${f.inventory}/balances?search=${sku}`, f.owner, 200);
  const resultDraft = await f.expect(`${purchasePath}/execute`, f.owner, 200, { body: { version: approved.version, reason: 'Request transfer draft' } });
  assert.equal(resultDraft.outcome.status, 'requested');
  assert.equal(resultDraft.outcome.fulfilled, '0');
  assert.equal((await f.expect(`${f.root}/transfers/${resultDraft.outcome.id}`, f.owner, 200)).status, 'requested');
  await f.expect(`${f.root}/recommendations/${competitor.id}/approve`, f.owner, 409, { body: { version: 1, reason: 'Competing source changed' } });
  assert.deepEqual(await f.expect(`${f.inventory}/balances?search=${sku}`, f.owner, 200), before);
});


async function receiveSupplierHistory(f, { supplier, mapping }, today) {
  const orders = `${f.root}/purchase-orders`;
  await f.expect(`${f.root}/purchase-approval-grants`, f.owner, 200, {
    key: randomUUID(), method: 'PUT', body: { warehouseId: f.central.id, membershipId: f.opsId, maximum: '100000' },
  });
  for (let index = 1; index <= 3; index++) {
    const { id } = await f.expect(orders, f.owner, 201, { key: randomUUID(), body: {
      supplierId: supplier.id, warehouseId: f.central.id, expectedOn: today, notes: null,
      lines: [{ mappingId: mapping.id, quantity: '20', taxBps: 0, discountBps: 0 }],
    } });
    for (const [action, actor] of [['submit',f.owner],['approve',f.ops],['send',f.owner]]) {
      const { version } = await f.expect(`${orders}/${id}`, f.owner, 200);
      await f.expect(`${orders}/${id}/${action}`, actor, 200, { key: randomUUID(),
        body: action === 'approve' ? { version, reason: 'Verified fixture purchase' } : { version } });
    }
    const order = await f.expect(`${orders}/${id}`, f.owner, 200);
    await f.expect(`${orders}/${id}/receipts`, f.staff, 200, { key: randomUUID(), body: {
      version: order.version, supplierDocument: `F15-BILL-00${index}`,
      lines: [{ itemId: order.items[0].id, accepted: '1', quarantined: '0', rejected: '19',
        batchCode: null, manufacturedOn: null, expiresOn: null }],
    } });
  }
}
