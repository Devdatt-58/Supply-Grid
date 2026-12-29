import assert from "node:assert/strict";
import type {Client} from "pg";
import {targets,type Target} from "./target-guard.js";

const tables=["notification_email_intents","notification_preferences","notifications"];
export const notificationRelations=[...tables,...tables.map(name=>`${name}_pkey`),"notification_email_job",
  "notification_tenant_id","notification_logical_alert","notification_inbox","notification_unread"];
const api=["f13_inbox","f13_preferences","f13_socket_state"];
const worker=["f13_consume","f13_scan","f13_mail_prepare","f13_mail_finish"];
const helper=["f13_can_access","f13_recipients","f13_event_candidates","f13_scheduled_candidates","f13_delivery_address","f13_socket_warehouses"];
export const notificationEntrypoints=[...api,...worker,...helper];

export async function reviewNotifications(client:Client,target:Target,hasFairness:boolean) {
  const roles=targets[target];
  const workerRole=target==="test"?"supplygrid_test_worker":"supplygrid_worker";
  const routine=await client.query(`SELECT p.proname AS name,p.prosecdef AS definer,pg_get_userbyid(p.proowner) AS owner,
    p.proconfig=ARRAY['search_path=pg_catalog, pg_temp'] AS safe,has_function_privilege($2,p.oid,'EXECUTE') AS api,
    has_function_privilege($3,p.oid,'EXECUTE') AS worker,has_function_privilege($1,p.oid,'EXECUTE') AS migrator,
    NOT EXISTS(SELECT FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee<>p.proowner
      AND (a.grantee NOT IN ($1::regrole,$2::regrole,$3::regrole) OR a.is_grantable)) AS acl
    FROM pg_proc p WHERE p.pronamespace='public'::regnamespace AND left(p.proname,4)='f13_' ORDER BY name`,
  [roles.migrator,roles.runtime,workerRole]);
  const entries=[...notificationEntrypoints,...(hasFairness?["f13_queue_claim"]:[])];
  assert.deepEqual(routine.rows,[...entries,"f13_types","f13_required","f13_channel","f13_post_notice"].sort().map(name=>({
    name,definer:entries.includes(name),owner:helper.includes(name)?roles.helper:roles.migrator,
    safe:true,api:api.includes(name),worker:worker.includes(name)||(hasFairness&&name==="f13_queue_claim"),migrator:true,acl:true,
  })));
  const relation=await client.query(`SELECT c.relname AS name,c.relrowsecurity AND c.relforcerowsecurity AND c.relowner=$1::regrole
    AND p.polname='f13_definer' AND p.polpermissive AND p.polcmd='*' AND p.polroles=ARRAY[$1::regrole::oid]
    AND pg_get_expr(p.polqual,c.oid)='true' AND pg_get_expr(p.polwithcheck,c.oid)='true' AS safe,
    NOT EXISTS(SELECT FROM aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) a WHERE a.grantee<>c.relowner) AS acl
    FROM pg_class c LEFT JOIN pg_policy p ON p.polrelid=c.oid WHERE c.relnamespace='public'::regnamespace
      AND c.relname=ANY($2::text[]) ORDER BY name`,[roles.migrator,tables]);
  assert.deepEqual(relation.rows,tables.map(name=>({name,safe:true,acl:true})));
  const keys=await client.query<{name:string;definition:string}>(`SELECT conname AS name,pg_get_constraintdef(c.oid) AS definition
    FROM pg_constraint c JOIN pg_class r ON r.oid=c.conrelid WHERE r.relnamespace='public'::regnamespace AND r.relname=ANY($1::text[])
      AND c.contype IN ('f','p','u') AND c.convalidated ORDER BY name`,[tables]);
  assert.deepEqual(keys.rows.map(row=>row.name),["notification_email_intents_organization_id_organizations_id_fk",
    "notification_email_intents_pkey","notification_email_job","notification_email_job_fk","notification_email_notice_fk",
    "notification_event_fk","notification_logical_alert","notification_preferences_member_fk","notification_preferences_organization_id_organizations_id_fk",
    "notification_preferences_pkey","notification_recipient_fk","notification_tenant_id","notification_warehouse_fk",
    "notifications_organization_id_organizations_id_fk","notifications_pkey"]);
  assert.ok(keys.rows.filter(row=>row.name.endsWith("_fk")&&!row.name.endsWith("organizations_id_fk"))
    .every(row=>row.definition.startsWith("FOREIGN KEY (organization_id,")));
}
