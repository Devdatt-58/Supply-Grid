import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { CreateBucketCommand, DeleteBucketCommand, DeleteObjectCommand, ListObjectsV2Command, S3Client } from '@aws-sdk/client-s3';
import { acknowledgeJob, beginJob, claimJobs, claimOutbox, createWorkerDatabaseClient, loadWorkerDatabaseConfig,observeJobEvent } from '@supplygrid/database';
import { Queue } from 'bullmq';
import Redis from 'ioredis';
import { connectTenantFixtureRuntime, withTenantFixtureMigrator } from '../../../packages/database/dist/tests/tenant-fixtures.js';
import { fixtureVariant, fixtureWarehouse, fixtureWorkspace, requestId } from '../../../packages/database/dist/tests/supplier-fixtures.js';
import { startWorker } from '../dist/worker.js';
import { PrivateStorage, csvDigest } from '../dist/infrastructure/storage/private-storage.js';
import { loadStorageConfiguration } from '../dist/infrastructure/storage/storage-config.js';

const request='f12_integration';
async function value(client,sql,args=[]) { return (await client.query(sql,args)).rows[0]?.value; }
async function until(action,timeout=65_000) {
  const end=Date.now()+timeout;
  while(Date.now()<end) { const found=await action(); if(found) return found; await delay(250); }
  throw new Error('Timed out waiting for an isolated background job.');
}

