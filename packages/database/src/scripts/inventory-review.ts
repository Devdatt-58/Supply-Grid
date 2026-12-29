import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import type { Client } from "pg";
import { targets, type Target } from "./target-guard.js";

const grants = {
  inventory_approval_grants: ["DELETE", "INSERT", "SELECT", "UPDATE"],
  inventory_balances: ["INSERT", "SELECT", "UPDATE"],
  inventory_commands: ["INSERT", "SELECT", "UPDATE"],
  inventory_opening_previews: ["DELETE", "INSERT", "SELECT", "UPDATE"],
  inventory_policies: ["INSERT", "SELECT", "UPDATE"],
  outbox_events: ["INSERT", "SELECT"],
  reservation_allocations: ["INSERT", "SELECT", "UPDATE"],
  stock_adjustments: ["INSERT", "SELECT", "UPDATE"],
  stock_batch_codes: ["INSERT", "SELECT"],
  stock_batches: ["INSERT", "SELECT", "UPDATE"],
  stock_movements: ["INSERT", "SELECT"],
  stock_reservations: ["INSERT", "SELECT", "UPDATE"],
};
export const inventoryEntrypoints = ["f07_read", "f07_write"];
export const inventoryRelations = [...Object.keys(grants),
  "inventory_approval_grant_key", "inventory_balance_key", "inventory_balances_pkey", "inventory_command_actor_key",
  "inventory_command_tenant_id", "inventory_commands_pkey", "inventory_opening_previews_pkey", "inventory_policy_key",
  "inventory_preview_expiry", "inventory_variant_locations", "outbox_events_pkey", "outbox_pending",
  "reservation_allocation_batch", "reservation_allocation_key", "reservation_allocation_order", "inventory_adjustment_stock",
  "stock_adjustments_pkey", "stock_batch_allocation", "stock_batch_code_key", "stock_batch_identity",
  "stock_batch_receipt_line", "stock_batches_pkey", "stock_movement_history", "stock_movement_sequence", "stock_movements_pkey",
  "stock_movements_sequence_seq", "stock_reservation_expiry", "stock_reservation_owner", "stock_reservation_scope", "stock_reservations_pkey",
];
export const inventoryTestRelations = ["inventory_test_owners", "inventory_test_owners_pkey"];

export async function inventoryDefinitionHashes(client: Client, hasProcurement = false, hasOutbox = false) {
  const tables = Object.keys(grants);
  const constraints = await client.query(`SELECT t.relname,conname,convalidated,condeferrable,condeferred,
    replace(pg_get_constraintdef(c.oid),'public.','') AS definition FROM pg_constraint c
    JOIN pg_class t ON t.oid=c.conrelid JOIN pg_namespace n ON n.oid=t.relnamespace
    WHERE n.nspname='public' AND t.relname=ANY($1::text[])
    AND conname NOT IN ('stock_reservations_fixture_fk','stock_reservations_inactive','stock_reservation_no_fixture')
    AND (NOT $2::boolean OR conname<>'outbox_event_tenant_id')
    ORDER BY t.relname COLLATE "C",conname COLLATE "C"`, [tables,hasOutbox]);
  const indexes = await client.query(`SELECT i.relname,x.indisvalid,x.indisready,
    replace(pg_get_indexdef(i.oid),'public.','') AS definition FROM pg_index x
    JOIN pg_class t ON t.oid=x.indrelid JOIN pg_class i ON i.oid=x.indexrelid JOIN pg_namespace n ON n.oid=t.relnamespace
    WHERE n.nspname='public' AND t.relname=ANY($1::text[]) AND (NOT $2::boolean OR i.relname<>'outbox_event_tenant_id')
    ORDER BY i.relname COLLATE "C"`, [tables,hasOutbox]);
  const triggers = await client.query(`SELECT c.relname,tgname,tgenabled,replace(pg_get_triggerdef(t.oid),'public.','') AS definition
    FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='public' AND NOT t.tgisinternal AND (c.relname=ANY($1::text[]) OR left(tgname,4)='f07_')
      AND (NOT $2::boolean OR left(tgname,4)<>'f09_')
    ORDER BY c.relname COLLATE "C",tgname COLLATE "C"`, [tables,hasProcurement]);
  const routines = await client.query(`SELECT pg_get_functiondef(p.oid) AS definition
    FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND left(proname,4)='f07_'
    ORDER BY proname COLLATE "C"`);
  return Object.fromEntries(Object.entries({ constraints,indexes,triggers,routines }).map(([kind,result]) =>
    [kind,createHash("sha256").update(JSON.stringify(result.rows)).digest("hex")]));
}

