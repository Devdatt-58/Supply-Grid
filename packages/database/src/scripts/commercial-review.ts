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
const customerTables = ["customer_addresses", "customers"];
export const customerRelations = [...customerTables, "customer_address_scope", "customer_addresses_pkey",
  "customer_directory_idx", "customer_tenant_id", "customers_pkey"];
export const customerEntrypoints = ["f10_customer_read", "f10_customer_write"];
const salesTables = ["sales_numbers", "sales_order_events", "sales_order_items", "sales_orders"];
export const salesRelations = [...salesTables, "sales_event_order_version", "sales_item_order_variant", "sales_item_reservation_scope",
  "sales_item_variant_idx", "sales_number_key", "sales_order_customer_status", "sales_order_events_pkey", "sales_order_items_pkey",
  "sales_order_tenant_id", "sales_order_tenant_number", "sales_order_warehouse_id", "sales_order_warehouse_status", "sales_orders_pkey"];
export const salesEntrypoints = ["f10_sales_read", "f10_sales_draft"];
export const fulfillmentEntrypoints = ["f10_sales_work"];
export const fulfillmentTriggerRoutines = ["f10_sales_archive_guard"];
const returnTables = ["demand_history", "sales_return_grants", "sales_return_items", "sales_returns"];
export const returnRelations = [...returnTables, "demand_history_period", "demand_history_source_key", "sales_return_grant_scope",
  "sales_return_grants_pkey", "sales_return_items_pkey", "sales_return_live_grant", "sales_return_lot_key", "sales_return_number",
  "sales_return_order_id", "sales_return_order_reference", "sales_return_origin_lot_idx", "sales_return_warehouse_status", "sales_returns_pkey"];
export const returnEntrypoints = ["f10_return_delegate", "f10_return_read", "f10_return_write"];
export const returnTriggerRoutines = ["f10_return_archive_guard"];
const transferTables = ["stock_transfer_items", "stock_transfers", "transfer_events", "transfer_grants", "transfer_losses", "transfer_lots",
  "transfer_receipt_items", "transfer_receipts"];
export const transferRelations = [...transferTables, ...transferTables.map((name) => `${name}_pkey`), "stock_transfer_destination_scope",
  "stock_transfer_destination_status", "stock_transfer_number", "stock_transfer_source_scope", "stock_transfer_source_status", "stock_transfer_tenant_id",
  "transfer_event_version", "transfer_grant_tenant_id", "transfer_item_lot_scope", "transfer_item_reservation_scope", "transfer_item_transfer_variant",
  "transfer_item_variant", "transfer_live_grant", "transfer_loss_pending", "transfer_loss_reference", "transfer_lot_original_allocation",
  "transfer_lot_tenant_transfer_id", "transfer_receipt_item_lot_key", "transfer_receipt_operation", "transfer_receipt_reference", "transfer_receipt_scope"];
export const transferEntrypoints = ["f11_create", "f11_delegate", "f11_read", "f11_work"];
export const transferTriggerRoutines = ["f11_archive_guard"];

