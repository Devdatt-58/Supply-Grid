import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import type { Client } from "pg";
import { targets, type Target } from "./target-guard.js";

const tables = ["warehouse_members", "warehouses"];
export const warehouseRelations = [...tables, "warehouse_members_location_role", "warehouse_members_member_idx",
  "warehouse_members_pkey", "warehouses_creation_key", "warehouses_pkey", "warehouses_tenant_code",
  "warehouses_tenant_id", "warehouses_tenant_status_code_idx"];
export const warehouseEntrypoints = ["f06_grant_scope", "f06_member_locations", "f06_read_warehouse",
  "f06_replace_locations", "f06_staff", "f06_write_warehouse"];

// Deparsed definitions include ordered index keys, check expressions, referential actions,
// trigger conditions/events, and full routine declarations and bodies.
export async function warehouseDefinitionHashes(client: Client, hasInventory = false, hasProcurement = false, hasFulfillment = false, hasReturns = false, hasTransfers = false) {
  const constraints = await client.query(`SELECT conname, convalidated, condeferrable, condeferred,
    replace(pg_get_constraintdef(c.oid), 'public.', '') AS definition
    FROM pg_constraint c JOIN pg_class t ON t.oid=c.conrelid JOIN pg_namespace n ON n.oid=t.relnamespace
    WHERE n.nspname='public' AND t.relname=ANY($1::text[]) ORDER BY conname COLLATE "C"`, [tables]);
  const indexes = await client.query(`SELECT i.relname, x.indisvalid, x.indisready, pg_get_indexdef(i.oid) AS definition
    FROM pg_index x JOIN pg_class t ON t.oid=x.indrelid JOIN pg_class i ON i.oid=x.indexrelid
    JOIN pg_namespace n ON n.oid=t.relnamespace WHERE n.nspname='public' AND t.relname=ANY($1::text[])
    ORDER BY i.relname COLLATE "C"`, [tables]);
  const triggers = await client.query(`SELECT tgname, tgenabled, replace(pg_get_triggerdef(t.oid), 'public.', '') AS definition
    FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='public' AND NOT t.tgisinternal AND (NOT $2::boolean OR left(tgname,4)<>'f07_')
      AND (c.relname=ANY($1::text[]) OR left(tgname,4)='f06_') AND (NOT $3::boolean OR left(tgname,4)<>'f09_')
      AND (NOT $4::boolean OR NOT starts_with(tgname,'f10_sales_'))
      AND (NOT $5::boolean OR NOT starts_with(tgname,'f10_return_'))
      AND (NOT $6::boolean OR NOT starts_with(tgname,'f11_'))
    ORDER BY tgname COLLATE "C"`, [tables, hasInventory, hasProcurement, hasFulfillment, hasReturns, hasTransfers]);
  const routines = await client.query(`SELECT pg_get_functiondef(p.oid) AS definition FROM pg_proc p
    JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND left(proname,4)='f06_'
    ORDER BY proname COLLATE "C"`);
  return Object.fromEntries(Object.entries({ constraints, indexes, triggers, routines }).map(([kind, result]) =>
    [kind, createHash("sha256").update(JSON.stringify(result.rows)).digest("hex")]));
}

export async function reviewWarehouses(client: Client, target: Target, hasInventory = false, hasProcurement = false, hasFulfillment = false, hasReturns = false, hasTransfers = false) {
  const { runtime, helper } = targets[target];
  const hashes = await warehouseDefinitionHashes(client, hasInventory, hasProcurement, hasFulfillment, hasReturns, hasTransfers);
  assert.deepEqual(hashes, {
    constraints: "1ed217f8cba310738468b96ea36bfd93a895522804d87398e84bf9a2fbdc4024",
    indexes: "3efc9bc033d3e56cd0c751088a0aac5f388e276ba5ed66cc33eebcc82a358e99",
    triggers: "8f2ad2e636d14010cf36bad720e349263067f34536de45d5a661d7285d458028",
    routines: "e5e2345f0ed1dad8d5c8daf3834e7448b1b12456f1c99f220040f51fe2d51f9e",
  }, "Warehouse constraint, index, trigger or routine definition drift");
  const policies = await client.query(`SELECT c.relname AS name,c.relrowsecurity AND c.relforcerowsecurity AS forced,
    polname,polcmd,polpermissive,polroles=ARRAY[$2::regrole::oid] AS helper,
    pg_get_expr(polqual,c.oid) AS predicate,pg_get_expr(polwithcheck,c.oid) AS check_expression
    FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace LEFT JOIN pg_policy p ON p.polrelid=c.oid
    WHERE n.nspname='public' AND c.relname=ANY($1::text[]) ORDER BY c.relname`, [tables, helper]);
  const tenant = "(organization_id = (NULLIF(current_setting('app.organization_id'::text, true), ''::text))::uuid)";
  assert.deepEqual(policies.rows, tables.map((name) => ({ name, forced: true, polname: "f06_tenant", polcmd: "*",
    polpermissive: true, helper: true, predicate: tenant, check_expression: tenant })));
  const grants = await client.query(`SELECT c.relname AS name,a.privilege_type AS privilege,
    a.grantee=$2::regrole AND NOT a.is_grantable AS helper
    FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace CROSS JOIN LATERAL aclexplode(c.relacl) a
    WHERE n.nspname='public' AND c.relname=ANY($1::text[]) AND a.grantee<>c.relowner ORDER BY name,privilege`, [tables, helper]);
  assert.deepEqual(grants.rows, [
    ...["DELETE", "INSERT", "SELECT"].map((privilege) => ({ name: "warehouse_members", privilege, helper: true })),
    ...["INSERT", "SELECT", "UPDATE"].map((privilege) => ({ name: "warehouses", privilege, helper: true })),
  ]);
  const runtimeRights = await client.query(`SELECT
    has_table_privilege($2,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') AS table_access,
    has_any_column_privilege($2,c.oid,'SELECT,INSERT,UPDATE,REFERENCES') AS column_access,
    EXISTS(SELECT FROM pg_attribute a WHERE a.attrelid=c.oid AND a.attacl IS NOT NULL) AS column_acl
    FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relname=ANY($1::text[])`,
  [tables, runtime]);
  assert.deepEqual(runtimeRights.rows, tables.map(() => ({ table_access: false, column_access: false, column_acl: false })));
  const routines = await client.query(`SELECT p.proname AS name,p.prosecdef AS definer,p.proowner=$2::regrole AS owner,
    proconfig=ARRAY['search_path=pg_catalog, pg_temp'] AS path,has_function_privilege($1,p.oid,'EXECUTE') AS runtime,
    EXISTS (SELECT FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
      WHERE a.grantee<>p.proowner AND (a.grantee<>$1::regrole OR a.is_grantable)) AS unexpected
    FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND left(p.proname,4)='f06_'
    ORDER BY p.proname COLLATE "C"`, [runtime, helper]);
  const internals = ["f06_default_permissions", "f06_detail", "f06_eligible_roles", "f06_member_eligibility",
    "f06_member_state", "f06_scope", "f06_seed_role", "f06_summary", "f06_warehouse_identity"];
  assert.deepEqual(routines.rows, [...warehouseEntrypoints, ...internals].sort().map((name) => ({
    name, definer: warehouseEntrypoints.includes(name), owner: true, path: true,
    runtime: warehouseEntrypoints.includes(name), unexpected: false,
  })));
}