export async function reviewInventory(client: Client, target: Target, hasProcurement = false, hasFulfillment = false,
  hasTransfers = false, hasOutbox = false) {
  const { runtime, helper, migrator } = targets[target];
  const tables = [...Object.keys(grants), ...(target === "test" ? ["inventory_test_owners"] : [])].sort();
  const policies = await client.query(`SELECT c.relname AS name,c.relrowsecurity AND c.relforcerowsecurity AS forced,
    polname,polcmd,polpermissive,ARRAY(SELECT pg_get_userbyid(role)::text FROM unnest(polroles) role) AS roles,
    pg_get_expr(polqual,c.oid) AS predicate,pg_get_expr(polwithcheck,c.oid) AS check_expression
    FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace LEFT JOIN pg_policy p ON p.polrelid=c.oid
    WHERE n.nspname='public' AND c.relname=ANY($1::text[]) ORDER BY c.relname,polname`, [tables]);
  const predicate = "(organization_id = (NULLIF(current_setting('app.organization_id'::text, true), ''::text))::uuid)";
  assert.deepEqual(policies.rows, tables.flatMap<Record<string, unknown>>((name) => name === "inventory_test_owners" ? [
    { name, forced: true, polname: "f07_fixture_read", polcmd: "r", polpermissive: true, roles: [helper], predicate, check_expression: null },
    { name, forced: true, polname: "f07_fixture_seed", polcmd: "*", polpermissive: true, roles: [migrator], predicate, check_expression: predicate },
  ] : [{ name, forced: true, polname: "f07_tenant", polcmd: "*", polpermissive: true, roles: [helper], predicate,
    check_expression: predicate }, ...(hasOutbox && name==="outbox_events" ? [
    { name, forced: true, polname: "f12_outbox_ack", polcmd: "w", polpermissive: true, roles: [migrator], predicate:"true",check_expression:"true" },
    { name, forced: true, polname: "f12_outbox_read", polcmd: "r", polpermissive: true, roles: [migrator], predicate:"true",check_expression:null },
  ] : [])]));
  const acl = await client.query(`SELECT c.relname AS name,a.privilege_type AS privilege,a.grantee=$2::regrole AND NOT a.is_grantable AS helper
    FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace CROSS JOIN LATERAL aclexplode(c.relacl) a
    WHERE n.nspname='public' AND c.relname=ANY($1::text[]) AND a.grantee<>c.relowner ORDER BY name,privilege`,
  [[...tables,"stock_movements_sequence_seq"],helper]);
  assert.deepEqual(acl.rows, [...tables,"stock_movements_sequence_seq"].sort().flatMap((name) =>
    (name === "inventory_test_owners" ? ["SELECT"] : name === "stock_movements_sequence_seq" ? ["USAGE"] : grants[name as keyof typeof grants])
      .map((privilege) => ({ name, privilege, helper: true }))));
  const columns = await client.query(`SELECT FROM pg_attribute a JOIN pg_class c ON c.oid=a.attrelid
    JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relname=ANY($1::text[]) AND a.attacl IS NOT NULL`, [tables]);
  assert.equal(columns.rows.length, 0);
  const routines = await client.query<{ name: string; definer: boolean; owner: boolean; path: boolean; runtime: boolean; unexpected: boolean }>(`
    SELECT p.proname AS name,p.prosecdef AS definer,p.proowner=$2::regrole AS owner,
    proconfig=ARRAY['search_path=pg_catalog, pg_temp'] AS path,has_function_privilege($1,p.oid,'EXECUTE') AS runtime,
    EXISTS (SELECT FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee<>p.proowner
      AND (a.grantee<>$1::regrole OR a.is_grantable)) AS unexpected
    FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND left(p.proname,4)='f07_'`,
  [runtime,helper]);
  assert.deepEqual(routines.rows.filter((row) => row.runtime).map((row) => row.name).sort(), inventoryEntrypoints);
  for (const row of routines.rows) {
    assert.ok(row.owner && row.path && !row.unexpected && row.definer === row.runtime, "Inventory routine privilege drift");
  }
  const ownership = await client.query(`SELECT t.relname,conname,convalidated,condeferrable,
    replace(pg_get_constraintdef(c.oid),'public.','') AS definition FROM pg_constraint c
    JOIN pg_class t ON t.oid=c.conrelid JOIN pg_namespace n ON n.oid=t.relnamespace
    WHERE n.nspname='public' AND (t.relname='inventory_test_owners' AND c.contype<>'n' OR
      t.relname='stock_reservations' AND conname IN ('stock_reservations_fixture_fk','stock_reservations_inactive','stock_reservation_no_fixture'))
    ORDER BY t.relname,conname`);
  assert.deepEqual(ownership.rows, target === "test" ? [
    { relname:"inventory_test_owners", conname:"inventory_test_owner_balance_fk", convalidated:true,
      condeferrable:false, definition:"FOREIGN KEY (organization_id, warehouse_id, variant_id) REFERENCES inventory_balances(organization_id, warehouse_id, variant_id)" },
    { relname:"inventory_test_owners", conname:"inventory_test_owners_pkey", convalidated:true, condeferrable:false,
      definition:"PRIMARY KEY (organization_id, warehouse_id, variant_id, id)" },
    { relname:"stock_reservations", conname:"stock_reservations_fixture_fk", convalidated:true, condeferrable:false,
      definition:"FOREIGN KEY (organization_id, warehouse_id, variant_id, fixture_owner_id) REFERENCES inventory_test_owners(organization_id, warehouse_id, variant_id, id)" },
  ] : hasFulfillment ? [{ relname:"stock_reservations", conname:"stock_reservation_no_fixture", convalidated:true,
    condeferrable:false, definition:"CHECK ((fixture_owner_id IS NULL))" }]
    : [{ relname:"stock_reservations", conname:"stock_reservations_inactive", convalidated:true, condeferrable:false, definition:"CHECK (false)" }]);
  assert.deepEqual(await inventoryDefinitionHashes(client, hasProcurement, hasOutbox),
    hasTransfers ? transferInventoryHashes : hasFulfillment ? salesInventoryHashes : inventoryHashes, "Inventory definition drift");
}