async function reviewCommercial(client: Client, target: Target, names: string[], prefix: string,
  entrypoints: string[], triggers: string[], internals: string[], immutable: string[], deletable: string[], routinePrefix = `${prefix}_`) {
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
    FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND starts_with(p.proname,$3)
    ORDER BY p.proname COLLATE "C"`, [runtime, helper, routinePrefix]);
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

export async function reviewCustomers(client: Client, target: Target) {
  await reviewCommercial(client, target, customerTables, "f10", customerEntrypoints, [], ["f10_customer_profile"], [], [], "f10_customer_");
  assert.deepEqual(await commercialDefinitionHashes(client, "f10_customer"), {
    constraints: "2b4912165ebe377a4416629b3876c1c13feff46714a13e12a58722d903d19cba",
    indexes: "2078b1b6a2d3973ae4d971046415851cfb29641a71ccde7df307cab07b747ef0",
    triggers: "4f53cda18c2baa0c0354bb5f9a3ecbe5ed12ab4d8e11ba873c2f11161202b945",
    routines: "592b51ff4ea5a364719cbd8a039f6a6f0d2cee0c1f46a7d24b43c53516a1ef47",
  }, "Customer definition drift");
}

export async function reviewSales(client: Client, target: Target, fulfillment: boolean, returns: boolean) {
  await reviewCommercial(client, target, salesTables, "f10", [...salesEntrypoints, ...(fulfillment ? fulfillmentEntrypoints : [])],
    fulfillment ? fulfillmentTriggerRoutines : [],
    ["can_read", "draft_lines", "event", "number", "projection", ...(fulfillment ? ["actions", "allocations", "verify_allocations"] : []),
      ...(returns ? ["observe_demand"] : [])]
      .map((name) => `f10_sales_${name}`),
    ["sales_order_events"], ["sales_order_items"], "f10_sales_");
  if (fulfillment) assert.deepEqual(await commercialDefinitionHashes(client, "f10_sales"), {
    constraints: returns ? "6a3297c798f860c783f1818716e504c280360138e3cecec77ea452c59fcfdcd9"
      : "100d3465b20bd23eb40d748b192763c638a44b1ccb9fd0742307db16c830d06a",
    indexes: "358017e92839b25d851783652713e941618638644608d544e5a7a144cdab5b85",
    triggers: "70dac4e59a10af74c29cfc159fc77f8ab5b9455d3139148dfe59de4d2db8c20f",
    routines: returns ? "04a27108f0cc7eaa63fa9d53aa50c13b897958387ebc8ef7af5b05b173f3ee48"
      : "526fb072138cd2dc82918dedf94997090b4158c62b3e9420d00982fe24aea78a",
  }, "Sales fulfillment definition drift");
}

export async function reviewReturns(client: Client, target: Target) {
  await reviewCommercial(client, target, returnTables, "f10", returnEntrypoints, returnTriggerRoutines,
    ["exposure", "inspect", "live_grant", "projection", "receive", "request_items"].map((name) => `f10_return_${name}`),
    ["demand_history"], [], "f10_return_");
  assert.deepEqual(await commercialDefinitionHashes(client, "f10_return"), {
    constraints: "15f673e1f0a9da4662c87ffdfc97bec0ef3f2f66ea8a4b8c9471f1d0c2d1940f",
    indexes: "1a1037b3c1aaaf75ce593ebbb4baec104c5b6f6f828fc42038514c69a03d244a",
    triggers: "3a3dfc9c6da79d706dba09b15ea02119be85c315ca68b637c3ccc94db1e3b589",
    routines: "1453d169c53a37cf32605948a9b9d1aace63257a496c35d9b964d589aaf5da06",
  }, "Sales return definition drift");
}

export async function reviewTransfers(client: Client, target: Target) {
  await reviewCommercial(client, target, transferTables, "f11", transferEntrypoints, transferTriggerRoutines,
    ["can_read", "capacity", "emit", "live_grant", "projection", "receive", "reconcile", "reference", "settle_source", "source_allocations",
      "source_exposure", "state"].map((name) => `f11_${name}`),
    ["stock_transfer_items", "transfer_events", "transfer_receipt_items", "transfer_receipts"], []);
  assert.deepEqual(await commercialDefinitionHashes(client, "f11"), {
    constraints: "31636cac895a0b1b16b3927da04eae5f70172d995bc62e8205873a4aa1d0957b",
    indexes: "8421e99915d35947f391333731f8d854dfe6de7790b029ccefeacb5976a0b0ca",
    triggers: "2643a04f86e657dd220941251d8784d63840edbed79e3150182b161bb0bdb15f",
    routines: "8a112c4be71a23d6c009e9efcc28fc3b2bbe2e27979dca26c9498fc3199af331",
  }, "Transfer definition drift");
}

export async function commercialDefinitionHashes(client: Client, prefix: "f08" | "f09" | "f10_customer" | "f10_sales" | "f10_return" | "f11") {
  const tables = { f08: supplierTables, f09: procurementTables, f10_customer: customerTables, f10_sales: salesTables, f10_return: returnTables,
    f11: transferTables }[prefix];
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
    WHERE n.nspname='public' AND NOT t.tgisinternal AND starts_with(tgname,$1) ORDER BY tgname COLLATE "C"`, [`${prefix}_`]);
  const routines = await client.query(`SELECT pg_get_functiondef(p.oid) AS definition FROM pg_proc p
    JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND starts_with(p.proname,$1)
    ORDER BY p.proname COLLATE "C"`, [`${prefix}_`]);
  return Object.fromEntries(Object.entries({ constraints, indexes, triggers, routines }).map(([kind, result]) =>
    [kind, createHash("sha256").update(JSON.stringify(result.rows)).digest("hex")]));
}
