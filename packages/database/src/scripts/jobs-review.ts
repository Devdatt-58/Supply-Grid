import assert from "node:assert/strict";
import type { Client } from "pg";
import { targets, type Target } from "./target-guard.js";

export const jobRelations = ["job_execution_records", "job_execution_records_pkey", "job_execution_tenant_id",
  "job_execution_operation", "job_execution_pending", "job_execution_actor_history"];

const apiEntries = ["f12_job_replay", "f12_job_status", "f12_job_submit"];
const workerEntries = ["f12_job_claim", "f12_job_finish", "f12_job_lock", "f12_job_progress",
  "f12_job_publish", "f12_job_recover", "f12_job_start"];
export const jobEntrypoints = [...apiEntries, ...workerEntries];
export const outboxEntrypoints = ["f12_outbox_ack","f12_outbox_claim"];
export const outboxRelations = ["outbox_event_tenant_id","outbox_relay_leases","outbox_relay_leases_pkey"];
export const eventEntrypoints = ["f12_event_fanout","f12_event_observe","f12_event_read"];
export const eventRelations = ["event_aggregate_versions","event_aggregate_versions_pkey","processed_events","processed_events_pkey"];
const maintenanceWorker = ["f12_maintenance_run","f12_schedule"];
export const maintenanceEntrypoints = [...maintenanceWorker,"f12_maintenance_enqueue","f12_maintenance_scope"];

export async function reviewMaintenance(client:Client,target:Target) {
  const { runtime,migrator,helper }=targets[target];
  const worker=target==="test"?"supplygrid_test_worker":"supplygrid_worker";
  const rows=await client.query(`SELECT p.proname AS name,pg_get_userbyid(p.proowner) AS owner,
    p.prosecdef AND p.proconfig=ARRAY['search_path=pg_catalog, pg_temp'] AS safe,
    has_function_privilege($4,p.oid,'EXECUTE') AS worker,
    NOT has_function_privilege($3,p.oid,'EXECUTE') AND NOT EXISTS
      (SELECT FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee<>p.proowner
      AND (a.grantee<>CASE WHEN p.proowner=$2::regrole THEN $4::regrole ELSE $2::regrole END OR a.is_grantable)) AS acl
    FROM pg_proc p WHERE p.pronamespace='public'::regnamespace AND (left(p.proname,16)='f12_maintenance_'
      OR p.proname='f12_schedule') AND $1::regrole IS NOT NULL ORDER BY name`,[migrator,helper,runtime,worker]);
  assert.deepEqual(rows.rows,[...maintenanceEntrypoints].sort().map((name)=>({name,owner:maintenanceWorker.includes(name)?helper:migrator,
    safe:true,worker:maintenanceWorker.includes(name),acl:true})));
}

export async function reviewOutbox(client: Client,target: Target) {
  const {runtime,migrator}=targets[target];
  const worker=target==="test"?"supplygrid_test_worker":"supplygrid_worker";
  const rows=await client.query(`SELECT p.proname AS name,p.prosecdef AND p.proowner=$1::regrole
    AND p.proconfig=ARRAY['search_path=pg_catalog, pg_temp'] AS safe,
    NOT has_function_privilege($2,p.oid,'EXECUTE') AND has_function_privilege($3,p.oid,'EXECUTE')
    AND NOT EXISTS (SELECT FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
      WHERE a.grantee<>p.proowner AND (a.grantee<>$3::regrole OR a.is_grantable)) AS acl
    FROM pg_proc p WHERE p.pronamespace='public'::regnamespace AND left(p.proname,11)='f12_outbox_' ORDER BY name`,
  [migrator,runtime,worker]);
  assert.deepEqual(rows.rows,outboxEntrypoints.map((name)=>({name,safe:true,acl:true})));
  const lease=await client.query(`SELECT c.relrowsecurity AND c.relforcerowsecurity
    AND p.polname='outbox_relay_definer' AND p.polcmd='*' AND p.polpermissive AND p.polroles=ARRAY[$1::regrole::oid]
    AND pg_get_expr(p.polqual,c.oid)='true' AND pg_get_expr(p.polwithcheck,c.oid)='true' AS safe,
    NOT EXISTS (SELECT FROM aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) a WHERE a.grantee<>c.relowner) AS acl
    FROM pg_class c LEFT JOIN pg_policy p ON p.polrelid=c.oid WHERE c.oid='public.outbox_relay_leases'::regclass`,[migrator]);
  assert.deepEqual(lease.rows,[{safe:true,acl:true}]);
  const key=await client.query(`SELECT pg_get_constraintdef(oid) AS definition FROM pg_constraint
    WHERE conrelid='public.outbox_events'::regclass AND conname='outbox_event_tenant_id' AND convalidated`);
  assert.deepEqual(key.rows,[{definition:"UNIQUE (organization_id, event_id)"}]);
}

