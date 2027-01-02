import assert from "node:assert/strict";
import type { Client } from "pg";
import { targets, type Target } from "./target-guard.js";

const analytics = ["f17_actor","f17_cost_flow","f17_dashboard","f17_data_row","f17_expiry","f17_forecast_source",
  "f17_forecasts","f17_inventory","f17_procurement","f17_read","f17_recommendations","f17_report","f17_sales","f17_sites",
  "f17_stock_age","f17_stockouts","f17_turnover","f17_warehouses"];
const reportRoutines = ["f17_clear_expired_report","f17_export_actor","f17_export_input","f17_export_timezone","f17_export_view",
  "f17_finish_file","f17_scope_hash","f17_scope_valid","f17_stage_file","f17_submit","f17_worker_context"];
const worker = ["f17_export_input","f17_finish_file","f17_stage_file"];
const exportBridges = ["f17_export_timezone","f17_export_view","f17_scope_hash"];
export const analyticsEntrypoints = ["f17_read","f17_forecast_source"];
export const reportEntrypoints = [...worker,...exportBridges,"f17_submit"];

export async function reviewAnalytics(client: Client, target: Target, hasReports: boolean) {
  const { helper, migrator, runtime } = targets[target];
  const workerRole = target === "test" ? "supplygrid_test_worker" : "supplygrid_worker";
  const functions = await client.query(`SELECT p.proname AS name,pg_get_userbyid(p.proowner) AS owner,p.prosecdef AS definer,
    p.proconfig=ARRAY['search_path=pg_catalog, pg_temp'] AS safe,has_function_privilege($1,p.oid,'EXECUTE') AS api,
    has_function_privilege($2,p.oid,'EXECUTE') AS worker,
    EXISTS (SELECT FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee=0) AS public_execute
    FROM pg_proc p WHERE p.pronamespace='public'::regnamespace AND left(p.proname,4)='f17_' ORDER BY p.proname`, [runtime,workerRole]);
  assert.deepEqual(functions.rows,[...analytics,...(hasReports ? reportRoutines : [])].sort().map(name => ({
    name, owner: name==="f17_forecast_source" || (reportRoutines.includes(name) && !exportBridges.includes(name)) ? migrator : helper,
    definer: analyticsEntrypoints.includes(name) || reportEntrypoints.includes(name), safe: true,
    api: name==="f17_read" || name==="f17_submit", worker: worker.includes(name), public_execute: false,
  })));
  if (hasReports) {
    const trigger = await client.query(`SELECT t.tgenabled='O' AND p.proname='f17_clear_expired_report' AS safe
      FROM pg_trigger t JOIN pg_proc p ON p.oid=t.tgfoid WHERE t.tgrelid='public.file_assets'::regclass AND t.tgname='f17_clear_expired_report'`);
    assert.deepEqual(trigger.rows,[{safe:true}]);
  }
}
