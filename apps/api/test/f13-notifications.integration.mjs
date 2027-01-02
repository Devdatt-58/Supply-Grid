import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readdir,readFile,rename,unlink,writeFile} from 'node:fs/promises';
import {basename,dirname,join,relative} from 'node:path';
import {tmpdir} from 'node:os';
import {test} from 'node:test';
import {setTimeout as delay} from 'node:timers/promises';
import {io} from 'socket.io-client';
import {inventoryHttpFixture} from './f07-http-fixtures.mjs';
import {withTenantFixtureMigrator} from '../../../packages/database/dist/tests/tenant-fixtures.js';

async function waitFor(check,timeout=35_000){
  const end=Date.now()+timeout;
  while(Date.now()<end){const found=await check();if(found)return found;await delay(350);}
  throw new Error('Timed out waiting for the isolated notification state.');
}

async function stockNoticeProgress(org, warehouse, variant) {
  return withTenantFixtureMigrator(async db => {
    const { rows } = await db.query(`
      SELECT e.published_at IS NOT NULL AS published,
        dispatch.state AS dispatch, notice.state AS consumer,
        notice.attempts, notice.error, notice.result->>'disposition' AS disposition,
        notice.result->>'notifications' AS created,
        (SELECT count(*) FROM public.notifications n
          WHERE (n.organization_id,n.event_id)=(e.organization_id,e.event_id)
            AND n.type='stock.low' AND n.in_app) AS inbox_rows,
        (SELECT count(*) FROM public.job_execution_records j
          WHERE j.type='event.notice' AND j.state='pending'
            AND (j.available_at,j.id)<(notice.available_at,notice.id)) AS older_pending
      FROM public.outbox_events e
      LEFT JOIN public.job_execution_records dispatch ON
        (dispatch.organization_id,dispatch.type,dispatch.operation_key)=(e.organization_id,'event.dispatch',e.event_id::text)
      LEFT JOIN public.job_execution_records notice ON
        (notice.organization_id,notice.type,notice.operation_key)=(e.organization_id,'event.notice',e.event_id::text)
      WHERE e.organization_id=$1 AND e.event_type='inventory.stock.changed.v1'
        AND e.payload->>'warehouseId'=$2 AND e.payload->>'variantId'=$3
      LIMIT 2`, [org, warehouse, variant]);
    return rows;
  });
}