test('F12 durable work, commercial outbox and private CSV assets on guarded infrastructure',{timeout:150_000},async (context)=>{
  assert.equal(process.env.NODE_ENV,'test');
  assert.equal(process.env.SUPPLYGRID_TEST_LIFECYCLE_APPROVED,'yes');
  assert.match(process.env.REDIS_QUEUE_URL??'',/^redis:\/\/127\.0\.0\.1:\d+$/);
  assert.match(process.env.S3_ENDPOINT??'',/^http:\/\/127\.0\.0\.1:\d+$/);
  const env={...process.env,S3_PRIVATE_BUCKET:`supplygrid-fixture-${randomUUID()}`};
  const s3=loadStorageConfiguration(env,'test');
  assert.ok(s3?.credentials);
  const clientS3=new S3Client({...s3,forcePathStyle:true});
  const storage=new PrivateStorage(s3);
  const client=await connectTenantFixtureRuntime();
  const workerDb=createWorkerDatabaseClient(loadWorkerDatabaseConfig(env));
  const redis=new Redis(env.REDIS_QUEUE_URL,{maxRetriesPerRequest:0});
  let worker;
  let delivery;
  try {
    await clientS3.send(new CreateBucketCommand({Bucket:s3.bucket}));
    const owner=await fixtureWorkspace(client);
    const outsider=await fixtureWorkspace(client);
    const variant=await fixtureVariant(client,owner,'ASYNC');
    const warehouse=await fixtureWarehouse(client,owner,'ASYNC');
    const status=(id)=>value(client,'SELECT * FROM f12_job_status($1,$2,$3,NULL,NULL) AS value',[owner.org,owner.session,id]);
    const submit=(type,key,payload)=>value(client,'SELECT f12_job_submit($1,$2,$3,$4,$5,$6) AS value',
      [owner.org,owner.session,type,key,request,payload]);
    const succeed=async(id)=>until(async()=>{
      const job=await status(id);
      assert.notEqual(job?.state,'failed',`Job failed with ${job?.error}`);
      return job?.state==='succeeded'?job:false;
    });

    await context.test('jobs, stock and the outbox commit before any worker is available',async()=>{
      const key=randomUUID();
      const filters={filters:{status:'active',sort:'name',direction:'asc'},includePurchasePrice:false};
      const job=await submit('catalog.export',key,filters);
      assert.equal(job.state,'pending');
      assert.deepEqual(await submit('catalog.export',key,filters),job);
      await assert.rejects(submit('catalog.export',key,{...filters,includePurchasePrice:true}),{code:'SG409'});
      assert.equal(await value(client,'SELECT * FROM f12_job_status($1,$2,$3,NULL,NULL) AS value',[outsider.org,outsider.session,job.id]),undefined);
      await assert.rejects(client.query('SELECT * FROM public.f12_job_claim(2)'),{code:'42501'});
      await assert.rejects(client.query('SELECT * FROM public.file_assets'),{code:'42501'});
      await client.query("SELECT public.f07_write($1,$2,'opening',$3,$4,$5)",[owner.org,owner.session,{
        source:'Count',reason:'Fixture opening count',confirmed:true,
        lines:[{warehouseId:warehouse,variantId:variant.variantId,accepted:'42',quarantined:'0',basis:'base'}],
      },randomUUID(),requestId]);
      const balance=await value(client,"SELECT public.f07_read($1,$2,'balances',$3) AS value",
        [owner.org,owner.session,{warehouseId:warehouse,variantId:variant.variantId}]);
      assert.deepEqual([balance.items[0].physical,balance.items[0].reserved,balance.items[0].available],['42','0','42']);
      const event=await withTenantFixtureMigrator((db)=>value(db,'SELECT published_at AS value FROM outbox_events WHERE organization_id=$1',[owner.org]));
      assert.equal(event,null);
      const id=await withTenantFixtureMigrator((db)=>value(db,
        "UPDATE outbox_events SET occurred_at='2000-01-01 UTC' WHERE organization_id=$1 RETURNING event_id AS value",[owner.org]));
      const leases=await Promise.all([claimOutbox(workerDb.db,4),claimOutbox(workerDb.db,4)]);
      assert.equal(leases.flat().filter(lease=>lease.event_id===id).length,1);
      const beforeAck=await withTenantFixtureMigrator((db)=>value(db,
        'SELECT published_at AS value FROM outbox_events WHERE event_id=$1',[id]));
      assert.equal(beforeAck,null);
      const publishedLease=leases.flat().find(lease=>lease.event_id===id);
      const relayQueue=new Queue('domain-events',{connection:redis,prefix:'supplygrid-v1'});
      try {
        await relayQueue.add('event.dispatch',{version:1,jobId:publishedLease.job_id,generation:publishedLease.generation,
          attempt:publishedLease.attempt},{jobId:`${publishedLease.job_id}-${publishedLease.generation}-${publishedLease.attempt}`,removeOnComplete:true});
        assert.equal(await withTenantFixtureMigrator((db)=>value(db,
          'SELECT published_at AS value FROM outbox_events WHERE event_id=$1',[id])),null);
      } finally { await relayQueue.close(); }
      await withTenantFixtureMigrator((db)=>db.query("UPDATE outbox_relay_leases SET available_at=clock_timestamp()-interval '1 second' WHERE event_id=$1",[id]));
      worker=await startWorker(env);
      const exportJob=await succeed(job.id);
      const output=await value(client,"SELECT f12_file_access($1,$2,$3,'download') AS value",[owner.org,owner.session,exportJob.result.fileId]);
      const bytes=await storage.get(output);
      assert.match(bytes.toString(),/ASYNC/);
      assert.doesNotMatch(bytes.toString(),/Purchase price/);
      assert.ok((await redis.ping())==='PONG');
      await until(()=>withTenantFixtureMigrator((db)=>value(db,'SELECT count(*)::int AS value FROM processed_events WHERE organization_id=$1',[owner.org])));
      const published=await withTenantFixtureMigrator((db)=>value(db,'SELECT published_at IS NOT NULL AS value FROM outbox_events WHERE organization_id=$1',[owner.org]));
      assert.equal(published,true);
      const queue=new Queue('exports',{connection:redis,prefix:'supplygrid-v1'});
      try {
        await queue.add('catalog.export',{version:1,jobId:job.id,generation:1,attempt:1},{jobId:`${job.id}-1-1`,removeOnComplete:true});
        await until(async()=>!await queue.getJob(`${job.id}-1-1`));
        assert.deepEqual(await status(job.id),exportJob);
      } finally { await queue.close(); }
    });

    await context.test('private CSV file is verified and a 1,001-row import confirms only once',async()=>{
      const bytes=Buffer.from(`Name,SKU,Unit\n${Array.from({length:1001},(_,index)=>`Test item ${index},ASYNC-${index},UNIT-ASYNC`).join('\n')}\n`);
      const asset=await value(client,'SELECT f12_file_create($1,$2,$3,$4,$5) AS value',
        [owner.org,owner.session,'products.csv',bytes.length,csvDigest(bytes)]);
      await assert.rejects(value(client,"SELECT f12_file_access($1,$2,$3,'put') AS value",[outsider.org,outsider.session,asset.id]),{code:'SG404'});
      const object=await value(client,"SELECT f12_file_access($1,$2,$3,'put') AS value",[owner.org,owner.session,asset.id]);
      await assert.rejects(storage.put(object,Buffer.alloc(bytes.length)),{message:'File contents fail integrity verification.'});
      await storage.put(object,bytes);
      await value(client,"SELECT f12_file_access($1,$2,$3,'complete') AS value",[owner.org,owner.session,asset.id]);
      const job=await submit('catalog.preview',randomUUID(),{fileId:asset.id,mapping:{name:0,sku:1,unitCode:2},currency:'INR'});
      const preview=await succeed(job.id);
      assert.equal(preview.result.ready,true);
      assert.equal(preview.result.records,1001);
      assert.equal(preview.result.parts.length,2);
      const importJob=await submit('catalog.import',job.id,{previewJobId:job.id});
      assert.equal((await submit('catalog.import',job.id,{previewJobId:job.id})).id,importJob.id);
      assert.equal((await succeed(importJob.id)).result.imported,1001);
      const url=await storage.download(object.key,object.name);
      assert.match(url.url,/X-Amz-Expires=60/);
      assert.equal((await fetch(url.url)).status,200);
      await withTenantFixtureMigrator(db=>db.query(`UPDATE file_assets SET created_at=clock_timestamp()-interval '3 hours',
        expires_at=clock_timestamp()-interval '2 hours' WHERE id=$1`,[asset.id]));
      await assert.rejects(value(client,"SELECT f12_file_access($1,$2,$3,'download') AS value",[owner.org,owner.session,asset.id]),{code:'SG404'});
    });

    await context.test('running work is recovered after process loss and worker access has no table grants',async()=>{
      assert.ok(worker);
      await worker.close(); worker=undefined;
      await assert.rejects(workerDb.db.execute('SELECT * FROM public.job_execution_records'),error=>error.cause?.code==='42501');
      const job=await submit('catalog.export',randomUUID(),{filters:{status:'active',sort:'name',direction:'asc'},includePurchasePrice:false});
      await withTenantFixtureMigrator(async(db)=>{
        const running=await value(db,'SELECT f12_job_start($1,1,1) AS value',[job.id]);
        assert.ok(running.token);
        await db.query("UPDATE job_execution_records SET execution_until=clock_timestamp()-interval '1 second' WHERE id=$1",[job.id]);
      });
      worker=await startWorker(env);
      const recovered=await succeed(job.id);
      assert.equal(recovered.attempts,2);
    });

    await context.test('a missing queue job is recovered from durable publication state',async()=>{
      assert.ok(worker);
      await worker.close(); worker=undefined;
      const job=await submit('catalog.export',randomUUID(),{filters:{status:'active',sort:'name',direction:'asc'},includePurchasePrice:false});
      const claimed=(await claimJobs(workerDb.db,8,['catalog.export'])).find(item=>item.id===job.id);
      assert.ok(claimed);
      const queue=new Queue('exports',{connection:redis,prefix:'supplygrid-v1'});
      try {
        const queued=await queue.add('catalog.export',{version:1,jobId:job.id,generation:1,attempt:1},{jobId:`${job.id}-1-1`});
        await acknowledgeJob(workerDb.db,job.id,claimed.token,true);
        await queued.remove();
      } finally { await queue.close(); }
      await withTenantFixtureMigrator((db)=>db.query("UPDATE job_execution_records SET queued_at=clock_timestamp()-interval '31 seconds' WHERE id=$1",[job.id]));
      worker=await startWorker(env);
      assert.equal((await succeed(job.id)).attempts,1);
    });

    await context.test('scheduled expiry releases an unpicked sale once and preserves stock reconciliation',async()=>{
      const customer=await value(client,"SELECT f10_customer_write($1,$2,'create',NULL,NULL,$3,$4) AS value",
        [owner.org,owner.session,{name:'Expiry fixture'},request]);
      const address=await value(client,"SELECT f10_customer_write($1,$2,'add-address',$3,NULL,$4,$5) AS value",
        [owner.org,owner.session,customer.id,{label:'Delivery',address:'16 River Road'},request]);
      delivery={customerId:customer.id,addressId:address.id};
      const order=await value(client,'SELECT f10_sales_draft($1,$2,NULL,$3,$4,$5) AS value',[owner.org,owner.session,{
        customerId:customer.id,addressId:address.id,warehouseId:warehouse,lines:[{variantId:variant.variantId,quantity:'6',unitPrice:'2',taxBps:0,discountBps:0}],
      },randomUUID(),request]);
      const read=()=>value(client,"SELECT f10_sales_read($1,$2,'detail',$3,'{}') AS value",[owner.org,owner.session,order.id]);
      const start=await read();
      await value(client,"SELECT f10_sales_work($1,$2,'confirm',$3,$4,$5,$6) AS value",
        [owner.org,owner.session,order.id,{version:start.version},randomUUID(),request]);
      const reserved=await read();
      assert.equal(reserved.allocations[0].quantity,'6');
      await withTenantFixtureMigrator(async db=>{
        await db.query('BEGIN');
        try {
          await db.query('SET LOCAL ROLE supplygrid_test_tenant_bootstrap');
          await db.query("SELECT set_config('app.organization_id',$1,true)",[owner.org]);
          await db.query(`UPDATE public.stock_reservations SET created_at=clock_timestamp()-interval '2 hours',
            expires_at=clock_timestamp()-interval '1 hour' WHERE (organization_id,id)=($1,$2)`,[owner.org,reserved.allocations[0].reservationId]);
          await db.query('COMMIT');
        } catch(error){await db.query('ROLLBACK');throw error;}
      });
      const id=randomUUID();
      await withTenantFixtureMigrator(db=>db.query(`INSERT INTO job_execution_records(id,organization_id,type,operation_key,request_id,payload)
        VALUES($1,$2,'maintenance.run',$1::uuid::text,$3,'{}')`,[id,owner.org,request]));
      const getState=()=>withTenantFixtureMigrator(db=>value(db,'SELECT state AS value FROM job_execution_records WHERE id=$1',[id]));
      await until(async()=>{const state=await getState();assert.notEqual(state,'failed');return state==='succeeded';});
      const changed=await read();
      assert.equal(changed.status,'needs_reservation');
      assert.equal(changed.version,reserved.version+1);
      const balance=await value(client,"SELECT f07_read($1,$2,'balances',$3) AS value",
        [owner.org,owner.session,{warehouseId:warehouse,variantId:variant.variantId}]);
      assert.deepEqual([balance.items[0].physical,balance.items[0].reserved,balance.items[0].available],['42','0','42']);
      const reconciliation=await value(client,"SELECT f07_read($1,$2,'reconciliation',$3) AS value",
        [owner.org,owner.session,{warehouseId:warehouse,variantId:variant.variantId}]);
      assert.ok(reconciliation.items[0].lotsMatch&&reconciliation.items[0].ledgerMatches&&reconciliation.items[0].reservationsMatch);
    });

    await context.test('execution rejects a session revoked after durable acceptance',async()=>{
      assert.ok(worker);
      await worker.close();worker=undefined;
      const job=await value(client,'SELECT f12_job_submit($1,$2,$3,$4,$5,$6) AS value',[outsider.org,outsider.session,'catalog.export',
        randomUUID(),request,{filters:{status:'active',sort:'name',direction:'asc'},includePurchasePrice:false}]);
      await client.query('DELETE FROM sessions WHERE id=$1',[outsider.session]);
      worker=await startWorker(env);
      const failed=await until(()=>withTenantFixtureMigrator(db=>value(db,
        "SELECT error AS value FROM job_execution_records WHERE id=$1 AND state='failed'",[job.id])));
      assert.equal(failed,'authority_lost');
    });

    await context.test('out-of-order committed events and repeat delivery preserve the consumer projection',async()=>{
      await worker.close();worker=undefined;
      const sku=await fixtureVariant(client,owner,'EVENT-ORDER');
      const opened=()=>client.query("SELECT f07_write($1,$2,'opening',$3,$4,$5)",[owner.org,owner.session,{
        source:'Isolated event fixture',reason:'Verify independent order of ledger events',confirmed:true,
        lines:[{warehouseId:warehouse,variantId:sku.variantId,accepted:'3',quarantined:'0',basis:'base'}],
      },randomUUID(),request]);
      await opened();
      const order=await value(client,'SELECT f10_sales_draft($1,$2,NULL,$3,$4,$5) AS value',[owner.org,owner.session,{
        ...delivery,warehouseId:warehouse,lines:[{variantId:sku.variantId,quantity:'1',unitPrice:'2',taxBps:0,discountBps:0}],
      },randomUUID(),request]);
      await value(client,"SELECT f10_sales_work($1,$2,'confirm',$3,$4,$5,$6) AS value",
        [owner.org,owner.session,order.id,{version:1},randomUUID(),request]);
      const events=await withTenantFixtureMigrator(async db=>(await db.query(`SELECT event_id,aggregate_version FROM outbox_events
        WHERE organization_id=$1 AND payload->>'variantId'=$2::uuid::text ORDER BY aggregate_version DESC`,[owner.org,sku.variantId])).rows);
      assert.equal(events.length,2);
      for(const event of events){
        const id=await withTenantFixtureMigrator(db=>value(db,`INSERT INTO job_execution_records(organization_id,type,operation_key,request_id,payload)
          VALUES($1,'event.audit',$2::uuid::text,$3,jsonb_build_object('eventId',$2::uuid)) RETURNING id AS value`,[owner.org,event.event_id,request]));
        const job=await beginJob(workerDb.db,{jobId:id,generation:1,attempt:1});
        assert.ok(job);
        await observeJobEvent(workerDb.db,job);
        await observeJobEvent(workerDb.db,job);
      }
      const outcomes=await withTenantFixtureMigrator(async db=>(await db.query(`SELECT p.disposition,e.aggregate_version FROM processed_events p
        JOIN outbox_events e ON (e.organization_id,e.event_id)=(p.organization_id,p.event_id)
        WHERE p.consumer_name='event.audit' AND p.event_id=ANY($1::uuid[]) ORDER BY e.aggregate_version DESC`,[events.map(event=>event.event_id)])).rows);
      assert.deepEqual(outcomes.map(row=>row.disposition),['applied','stale']);
    });
  } finally {
    await worker?.close();
    redis.disconnect();
    await workerDb.close();
    await client.end();
    storage.close();
    try {
      const objects=await clientS3.send(new ListObjectsV2Command({Bucket:s3.bucket}));
      for(const object of objects.Contents??[]) await clientS3.send(new DeleteObjectCommand({Bucket:s3.bucket,Key:object.Key}));
      await clientS3.send(new DeleteBucketCommand({Bucket:s3.bucket}));
    } finally { clientS3.destroy(); }
  }
});
