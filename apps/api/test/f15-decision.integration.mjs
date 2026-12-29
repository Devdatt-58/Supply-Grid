
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { withLocalClient } from '../../../packages/database/dist/scripts/connection.js';
import { assertIdentity } from '../../../packages/database/dist/scripts/target-guard.js';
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

test('F15 derives scoped, deduplicated recommendation evidence from real forecast, inventory and supplier terms', { timeout: 160_000 }, async () => {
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
  await f.expect(`${f.root}/supplier-products/${suppliers[1].mapping.id}`, f.owner, 200, { method: 'PATCH',
    body: { ...terms, supplierSku: 'ITEM-B', leadDays: 2, unitPrice: '115', version: 1 } });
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
