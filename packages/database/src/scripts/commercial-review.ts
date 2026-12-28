import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import type { Client } from "pg";
import { targets, type Target } from "./target-guard.js";

const supplierTables = ["supplier_price_history", "supplier_products", "suppliers"];
export const supplierRelations = [...supplierTables, ...supplierTables.map((name) => name + "_pkey"),
  "supplier_directory_idx", "supplier_price_version_key", "supplier_product_sku_key", "supplier_product_tenant_id",
  "supplier_product_variant_idx", "supplier_product_variant_key", "supplier_tenant_id"];
export const supplierEntrypoints = ["f08_read", "f08_write"];
export const supplierTriggerRoutines = ["f08_catalog_guard"];
const procurementTables = ["goods_receipt_items", "goods_receipts", "purchase_approval_grants", "purchase_approvals",
  "purchase_numbers", "purchase_order_items", "purchase_orders", "purchase_return_items", "purchase_returns"];
export const procurementRelations = [...procurementTables, "goods_receipt_items_pkey", "goods_receipts_pkey",
  "goods_receipt_held_lot_idx", "goods_receipt_item_tenant_order_id", "goods_receipt_number", "goods_receipt_operation",
  "goods_receipt_supplier_document", "goods_receipt_tenant_order_id", "purchase_approval_grant_key", "purchase_approvals_pkey",
  "purchase_history_order_version", "purchase_item_tenant_order_id", "purchase_item_variant_idx", "purchase_item_variant_key",
  "purchase_number_key", "purchase_order_items_pkey", "purchase_order_supplier_status", "purchase_order_tenant_id",
  "purchase_order_tenant_number", "purchase_order_warehouse_status", "purchase_orders_pkey", "purchase_return_receipt_item_idx",
  "purchase_return_tenant_number", "purchase_returns_pkey", "purchase_return_item_lineage", "purchase_return_items_pkey",
  "purchase_return_tenant_order_id", "purchase_return_warehouse_status"];
export const procurementEntrypoints = ["f09_read", "f09_write"];
export const procurementTriggerRoutines = ["f09_archive_guard", "f09_held_stock_guard"];
const procurementInternals = ["amounts", "can_read", "check_lines", "delegate", "digits", "draft_lines", "grant", "has",
  "inspect", "line_amounts", "number", "order_lifecycle", "order_projection", "receipt_projection", "receive", "return",
  "request_return_items", "return_exposure", "return_projection", "return_stock", "status"].map((name) => "f09_" + name);

async function reviewCommercial(client: Client, target: Target, names: string[], prefix: string,
  entrypoints: string[], triggers: string[], internals: string[], immutable: string[], deletable: string[]) {
  const { runtime, helper } = targets[target];
  const tables = await client.query(`SELECT c.relname AS name,
    c.relrowsecurity AND c.relforcerowsecurity AS forced, p.polname, p.polcmd, p.polpermissive,
    p.polroles=ARRAY[$2::regrole::oid] AS helper_policy,pg_get_expr(p.polqual,c.oid) AS predicate,
    pg_get_expr(p.polwithcheck,c.oid) AS write_check,
    ARRAY(SELECT privilege_type FROM aclexplode(c.relacl) a WHERE a.grantee<>c.relowner
      AND a.grantee=$2::regrole AND NOT a.is_grantable ORDER BY privilege_type) AS helper_grants,
    EXISTS (SELECT FROM aclexplode(c.relacl) a WHERE a.grantee NOT IN (c.relowner,$2::regrole) OR
      (a.grantee=$2::regrole AND a.is_grantable)) AS unexpected,
    EXISTS (SELECT FROM pg_attribute a WHERE a.attrelid=c.oid AND a.attacl IS NOT NULL) AS column_grants
    FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace LEFT JOIN pg_policy p ON p.polrelid=c.oid
    WHERE n.nspname='public' AND c.relname=ANY($1::text[]) ORDER BY c.relname`, [names, helper]);
  const predicate = "(organization_id = (NULLIF(current_setting('app.organization_id'::text, true), ''::text))::uuid)";
  assert.deepEqual(tables.rows, names.map((name) => ({ name, forced: true, polname: prefix + "_tenant", polcmd: "*",
    polpermissive: true, helper_policy: true, predicate, write_check: predicate, unexpected: false, column_grants: false,
    helper_grants: [...(deletable.includes(name) ? ["DELETE"] : []), "INSERT", "SELECT", ...(immutable.includes(name) ? [] : ["UPDATE"])],
  })));
  const routines = await client.query(`SELECT p.proname AS name,p.prosecdef AS definer,p.proowner=$2::regrole AS owner,
    proconfig=ARRAY['search_path=pg_catalog, pg_temp'] AS path,has_function_privilege($1,p.oid,'EXECUTE') AS runtime,
    EXISTS (SELECT FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee<>p.proowner
      AND (a.grantee<>$1::regrole OR a.is_grantable)) AS unexpected
    FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND left(p.proname,4)=$3
    ORDER BY p.proname COLLATE "C"`, [runtime, helper, prefix + "_"]);
  assert.deepEqual(routines.rows, [...entrypoints, ...triggers, ...internals].sort().map((name) => ({
    name, definer: !internals.includes(name), owner: true, path: true, runtime: entrypoints.includes(name), unexpected: false,
  })));
}