const inventoryHashes = {
  constraints: "ca7fabbd74961cb08321c8e73ceedfdd209b66c85fffb96944e110ece0cc8f16",
  indexes: "ba23061fefa83c6547b61466274427f0f43a2aadaa1d64bef2bbba50332d79e8",
  triggers: "ac9032573d5a6f90387c5e64b659a48af15c9ae742051b57d1b0e8f58aed9267",
  routines: "661db657afc9f196cb4e8ffa7bc47267b9517f895c7913eb7180781089c16bcf",
};

const salesInventoryHashes = {
  constraints: "40c410e4edee6b2af2c98d8c7db21d98286f8bd27da1323e86cd38b372a81868",
  indexes: "7773b29d7c8cb75b491c41a31418a26f444c17ccf70273c39601bdfe53e70ad6",
  triggers: inventoryHashes.triggers,
  routines: "6fc45f6c0c446191932812f9113090bb1504a5cee307bcf27e77553677f58b72",
};

const transferInventoryHashes = {
  constraints: "8b3cd8d3cf2f64e9a928790febb5287f8f9817dafe2280359c5f78aa1e296047",
  indexes: "8f3c0841623e4348c436e30f0ddd9843471586ef9f32c99cdd16be3d934c2185",
  triggers: inventoryHashes.triggers,
  routines: "6f5ebd74192cf6482de241400aa64b70722a0956957c4edf83285762d61062b9",
};
