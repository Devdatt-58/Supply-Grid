import assert from 'node:assert/strict';
import { createHash,randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { inventoryHttpFixture } from './f07-http-fixtures.mjs';

test('F12 compiled API hides private files and returns durable authorized job status',{timeout:65_000},async()=>{
  const f=await inventoryHttpFixture('127.0.0.20');
  const bytes=Buffer.from('Product name,SKU,Unit code\nHTTP import,HTTP-ASYNC,PCS\n');
  const input={name:'fixture.csv',purpose:'catalog-import',contentType:'text/csv',bytes:bytes.length,
    sha256:createHash('sha256').update(bytes).digest('hex')};
  await f.expect(`${f.root}/files/uploads`,f.staff,403,{body:input});
  const asset=await f.expect(`${f.root}/files/uploads`,f.owner,201,{body:input});
  assert.equal(asset.key,undefined);
  await f.expect(`${f.root}/files/${asset.id}/download`,f.owner,404);
  const upload=new FormData();
  upload.set('file',new Blob([bytes],{type:'text/csv'}),'fixture.csv');
  const response=await fetch(new URL(`${f.root}/files/${asset.id}/complete`,process.env.AUTH_TEST_API_ORIGIN),{
    method:'POST',headers:{Cookie:f.owner.cookie,Origin:f.origin},body:upload,signal:AbortSignal.timeout(15_000),
  });
  assert.equal(response.status,200);
  assert.equal((await response.json()).data.state,'ready');
  const key=randomUUID();
  const body={fileId:asset.id,mapping:{name:0,sku:1,unitCode:2},currency:'INR'};
  const job=await f.expect(`${f.root}/imports/preview-jobs`,f.owner,202,{key,body});
  assert.equal((await f.expect(`${f.root}/imports/preview-jobs`,f.owner,202,{key,body})).id,job.id);
  await f.expect(`${f.root}/jobs/${job.id}`,f.staff,404);
  await f.expect(`${f.root}/jobs/${job.id}/replay`,f.staff,404,{body:{generation:1}});
  const another=await f.workspace(f.owner);
  await f.expect(`/api/v1/organizations/${another.id}/files/${asset.id}/download`,f.owner,404);
  let status=job;
  for(let attempt=0;attempt<40&&status.state!=='succeeded';attempt++) {
    assert.notEqual(status.state,'failed');
    await delay(500);
    status=await f.expect(`${f.root}/jobs/${job.id}`,f.owner,200);
  }
  assert.equal(status.state,'succeeded');
  assert.equal(status.result.ready,true);
  const order=await f.expect(`${f.root}/imports/confirmation-jobs`,f.owner,202,{body:{previewJobId:job.id}});
  assert.equal((await f.expect(`${f.root}/imports/confirmation-jobs`,f.owner,202,{body:{previewJobId:job.id}})).id,order.id);
  const link=await f.expect(`${f.root}/files/${asset.id}/download`,f.owner,200);
  assert.match(link.url,/X-Amz-Expires=60/);
  assert.equal(await (await fetch(link.url)).text(),bytes.toString());
});
