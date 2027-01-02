import assert from "node:assert/strict";
import type { Client } from "pg";
import { targets, type Target } from "./target-guard.js";

const tables = ["recommendation_actions", "recommendation_outcomes"];
const commands = ["f16_center", "f16_command", "f16_detail"];
const routines = [...commands, "f16_actor", "f16_create_draft", "f16_current_input", "f16_execute_allowed", "f16_outcome", "f16_state", "f16_visible"].sort();

export const actionCenterRelations = [...tables, "recommendation_action_version", "recommendation_center_listing",
  "recommendation_outcome_key", "recommendation_outcome_purchase_key", "recommendation_outcome_transfer_key"];
export const actionCenterEntrypoints = [...commands, "f16_current_input"];

export async function reviewActionCenter(client: Client, target: Target) {
  const { runtime, migrator, helper } = targets[target];
  const worker = target === "test" ? "supplygrid_test_worker" : "supplygrid_worker";
  const policies = await client.query(`SELECT c.relname AS name,c.relrowsecurity AND c.relforcerowsecurity AS forced,
    cardinality(p.polroles)=2 AND p.polroles @> ARRAY[to_regrole($2)::oid,to_regrole($5)::oid] AS scoped,
    pg_get_expr(p.polqual,c.oid) LIKE '%app.organization_id%' AS tenant,
    has_table_privilege($3,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE') AS runtime,
    has_table_privilege($4,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE') AS worker
    FROM pg_class c JOIN pg_policy p ON p.polrelid=c.oid
    WHERE c.relnamespace='public'::regnamespace AND c.relname=ANY($1) ORDER BY c.relname`, [tables,migrator,runtime,worker,helper]);
  assert.deepEqual(policies.rows, tables.map(name => ({ name, forced: true, scoped: true, tenant: true, runtime: false, worker: false })));
  const functions = await client.query(`SELECT p.proname AS name,
    pg_get_userbyid(p.proowner)=CASE WHEN p.proname='f16_current_input' THEN $1 ELSE $4 END AS owned,p.prosecdef AS definer,
    p.proconfig=ARRAY['search_path=pg_catalog, pg_temp'] AS safe_path,has_function_privilege($2,p.oid,'EXECUTE') AS runtime,
    has_function_privilege($3,p.oid,'EXECUTE') AS worker,
    EXISTS (SELECT FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee=0) AS public_execute
    FROM pg_proc p WHERE p.pronamespace='public'::regnamespace AND left(p.proname,4)='f16_' ORDER BY p.proname`, [migrator,runtime,worker,helper]);
  assert.deepEqual(functions.rows, routines.map(name => ({ name, owned: true, definer: actionCenterEntrypoints.includes(name), safe_path: true,
    runtime: commands.includes(name), worker: false, public_execute: false })));
}
