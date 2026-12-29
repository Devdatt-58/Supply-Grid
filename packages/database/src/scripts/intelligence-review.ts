
import assert from "node:assert/strict";
import type { Client } from "pg";
import { targets, type Target } from "./target-guard.js";

const tables = ["demand_datasets", "demand_forecasts", "forecast_evaluations", "forecast_runs", "imported_demand"];
export const forecastRelations = [...tables, "demand_datasets_pkey", "demand_dataset_tenant_id", "demand_forecast_key",
  "forecast_evaluation_key", "forecast_runs_pkey", "forecast_run_tenant_id", "forecast_run_scope_id",
  "forecast_run_scope_time", "imported_demand_key"];

const apiRoutines = ["f14_read", "f14_submit"];
const workerRoutines = ["f14_confirm_demand", "f14_import_asset", "f14_publish", "f14_schedule", "f14_stage_demand", "f14_training"];
const helperRoutines = ["f14_authorize", "f14_can_job", "f14_catalog", "f14_location_day", "f14_sales_observations", "f14_schedule"];
export const forecastEntrypoints = [...new Set([...apiRoutines, ...workerRoutines, ...helperRoutines, "f14_schedule_org"])];

export async function reviewIntelligence(client: Client, target: Target) {
  const { runtime, migrator, helper } = targets[target];
  const worker = target === "test" ? "supplygrid_test_worker" : "supplygrid_worker";
  const policies = await client.query(`SELECT c.relname AS name,c.relrowsecurity AND c.relforcerowsecurity AS forced,
    p.polname AS policy,p.polroles=ARRAY[to_regrole($2)::oid] AS scoped_role,
    pg_get_expr(p.polqual,c.oid) LIKE '%app.organization_id%' AS tenant_bound,
    has_table_privilege($3,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE') AS runtime,
    has_table_privilege($4,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE') AS worker
    FROM pg_class c JOIN pg_policy p ON p.polrelid=c.oid
    WHERE c.relnamespace='public'::regnamespace AND c.relname=ANY($1) ORDER BY c.relname`, [tables,migrator,runtime,worker]);
  assert.deepEqual(policies.rows, tables.map(name => ({name,forced:true,policy:"f14_tenant",scoped_role:true,tenant_bound:true,runtime:false,worker:false})));
  const routines = await client.query(`SELECT p.proname AS name,pg_get_userbyid(p.proowner) AS owner,p.prosecdef AS definer,
    p.proconfig=ARRAY['search_path=pg_catalog, pg_temp'] AS safe_path,
    has_function_privilege($1,p.oid,'EXECUTE') AS runtime,has_function_privilege($2,p.oid,'EXECUTE') AS worker,
    EXISTS (SELECT FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee=0) AS public_execute
    FROM pg_proc p WHERE p.pronamespace='public'::regnamespace AND left(p.proname,4)='f14_' ORDER BY p.proname`, [runtime,worker]);
  const names = [...forecastEntrypoints, "f14_history", "f14_worker_job"].sort();
  assert.deepEqual(routines.rows, names.map(name => ({
    name, owner: helperRoutines.includes(name) ? helper : migrator, definer: forecastEntrypoints.includes(name),
    safe_path: true, runtime: apiRoutines.includes(name), worker: workerRoutines.includes(name), public_execute: false,
  })));
}