export async function reviewEvents(client:Client,target:Target) {
  const {runtime,migrator}=targets[target];
  const worker=target==="test"?"supplygrid_test_worker":"supplygrid_worker";
  const routines=await client.query(`SELECT p.proname AS name,p.prosecdef AS definer,p.proowner=$1::regrole
    AND p.proconfig=ARRAY['search_path=pg_catalog, pg_temp'] AS safe,has_function_privilege($3,p.oid,'EXECUTE') AS worker,
    NOT has_function_privilege($2,p.oid,'EXECUTE') AND NOT EXISTS
      (SELECT FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
      WHERE a.grantee<>p.proowner AND (a.grantee<>$3::regrole OR a.is_grantable)) AS acl
    FROM pg_proc p WHERE p.pronamespace='public'::regnamespace AND left(p.proname,10)='f12_event_' ORDER BY name`,
  [migrator,runtime,worker]);
  assert.deepEqual(routines.rows,[...eventEntrypoints,"f12_event_record","f12_event_routes"].sort().map((name)=>({
    name,definer:eventEntrypoints.includes(name),safe:true,worker:eventEntrypoints.includes(name),acl:true,
  })));
  const relations=await client.query(`SELECT c.relname AS name,c.relrowsecurity AND c.relforcerowsecurity
    AND c.relowner=$1::regrole AND p.polname='event_consumer_definer' AND p.polcmd='*' AND p.polpermissive
    AND p.polroles=ARRAY[$1::regrole::oid] AND pg_get_expr(p.polqual,c.oid)='true' AND pg_get_expr(p.polwithcheck,c.oid)='true' AS safe,
    NOT EXISTS (SELECT FROM aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) a WHERE a.grantee<>c.relowner) AS acl
    FROM pg_class c LEFT JOIN pg_policy p ON p.polrelid=c.oid
    WHERE c.relnamespace='public'::regnamespace AND c.relname IN ('event_aggregate_versions','processed_events') ORDER BY name`,[migrator]);
  assert.deepEqual(relations.rows,["event_aggregate_versions","processed_events"].map((name)=>({name,safe:true,acl:true})));
}

export async function reviewJobs(client: Client, target: Target) {
  const { runtime, migrator } = targets[target];
  const worker = target === "test" ? "supplygrid_test_worker" : "supplygrid_worker";
  const rights = await client.query(`SELECT r.rolcanlogin AND NOT (r.rolsuper OR r.rolinherit OR r.rolcreatedb
    OR r.rolcreaterole OR r.rolbypassrls OR r.rolreplication) AND NOT EXISTS
      (SELECT FROM pg_auth_members m WHERE r.oid IN (m.roleid,m.member))
    AND has_database_privilege(r.oid,current_database(),'CONNECT')
    AND NOT has_database_privilege(r.oid,current_database(),'CREATE,TEMP')
    AND has_schema_privilege(r.oid,'public','USAGE') AND NOT has_schema_privilege(r.oid,'public','CREATE') AS safe
    FROM pg_roles r WHERE r.rolname=$1`, [worker]);
  assert.deepEqual(rights.rows, [{ safe: true }]);
  const rows = await client.query(`SELECT p.proname AS name,p.prosecdef AS definer,
    p.proowner=$1::regrole AND p.proconfig=ARRAY['search_path=pg_catalog, pg_temp'] AS safe,
    has_function_privilege($2,p.oid,'EXECUTE') AS api,has_function_privilege($3,p.oid,'EXECUTE') AS worker,
    NOT EXISTS (SELECT FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
      WHERE a.grantee<>p.proowner AND (a.grantee NOT IN ($2::regrole,$3::regrole) OR a.is_grantable)) AS acl
    FROM pg_proc p WHERE p.pronamespace='public'::regnamespace AND left(p.proname,8)='f12_job_' ORDER BY name`,
  [migrator,runtime,worker]);
  assert.deepEqual(rows.rows,[...jobEntrypoints,"f12_job_projection"].sort().map((name)=>({name,
    definer:name!=="f12_job_projection",safe:true,api:apiEntries.includes(name),worker:workerEntries.includes(name),acl:true,
  })));
  const table = await client.query(`SELECT c.relrowsecurity AND c.relforcerowsecurity AND c.relowner=$1::regrole
    AND p.polname='job_execution_definer' AND p.polcmd='*' AND p.polpermissive AND p.polroles=ARRAY[0::oid]
    AND pg_get_expr(p.polqual,c.oid)=pg_get_expr(p.polwithcheck,c.oid) AS safe,
    NOT EXISTS (SELECT FROM aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) a WHERE a.grantee<>c.relowner) AS acl,
    pg_get_expr(p.polqual,c.oid) AS predicate
    FROM pg_class c LEFT JOIN pg_policy p ON p.polrelid=c.oid WHERE c.oid='public.job_execution_records'::regclass`, [migrator]);
  assert.deepEqual(table.rows,[{safe:true,acl:true,
    predicate:"(CURRENT_USER = ANY (ARRAY['supplygrid_migrator'::name, 'supplygrid_test_migrator'::name]))",
  }]);
  const direct = await client.query(`SELECT c.relname FROM pg_class c
    WHERE c.relnamespace='public'::regnamespace AND c.relkind='r'
    AND (has_table_privilege($1,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,TRIGGER,REFERENCES')
      OR has_any_column_privilege($1,c.oid,'SELECT,INSERT,UPDATE,REFERENCES'))`, [worker]);
  assert.deepEqual(direct.rows, []);
  const constraints = await client.query<{ conname: string }>(`SELECT conname FROM pg_constraint
    WHERE conrelid='public.job_execution_records'::regclass AND contype<>'n' AND convalidated ORDER BY conname`);
  assert.deepEqual(constraints.rows.map(({conname})=>conname), ["job_execution_actor_fk","job_execution_contract",
    "job_execution_operation","job_execution_records_organization_id_organizations_id_fk","job_execution_records_pkey",
    "job_execution_state","job_execution_tenant_id"]);
}
