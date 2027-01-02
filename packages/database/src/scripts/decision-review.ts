
import assert from "node:assert/strict";
import type { Client } from "pg";
import { targets, type Target } from "./target-guard.js";

const tables = ["decision_policies","decision_runs","recommendations"];
export const decisionRelations = [...tables,"decision_policy_key","decision_run_scope_id","decision_run_scope_time","decision_runs_pkey",
  "recommendation_active_allocations","recommendation_active_kind","recommendation_tenant_id","recommendations_pkey"];

const api = ["f15_policy","f15_read"];
const workerFunctions = ["f15_job_input","f15_publish","f15_schedule"];
const helperFunctions = ["f15_capacity","f15_inbound","f15_operational","f15_policy_scope","f15_schedule","f15_suppliers","f15_visibility"];
const definer = ["f15_operational","f15_policy_scope","f15_visibility","f15_schedule"];
export const decisionEntrypoints = [...new Set([...api,...workerFunctions,...definer,"f15_notice_scope","f15_schedule_org"])];

export async function reviewDecisions(client: Client, target: Target, actionCenter = false) {
  const { runtime, migrator, helper } = targets[target];
  const worker = target === "test" ? "supplygrid_test_worker" : "supplygrid_worker";
  const policies = await client.query(`SELECT c.relname AS name,c.relrowsecurity AND c.relforcerowsecurity AS forced,
    p.polname AS policy,CASE WHEN $6::boolean AND c.relname IN ('recommendations','decision_runs')
      THEN cardinality(p.polroles)=2 AND p.polroles @> ARRAY[to_regrole($2)::oid,to_regrole($5)::oid]
      ELSE p.polroles=ARRAY[to_regrole($2)::oid] END AS scoped_role,
    pg_get_expr(p.polqual,c.oid) LIKE '%app.organization_id%' AS tenant_bound,
    has_table_privilege($3,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE') AS runtime,
    has_table_privilege($4,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE') AS worker
    FROM pg_class c JOIN pg_policy p ON p.polrelid=c.oid
    WHERE c.relnamespace='public'::regnamespace AND c.relname=ANY($1) ORDER BY c.relname`, [tables,migrator,runtime,worker,helper,actionCenter]);
  assert.deepEqual(policies.rows, tables.map(name => ({name,forced:true,policy:"f15_tenant",scoped_role:true,tenant_bound:true,runtime:false,worker:false})));
  const routines = await client.query(`SELECT p.proname AS name,pg_get_userbyid(p.proowner) AS owner,p.prosecdef AS definer,
    p.proconfig=ARRAY['search_path=pg_catalog, pg_temp'] AS safe_path,
    has_function_privilege($1,p.oid,'EXECUTE') AS runtime,has_function_privilege($2,p.oid,'EXECUTE') AS worker,
    EXISTS (SELECT FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee=0) AS public_execute
    FROM pg_proc p WHERE p.pronamespace='public'::regnamespace AND left(p.proname,4)='f15_' ORDER BY p.proname`, [runtime,worker]);
  const names = [...new Set([...decisionEntrypoints,...helperFunctions,"f15_input","f15_site"])].sort();
  assert.deepEqual(routines.rows, names.map(name => ({
    name, owner: helperFunctions.includes(name) ? helper : migrator, definer: decisionEntrypoints.includes(name),
    safe_path: true, runtime: api.includes(name), worker: workerFunctions.includes(name), public_execute: false,
  })));
}
