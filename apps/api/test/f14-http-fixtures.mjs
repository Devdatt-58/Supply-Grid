import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';

export async function terminal(fixture, job) {
  for (let attempt = 0; attempt < 80 && ['pending', 'running'].includes(job.state); attempt++) {
    await delay(400);
    job = await fixture.expect(`${fixture.root}/jobs/${job.id}`, fixture.owner, 200);
  }
  assert.equal(job.state, 'succeeded', JSON.stringify({ state: job.state, error: job.error }));
  return job;
}

export async function preview(fixture, csv, synthetic = false, warehouseId = fixture.central.id) {
  const bytes = Buffer.from(csv);
  const asset = await fixture.expect(`${fixture.root}/files/uploads`, fixture.owner, 201, { body: {
    name: 'demand.csv', purpose: 'catalog-import', contentType: 'text/csv', bytes: bytes.length,
    sha256: createHash('sha256').update(bytes).digest('hex'),
  } });
  const body = new FormData();
  body.set('file', new Blob([bytes], { type: 'text/csv' }), 'demand.csv');
  const result = await fetch(new URL(`${fixture.root}/files/${asset.id}/complete`, process.env.AUTH_TEST_API_ORIGIN), {
    method: 'POST', headers: { Cookie: fixture.owner.cookie, Origin: fixture.origin }, body,
    signal: AbortSignal.timeout(10_000),
  });
  assert.equal(result.status, 200);
  return terminal(fixture, await fixture.expect(`${fixture.root}/imports/demand-preview-jobs`, fixture.owner, 202, {
    key: randomUUID(), body: { fileId: asset.id, warehouseId, source: 'Imported dispatch history', synthetic },
  }));
}

export async function confirm(fixture, previewJobId) {
  return terminal(fixture, await fixture.expect(`${fixture.root}/imports/demand-confirmation-jobs`, fixture.owner, 202, { body: { previewJobId } }));
}
