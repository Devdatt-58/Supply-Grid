import assert from "node:assert/strict";
import type {Client} from "pg";
import {targets,type Target} from "./target-guard.js";

export const fileRelations=["file_assets","file_assets_pkey","file_asset_storage_key","file_asset_tenant_id",
  "file_asset_job_purpose","file_asset_expiry","file_asset_owner"];
const api=["f12_file_access","f12_file_create"];
const worker=["f12_file_job_input","f12_file_result","f12_file_result_ready","f12_file_cleanup","f12_file_cleaned",
  "f12_catalog_preview","f12_catalog_confirm","f12_catalog_export"];
const helper=["f12_file_job_context","f12_file_preview_parts"];
export const fileEntrypoints=[...api,...worker,...helper];
export const actorEntrypoints=["f12_live_actor","f12_live_grants","f12_live_require"];

export async function reviewActorBoundaries(client:Client,target:Target) {
  const {runtime,helper,migrator}=targets[target];
  const workerRole=target==="test"?"supplygrid_test_worker":"supplygrid_worker";
  const rows=await client.query(`SELECT p.proname AS name,p.prosecdef AND p.proowner=$1::regrole
    AND p.proconfig=ARRAY['search_path=pg_catalog, pg_temp'] AS safe,
    NOT has_function_privilege($2,p.oid,'EXECUTE') AND NOT has_function_privilege($3,p.oid,'EXECUTE')
    AND has_function_privilege($4,p.oid,'EXECUTE') AND NOT EXISTS (SELECT FROM aclexplode(p.proacl) a
    WHERE a.grantee<>p.proowner AND (a.grantee<>$4::regrole OR a.is_grantable)) AS acl
    FROM pg_proc p WHERE p.pronamespace='public'::regnamespace AND left(p.proname,9)='f12_live_' ORDER BY name`,
  [helper,runtime,workerRole,migrator]);
  assert.deepEqual(rows.rows,actorEntrypoints.map((name)=>({name,safe:true,acl:true})));
}

export async function reviewFiles(client:Client,target:Target,analyticsReports=false) {
  const rights=targets[target];
  const workerRole=target==="test"?"supplygrid_test_worker":"supplygrid_worker";
  const routines=await client.query(`SELECT p.proname AS name,pg_get_userbyid(p.proowner) AS owner,p.prosecdef AS definer,
    p.proconfig=ARRAY['search_path=pg_catalog, pg_temp'] AS safe,has_function_privilege($2,p.oid,'EXECUTE') AS api,
    has_function_privilege($3,p.oid,'EXECUTE') AS worker,
    (p.proowner<>$4::regrole AND has_function_privilege($4,p.oid,'EXECUTE')) AS helper,
    NOT EXISTS (SELECT FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee<>p.proowner
      AND (a.grantee NOT IN ($2::regrole,$3::regrole,$4::regrole) OR a.is_grantable)) AS acl
    FROM pg_proc p WHERE p.pronamespace='public'::regnamespace AND $1::regrole IS NOT NULL
      AND (left(p.proname,9)='f12_file_' OR left(p.proname,12)='f12_catalog_') ORDER BY name`,
  [rights.migrator,rights.runtime,workerRole,rights.helper]);
  assert.deepEqual(routines.rows,[...fileEntrypoints,"f12_file_data"].sort().map((name)=>({name,
    owner:name.startsWith("f12_catalog_")?rights.helper:rights.migrator,definer:name!=="f12_file_data",safe:true,
    api:api.includes(name),worker:worker.includes(name),helper:helper.includes(name),acl:true,
  })));
  const relation=await client.query(`SELECT c.relrowsecurity AND c.relforcerowsecurity AND c.relowner=$1::regrole
    AND p.polname='file_asset_definer' AND p.polcmd='*' AND p.polpermissive AND p.polroles=ARRAY[$1::regrole::oid]
    AND pg_get_expr(p.polqual,c.oid)='true' AND pg_get_expr(p.polwithcheck,c.oid)='true' AS safe,
    NOT EXISTS (SELECT FROM aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) a WHERE a.grantee<>c.relowner) AS acl
    FROM pg_class c LEFT JOIN pg_policy p ON p.polrelid=c.oid WHERE c.oid='public.file_assets'::regclass`,[rights.migrator]);
  assert.deepEqual(relation.rows,[{safe:true,acl:true}]);
  const constraints=await client.query<{name:string}>(`SELECT conname AS name FROM pg_constraint
    WHERE conrelid='public.file_assets'::regclass AND contype<>'n' AND convalidated ORDER BY conname`);
  assert.deepEqual(constraints.rows.map(({name})=>name),["file_asset_contract","file_asset_job_fk","file_asset_job_purpose",
    "file_asset_owner_fk",...(analyticsReports ? ["file_asset_report_snapshot"] : []),"file_asset_states","file_asset_storage_key","file_asset_tenant_id","file_assets_organization_id_organizations_id_fk","file_assets_pkey"]);
}
