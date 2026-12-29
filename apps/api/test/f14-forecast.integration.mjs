
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { withLocalClient } from '../../../packages/database/dist/scripts/connection.js';
import { assertIdentity } from '../../../packages/database/dist/scripts/target-guard.js';
import { setTimeout as delay } from 'node:timers/promises';
import { inventoryHttpFixture } from './f07-http-fixtures.mjs';

import { confirm, preview, terminal } from './f14-http-fixtures.mjs';

test('F14 compiles, imports private demand, isolates access and preserves stock', { timeout: 140_000 }, async () => {
  const f = await inventoryHttpFixture('127.0.0.22');
  const sku = `F14-${randomUUID().slice(0, 8).toUpperCase()}`;
  const stock = await f.product(sku);
  const input = { warehouseId: f.central.id, variantId: stock.variantId, horizon: 7 };
  const query = new URLSearchParams({ ...input, horizon: '7' });
  const forecastPath = `${f.root}/forecasts?${query}`;
  const before = await f.expect(forecastPath, f.owner, 200);
  assert.equal(before.state, 'unavailable');
  const cutoff = Date.parse(before.businessDate + 'T00:00:00Z');
  const day = offset => new Date(cutoff - offset * 86_400_000).toISOString().slice(0, 10);
  await f.move(f.owner, 'opening-stock', 201, f.opening(stock));
  const balancePath = `${f.inventory}/balances?search=${sku}`;
  const balancesBefore = await f.expect(balancePath, f.owner, 200);
  const lines = Array.from({ length: 112 }, (_, index) => `${sku},${day(112 - index)},${index % 7 === 0 ? 0 : 40}`);
  const csv = ['sku,date,quantity', ...lines.filter((_, index) => index !== 8)].join('\n');
  const first = await preview(f, csv);
  assert.equal(first.result.ready, true);
  assert.equal((await confirm(f, first.id)).result.imported, 111);
  const duplicate = await preview(f, csv);
  assert.deepEqual((await confirm(f, duplicate.id)).result, { imported: 0, duplicates: 111, datasetId: duplicate.id });
  const conflict = await preview(f, ['sku,date,quantity', `${sku},${day(112)},99`].join('\n'));
  assert.equal(conflict.result.ready, false);
  const synthetic = await preview(f, ['sku,date,quantity', `${sku},${day(104)},90000`].join('\n'), true);
  assert.equal((await confirm(f, synthetic.id)).result.imported, 1);
  await f.expect(forecastPath, f.staff, 403);
  const other = await f.workspace(f.owner);
  await f.expect(`/api/v1/organizations/${other.id}/forecasts?${query}`, f.owner, 403);
  const key = randomUUID();
  const accepted = await f.expect(`${f.root}/forecast-runs`, f.owner, 202, { key, body: input });
  assert.equal((await f.expect(`${f.root}/forecast-runs`, f.owner, 202, { key, body: input })).id, accepted.id);
  await f.expect(`${f.root}/jobs/${accepted.id}`, f.staff, 404);
  const completed = await terminal(f, accepted);
  assert.equal(completed.result.status, 'succeeded');
  const view = await f.expect(forecastPath, f.ops, 200);
  assert.equal(view.state, 'fresh');
  assert.equal(view.run.id, accepted.id);
  assert.equal(view.history[0].demand, '0');
  assert.equal(view.history[0].datasetId, first.id);
  assert.equal(view.history[8].source, 'synthetic');
  assert.equal(view.run.quality.synthetic, 1);
  assert.equal(view.run.quality.eligible, 111);
  assert.equal(view.points[0].date, before.businessDate);
  assert.equal(view.points.length, 7);
  assert.equal(view.run.model, 'seasonal-naive-7');
  const noHistory = await terminal(f, await f.expect(`${f.root}/forecast-runs`, f.owner, 202, {
    key: randomUUID(), body: { ...input, warehouseId: f.north.id },
  }));
  assert.equal(noHistory.result.status, 'insufficient');
  assert.deepEqual(await f.expect(balancePath, f.owner, 200), balancesBefore);

  assert.equal(process.env.SUPPLYGRID_TEST_LIFECYCLE_APPROVED, 'yes');
  const migrationEnv = Object.fromEntries(Object.entries(process.env)
    .filter(([key]) => key === 'NODE_ENV' || key.startsWith('TEST_MIGRATION_DB_')));
  await withLocalClient('test', migrationEnv, async client => {
    await assertIdentity(client, 'test');
    await client.query(`INSERT INTO public.job_execution_records
      (organization_id, type, operation_key, request_id, payload, state, error)
      VALUES ($1, 'forecast.run', $2, 'f14-failure-fixture', $3, 'failed', 'authority_lost')`,
      [f.org.id, randomUUID(), JSON.stringify(input)]);
  });
  const failed = await f.expect(forecastPath, f.owner, 200);
  assert.equal(failed.state, 'failed');
  assert.equal(failed.run.id, view.run.id);
  assert.deepEqual(failed.points, view.points);

  await withLocalClient('test', migrationEnv, async client => {
    await assertIdentity(client, 'test');
    await client.query(`UPDATE public.job_execution_records SET created_at=statement_timestamp()-interval '13 hours'
      WHERE organization_id=$1 AND type='forecast.run'`, [f.org.id]);
    const shard = Number.parseInt(f.org.id.slice(0, 2), 16);
    await client.query('SELECT public.f14_schedule($1)', [shard]);
    await client.query('SELECT public.f14_schedule($1)', [shard]);
    let scheduled;
    for (let attempt = 0; attempt < 70; attempt++) {
      const { rows } = await client.query(`SELECT id,state FROM public.job_execution_records
        WHERE organization_id=$1 AND type='forecast.run' AND request_id='forecast-scheduler'
          AND payload @> $2::jsonb`, [f.org.id, JSON.stringify(input)]);
      assert.ok(rows.length <= 1);
      scheduled = rows[0];
      if (scheduled && ['succeeded', 'failed'].includes(scheduled.state)) break;
      await delay(400);
    }
    assert.equal(scheduled?.state, 'succeeded');
    const current = await f.expect(forecastPath, f.owner, 200);
    assert.equal(current.run.id, scheduled.id);
    assert.equal(current.state, 'fresh');
  });
});
