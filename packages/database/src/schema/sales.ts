import { sql } from "drizzle-orm";
import { bigint, boolean, check, date, foreignKey, index, integer, jsonb, numeric, pgTable, primaryKey, text, timestamp, unique, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { customerAddresses, customers } from "./customers.js";
import { inventoryCommands, reservationAllocations, stockBatches } from "./inventory.js";
import { memberships, organizations, roles } from "./organizations.js";
import { productVariants } from "./products.js";
import { warehouses } from "./warehouses.js";

const time = (name: string) => timestamp(name, { withTimezone: true }).notNull().defaultNow();

export const salesNumbers = pgTable("sales_numbers", {
  organizationId: uuid("organization_id").notNull().references(() => organizations.id),
  kind: text().notNull(),
  last: bigint({ mode: "bigint" }).notNull(),
}, (t) => [
  primaryKey({ name: "sales_number_key", columns: [t.organizationId, t.kind] }),
  check("sales_number_valid", sql`${t.kind} IN ('SO','SR') AND ${t.last} > 0`),
]);

export const salesOrders = pgTable("sales_orders", {
  id: uuid().primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull(),
  customerId: uuid("customer_id").notNull(),
  addressId: uuid("address_id").notNull(),
  warehouseId: uuid("warehouse_id").notNull(),
  creatorId: uuid("creator_id").notNull(),
  number: text().notNull(),
  customerName: text("customer_name").notNull(),
  addressSnapshot: text("address_snapshot").notNull(),
  notes: text(),
  status: text().notNull().default("draft"),
  currency: text().notNull(),
  pricingOverridden: boolean("pricing_overridden").notNull().default(false),
  subtotal: numeric().notNull().default("0"),
  discount: numeric().notNull().default("0"),
  tax: numeric().notNull().default("0"),
  total: numeric().notNull().default("0"),
  version: integer().notNull().default(1),
  createdAt: time("created_at"),
  updatedAt: time("updated_at"),
}, (t) => [
  unique("sales_order_tenant_id").on(t.organizationId, t.id),
  unique("sales_order_warehouse_id").on(t.organizationId, t.warehouseId, t.id),
  unique("sales_order_tenant_number").on(t.organizationId, t.number),
  index("sales_order_customer_status").on(t.organizationId, t.customerId, t.status),
  index("sales_order_warehouse_status").on(t.organizationId, t.warehouseId, t.status),
  foreignKey({ name: "sales_order_customer_fk", columns: [t.organizationId, t.customerId], foreignColumns: [customers.organizationId, customers.id] }),
  foreignKey({ name: "sales_order_address_fk", columns: [t.organizationId, t.customerId, t.addressId],
    foreignColumns: [customerAddresses.organizationId, customerAddresses.customerId, customerAddresses.id] }),
  foreignKey({ name: "sales_order_warehouse_fk", columns: [t.organizationId, t.warehouseId], foreignColumns: [warehouses.organizationId, warehouses.id] }),
  foreignKey({ name: "sales_order_creator_fk", columns: [t.organizationId, t.creatorId], foreignColumns: [memberships.organizationId, memberships.id] }),
  check("sales_order_fields", sql`${t.number} ~ '^SO-[0-9]{8,19}$' AND ${t.version} > 0 AND ${t.currency} ~ '^[A-Z]{3}$'
    AND ${t.status} IN ('draft','reserved','picking','packed','needs_reservation','dispatched','delivered','cancelled')
    AND (${t.notes} IS NULL OR char_length(${t.notes}) BETWEEN 1 AND 400)
    AND ${t.subtotal} >= ${t.discount} AND ${t.discount} >= 0 AND ${t.tax} >= 0
    AND ${t.subtotal} < 100000000000000
    AND ${t.total} = ${t.subtotal} - ${t.discount} + ${t.tax} AND ${t.total} < 100000000000000`),
]);

export const salesOrderItems = pgTable("sales_order_items", {
  id: uuid().primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull(),
  orderId: uuid("order_id").notNull(),
  warehouseId: uuid("warehouse_id").notNull(),
  variantId: uuid("variant_id").notNull(),
  sku: text().notNull(),
  name: text().notNull(),
  ordered: bigint({ mode: "bigint" }).notNull(),
  dispatched: bigint({ mode: "bigint" }).notNull().default(sql`0`),
  returned: bigint({ mode: "bigint" }).notNull().default(sql`0`),
  basePerUnit: bigint("base_per_unit", { mode: "bigint" }).notNull(),
  unitPrice: numeric("unit_price").notNull(),
  catalogPrice: boolean("catalog_price").notNull().default(true),
  taxBps: integer("tax_bps").notNull(),
  discountBps: integer("discount_bps").notNull(),
}, (t) => [
  index("sales_item_order_variant").on(t.organizationId, t.orderId, t.variantId),
  unique("sales_item_reservation_scope").on(t.organizationId, t.warehouseId, t.variantId, t.id),
  index("sales_item_variant_idx").on(t.organizationId, t.variantId),
  foreignKey({ name: "sales_item_order_fk", columns: [t.organizationId, t.warehouseId, t.orderId],
    foreignColumns: [salesOrders.organizationId, salesOrders.warehouseId, salesOrders.id] }),
  foreignKey({ name: "sales_item_variant_fk", columns: [t.organizationId, t.variantId], foreignColumns: [productVariants.organizationId, productVariants.id] }),
  check("sales_item_fields", sql`${t.ordered} > 0 AND ${t.dispatched} IN (0,${t.ordered})
    AND ${t.returned} BETWEEN 0 AND ${t.dispatched} AND ${t.basePerUnit} > 0
    AND ${t.unitPrice} >= 0 AND ${t.unitPrice} < 100000000000000 AND scale(${t.unitPrice}) <= 4
    AND ${t.taxBps} BETWEEN 0 AND 10000 AND ${t.discountBps} BETWEEN 0 AND 10000`),
]);

export const salesOrderEvents = pgTable("sales_order_events", {
  id: uuid().primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull(),
  orderId: uuid("order_id").notNull(),
  operationId: uuid("operation_id").notNull(),
  actorId: uuid("actor_id").notNull(),
  action: text().notNull(),
  orderVersion: integer("order_version").notNull(),
  reason: text(),
  metadata: jsonb().notNull().default({}),
  occurredAt: time("occurred_at"),
}, (t) => [
  unique("sales_event_order_version").on(t.organizationId, t.orderId, t.orderVersion),
  foreignKey({ name: "sales_event_order_fk", columns: [t.organizationId, t.orderId], foreignColumns: [salesOrders.organizationId, salesOrders.id] }),
  foreignKey({ name: "sales_event_command_fk", columns: [t.organizationId, t.operationId], foreignColumns: [inventoryCommands.organizationId, inventoryCommands.id] }),
  foreignKey({ name: "sales_event_actor_fk", columns: [t.organizationId, t.actorId], foreignColumns: [memberships.organizationId, memberships.id] }),
  check("sales_event_fields", sql`${t.orderVersion} > 0 AND jsonb_typeof(${t.metadata}) = 'object'
    AND (${t.reason} IS NULL OR char_length(${t.reason}) BETWEEN 1 AND 400 AND ${t.reason} !~ '[[:cntrl:]]')`),
]);

export const salesReturnGrants = pgTable("sales_return_grants", {
  id: uuid().primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull(),
  warehouseId: uuid("warehouse_id").notNull(),
  memberId: uuid("member_id").notNull(),
  roleId: uuid("role_id").notNull(),
  roleKey: text("role_key").notNull().default("operations_manager"),
  roleGeneration: time("role_generation"),
  delegatedBy: uuid("delegated_by").notNull(),
  delegationGeneration: time("delegation_generation"),
  currency: text().notNull(),
  maximum: numeric().notNull(),
  active: boolean().notNull().default(true),
}, (t) => [
  unique("sales_return_grant_scope").on(t.organizationId, t.warehouseId, t.memberId, t.id),
  uniqueIndex("sales_return_live_grant").on(t.organizationId, t.warehouseId, t.memberId).where(sql`${t.active}`),
  foreignKey({ name: "sales_return_grant_warehouse_fk", columns: [t.organizationId, t.warehouseId], foreignColumns: [warehouses.organizationId, warehouses.id] }),
  foreignKey({ name: "sales_return_grant_member_fk", columns: [t.organizationId, t.memberId], foreignColumns: [memberships.organizationId, memberships.id] }),
  foreignKey({ name: "sales_return_grant_role_fk", columns: [t.organizationId, t.roleId, t.roleKey], foreignColumns: [roles.organizationId, roles.id, roles.key] }),
  foreignKey({ name: "sales_return_grant_delegator_fk", columns: [t.organizationId, t.delegatedBy], foreignColumns: [memberships.organizationId, memberships.id] }),
  check("sales_return_grant_fields", sql`${t.memberId} <> ${t.delegatedBy} AND ${t.roleKey} = 'operations_manager' AND ${t.currency} ~ '^[A-Z]{3}$'
    AND ${t.maximum} >= 0 AND ${t.maximum} < 100000000000000 AND scale(${t.maximum}) <= 4`),
]);

export const salesReturns = pgTable("sales_returns", {
  id: uuid().primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull(),
  orderId: uuid("order_id").notNull(),
  warehouseId: uuid("warehouse_id").notNull(),
  requester: uuid().notNull(),
  inspector: uuid(),
  approver: uuid(),
  grantId: uuid("grant_id"),
  number: text().notNull(),
  reference: text().notNull(),
  reason: text().notNull(),
  status: text().notNull().default("requested"),
  version: integer().notNull().default(1),
  createdAt: time("created_at"),
  updatedAt: time("updated_at"),
}, (t) => [
  unique("sales_return_order_id").on(t.organizationId, t.orderId, t.id),
  unique("sales_return_number").on(t.organizationId, t.number),
  unique("sales_return_order_reference").on(t.organizationId, t.orderId, t.reference),
  index("sales_return_warehouse_status").on(t.organizationId, t.warehouseId, t.status),
  foreignKey({ name: "sales_return_order_fk", columns: [t.organizationId, t.warehouseId, t.orderId],
    foreignColumns: [salesOrders.organizationId, salesOrders.warehouseId, salesOrders.id] }),
  foreignKey({ name: "sales_return_requester_fk", columns: [t.organizationId, t.requester], foreignColumns: [memberships.organizationId, memberships.id] }),
  foreignKey({ name: "sales_return_inspector_fk", columns: [t.organizationId, t.inspector], foreignColumns: [memberships.organizationId, memberships.id] }),
  foreignKey({ name: "sales_return_approval_fk", columns: [t.organizationId, t.warehouseId, t.approver, t.grantId],
    foreignColumns: [salesReturnGrants.organizationId, salesReturnGrants.warehouseId, salesReturnGrants.memberId, salesReturnGrants.id] }),
  check("sales_return_fields", sql`${t.number} ~ '^SR-[0-9]{8,19}$' AND ${t.reference} ~ '^[A-Z0-9][A-Z0-9._/-]{0,79}$'
    AND char_length(${t.reason}) BETWEEN 1 AND 400 AND ${t.reason} !~ '[[:cntrl:]]' AND ${t.version} > 0
    AND ${t.status} IN ('requested','inspected','approved','executed','rejected')
    AND (${t.status} IN ('requested','rejected') OR ${t.inspector} IS NOT NULL)
    AND (${t.approver} IS NULL) = (${t.grantId} IS NULL)
    AND (${t.approver} IS NOT NULL) = (${t.status} IN ('approved','executed'))
    AND (${t.approver} IS NULL OR (${t.approver} <> ${t.requester} AND ${t.approver} <> ${t.inspector}))`),
]);

export const salesReturnItems = pgTable("sales_return_items", {
  id: uuid().primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull(),
  orderId: uuid("order_id").notNull(),
  returnId: uuid("return_id").notNull(),
  saleItemId: uuid("sale_item_id").notNull(),
  warehouseId: uuid("warehouse_id").notNull(),
  variantId: uuid("variant_id").notNull(),
  reservationId: uuid("reservation_id").notNull(),
  batchId: uuid("batch_id").notNull(),
  receiptLotId: uuid("receipt_lot_id"),
  quantity: bigint({ mode: "bigint" }).notNull(),
  condition: text(),
  disposition: text(),
}, (t) => [
  unique("sales_return_lot_key").on(t.organizationId, t.returnId, t.reservationId, t.batchId),
  index("sales_return_origin_lot_idx").on(t.organizationId, t.reservationId, t.batchId),
  foreignKey({ name: "sales_return_item_return_fk", columns: [t.organizationId, t.orderId, t.returnId],
    foreignColumns: [salesReturns.organizationId, salesReturns.orderId, salesReturns.id] }),
  foreignKey({ name: "sales_return_item_original_fk", columns: [t.organizationId, t.warehouseId, t.variantId, t.saleItemId],
    foreignColumns: [salesOrderItems.organizationId, salesOrderItems.warehouseId, salesOrderItems.variantId, salesOrderItems.id] }),
  foreignKey({ name: "sales_return_item_allocation_fk", columns: [t.organizationId, t.reservationId, t.batchId],
    foreignColumns: [reservationAllocations.organizationId, reservationAllocations.reservationId, reservationAllocations.batchId] }),
  foreignKey({ name: "sales_return_receipt_lot_fk", columns: [t.organizationId, t.warehouseId, t.variantId, t.receiptLotId],
    foreignColumns: [stockBatches.organizationId, stockBatches.warehouseId, stockBatches.variantId, stockBatches.id] }),
  check("sales_return_item_fields", sql`${t.quantity} > 0 AND (${t.condition} IS NULL) = (${t.disposition} IS NULL)
    AND (${t.condition} IS NULL OR ${t.condition} IN ('sound','damaged','expired','unverified'))
    AND (${t.disposition} IS NULL OR ${t.disposition} IN ('sellable','quarantine','noncustody','disposal'))
    AND (${t.disposition} IS DISTINCT FROM 'sellable' OR ${t.condition} = 'sound')
    AND (${t.receiptLotId} IS NULL OR ${t.disposition} IN ('sellable','quarantine'))`),
]);

export const demandHistory = pgTable("demand_history", {
  organizationId: uuid("organization_id").notNull(),
  warehouseId: uuid("warehouse_id").notNull(),
  variantId: uuid("variant_id").notNull(),
  saleItemId: uuid("sale_item_id").notNull(),
  operationId: uuid("operation_id").notNull(),
  businessDate: date("business_date").notNull(),
  kind: text().notNull(),
  quantity: bigint({ mode: "bigint" }).notNull(),
}, (t) => [
  primaryKey({ name: "demand_history_source_key", columns: [t.organizationId, t.operationId, t.saleItemId, t.kind] }),
  index("demand_history_period").on(t.organizationId, t.warehouseId, t.variantId, t.businessDate),
  foreignKey({ name: "demand_history_sale_item_fk", columns: [t.organizationId, t.warehouseId, t.variantId, t.saleItemId],
    foreignColumns: [salesOrderItems.organizationId, salesOrderItems.warehouseId, salesOrderItems.variantId, salesOrderItems.id] }),
  foreignKey({ name: "demand_history_command_fk", columns: [t.organizationId, t.operationId],
    foreignColumns: [inventoryCommands.organizationId, inventoryCommands.id] }),
  check("demand_history_fields", sql`${t.quantity} > 0 AND ${t.kind} IN ('ordered','fulfilled','known_unmet','returned')`),
]);