export async function reviewSuppliers(client: Client, target: Target) {
  await reviewCommercial(client, target, supplierTables, "f08", supplierEntrypoints, supplierTriggerRoutines, ["f08_profile"],
    ["supplier_price_history"], []);
  assert.deepEqual(await commercialDefinitionHashes(client, "f08"), {
    constraints: "b82ba7b9f056efddb3a39997e1d5435b0a14cfd32cd0d94a5a592799112e3c47",
    indexes: "321a4bca2be61e810712090bf6f1b81d7a53d9d80e9a6f9dfa9dc94fa5798914",
    triggers: "3705601fa382d0761efca0a95ea751ad1e0f82c2520097b290e8788f01f48b56",
    routines: "28e5c2703417ff45afbfc59c0800ecf1597c7a7813043625150273f798f4482e",
  }, "Supplier definition drift");
}

export async function reviewProcurement(client: Client, target: Target) {
  await reviewCommercial(client, target, procurementTables, "f09", procurementEntrypoints, procurementTriggerRoutines,
    procurementInternals, ["purchase_approvals", "goods_receipts", "purchase_return_items"], ["purchase_approval_grants", "purchase_order_items"]);
  assert.deepEqual(await commercialDefinitionHashes(client, "f09"), {
    constraints: "26532ca369e9ad05705a92201bc02f5ad43fc573ec48c3f5df96186507fa2001",
    indexes: "88ece5a2292e0d3ade0a08d27aedded0095109b693d154acc58669aea231f743",
    triggers: "1874c0fe3fb59c0eefbaf2537036ca2e237ab0ef8f00fd80532cae16a3edd91b",
    routines: "6bcbefc3e60bc621d1860c70d71cfc60f20ee612a4224261b8b5ec555033b3d2",
  }, "Procurement definition drift");
}

export async function commercialDefinitionHashes(client: Client, prefix: "f08" | "f09") {
  const tables = prefix === "f08" ? supplierTables : procurementTables;
  const constraints = await client.query(`SELECT t.relname,c.conname,c.convalidated,c.condeferrable,c.condeferred,
    replace(pg_get_constraintdef(c.oid),'public.','') AS definition FROM pg_constraint c
    JOIN pg_class t ON t.oid=c.conrelid JOIN pg_namespace n ON n.oid=t.relnamespace
    WHERE n.nspname='public' AND t.relname=ANY($1::text[]) ORDER BY t.relname COLLATE "C",c.conname COLLATE "C"`, [tables]);
  const indexes = await client.query(`SELECT i.relname,x.indisvalid,x.indisready,replace(pg_get_indexdef(i.oid),'public.','') AS definition
    FROM pg_index x JOIN pg_class t ON t.oid=x.indrelid JOIN pg_class i ON i.oid=x.indexrelid
    JOIN pg_namespace n ON n.oid=t.relnamespace WHERE n.nspname='public' AND t.relname=ANY($1::text[])
    ORDER BY i.relname COLLATE "C"`, [tables]);
  const triggers = await client.query(`SELECT c.relname,tgname,tgenabled,replace(pg_get_triggerdef(t.oid),'public.','') AS definition
    FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='public' AND NOT t.tgisinternal AND left(tgname,3)=$1 ORDER BY tgname COLLATE "C"`, [prefix]);
  const routines = await client.query(`SELECT pg_get_functiondef(p.oid) AS definition FROM pg_proc p
    JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND left(p.proname,3)=$1
    ORDER BY p.proname COLLATE "C"`, [prefix]);
  return Object.fromEntries(Object.entries({ constraints, indexes, triggers, routines }).map(([kind, result]) =>
    [kind, createHash("sha256").update(JSON.stringify(result.rows)).digest("hex")]));
}