test('F13 compiled API and Socket.IO enforce recipient ownership and live membership',{timeout:100_000},async(context)=>{
  const f=await inventoryHttpFixture('127.0.0.23');
  const item=await f.product('NOTICE-STOCK');
  const list=(actor,state='all')=>f.expect(`${f.root}/notifications?state=${state}`,actor,200);
  const preferences=(actor)=>f.expect(`${f.root}/notification-preferences`,actor,200);
  const set=(actor,type,channel,enabled,status=200)=>f.expect(`${f.root}/notification-preferences`,actor,status,{
    method:'PATCH',body:{type,channel,enabled},
  });
  const other=await f.workspace(f.owner);
  const args={path:'/api/realtime/socket.io',transports:['polling'],reconnection:false,forceNew:true,timeout:5_000};
  const connect=(actor,organizationId,authOverride={},origin=f.origin)=>io(process.env.AUTH_TEST_API_ORIGIN,{
    ...args,auth:{organizationId,...authOverride},extraHeaders:{Cookie:actor.cookie,Origin:origin},
  });
  const outcome=socket=>new Promise(resolve=>{
    socket.once('connect',()=>resolve('connected'));
    socket.once('connect_error',()=>resolve('denied'));
  });
  const connected=connect(f.staff,f.org.id);
  const forbidden=connect(f.staff,other.id);
  const invalidRequest=connect(f.staff,f.org.id,{rooms:[`tenant:${other.id}`]});
  const badOrigin=connect(f.staff,f.org.id,{},'https://untrusted.example.invalid');
  const ownerSocket=connect(f.owner,f.org.id);
  try {
    assert.deepEqual(await Promise.all([connected,forbidden,invalidRequest,badOrigin,ownerSocket].map(outcome)),
      ['connected','denied','denied','denied','connected']);
    const hints=[];
    ownerSocket.on('invalidate',hint=>hints.push(hint));
    const defaults=await preferences(f.owner);
    assert.equal(defaults.find(row=>row.type==='stock.low'&&row.channel==='email').enabled,false);
    await set(f.owner,'stock.low','email',true);
    await set(f.owner,'transfer.loss','in-app',false,422);
    await set(f.staff,'stock.low','in-app',false);
    await f.move(f.owner,'policies',200,{warehouseId:f.central.id,variantId:item.variantId,minShelfLife:0,reorderPoint:'50'},randomUUID(),'PUT');
    const key=randomUUID();
    const opening=f.opening(item,f.central.id,{accepted:'30',quarantined:'0'});
    await f.move(f.owner,'opening-stock',201,opening,key);
    await f.move(f.owner,'opening-stock',201,opening,key);
    const notice=await waitFor(async()=>(await list(f.owner)).items.find(row=>row.type==='stock.low')).catch(async error => {
      const progress = await stockNoticeProgress(f.org.id, f.central.id, item.variantId).catch(() => 'unavailable');
      context.diagnostic(`Stock notification progress: ${JSON.stringify(progress)}`);
      throw error;
    });
    assert.equal((await list(f.owner)).items.filter(row=>row.type==='stock.low').length,1);
    assert.equal((await list(f.staff)).items.length,0);
    assert.equal((await list(f.sales)).items.length,0);
    await f.expect(`${f.root}/notifications/${notice.id}/read`,f.staff,404,{method:'PATCH'});
    const unread=await f.expect(`${f.root}/notifications/unread-count`,f.owner,200);
    assert.equal(unread.unread,1);
    await waitFor(()=>hints.some(hint=>hint.category==='notifications'));
    assert.ok(hints.every(hint=>Object.keys(hint).length===1));
    const outbox=process.env.NOTIFICATION_MAIL_OUTBOX;
    assert.ok(outbox);
    const mail=await waitFor(async()=>{
      const names=await readdir(outbox).catch(()=>[]);
      if(!names.includes(`${notice.id}.json`))return false;
      return JSON.parse(await readFile(join(outbox,`${notice.id}.json`),'utf8'));
    });
    assert.equal(mail.to,f.owner.email);
    assert.equal(mail.subject,'Stock is at or below its reorder point');
    assert.ok(!JSON.stringify(mail).includes(String(item.variantId)));
    await f.expect(`${f.root}/notifications/${notice.id}/read`,f.owner,200,{method:'PATCH'});
    assert.equal((await list(f.owner,'read')).items[0].id,notice.id);
    assert.equal((await f.expect(`${f.root}/notifications/read-all`,f.owner,200,{method:'POST'})).marked,0);
    const fromTemp=relative(tmpdir(),outbox);
    assert.ok(fromTemp&&!fromTemp.startsWith('..')&&basename(outbox)==='f13-mail');
    const parked=join(dirname(outbox),`f13-mail-${randomUUID()}`);
    await rename(outbox,parked);
    let obstructed=false;
    let lateNotice;
    try {
      await writeFile(outbox,'isolated retry fixture',{flag:'wx'});
      obstructed=true;
      const retryItem=await f.product('NOTICE-EMAIL-RETRY');
      await f.move(f.owner,'policies',200,{warehouseId:f.central.id,variantId:retryItem.variantId,minShelfLife:0,reorderPoint:'50'},randomUUID(),'PUT');
      await f.move(f.owner,'opening-stock',201,f.opening(retryItem,f.central.id,{accepted:'25',quarantined:'0'}));
      lateNotice=await waitFor(async()=>(await list(f.owner)).items.find(row=>row.resourceId===retryItem.variantId));
      await waitFor(()=>withTenantFixtureMigrator(async db=>(await db.query(`SELECT j.attempts FROM public.job_execution_records j
        JOIN public.notification_email_intents i ON (i.organization_id,i.job_id)=(j.organization_id,j.id)
        WHERE i.notification_id=$1 AND i.state='pending' AND j.state='pending' AND j.attempts>0`,[lateNotice.id])).rows[0]));
      const stock=(await f.expect(`${f.inventory}/balances?warehouseId=${f.central.id}&variantId=${retryItem.variantId}`,f.owner,200)).items[0];
      assert.deepEqual([stock.physical,stock.reserved,stock.available],['25','0','25']);
    } finally {
      if(obstructed) await unlink(outbox);
      await rename(parked,outbox);
    }
    await waitFor(async()=>(await readdir(outbox)).includes(`${lateNotice.id}.json`));
    const disconnected=new Promise(resolve=>connected.once('disconnect',resolve));
    await f.expect(`${f.root}/members/${f.staffId}`,f.owner,200,{method:'DELETE'});
    assert.equal(await Promise.race([disconnected,delay(12_000).then(()=>false)]),'io server disconnect');
    await f.expect(`${f.root}/notifications`,f.staff,404);
  }finally{for(const socket of [connected,forbidden,invalidRequest,badOrigin,ownerSocket])socket.disconnect();}
});
