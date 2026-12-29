import { sql, type SQLWrapper } from "drizzle-orm";
import {
  bigint, bigserial, boolean, check, date, foreignKey, index, integer, jsonb, numeric, pgTable,
  primaryKey, text, timestamp, unique, uniqueIndex, uuid,
} from "drizzle-orm/pg-core";
import { memberships, organizations } from "./organizations.js";
import { productVariants } from "./products.js";
import { salesOrderItems } from "./sales.js";
import { stockTransferItems } from "./transfers.js";
import { warehouses } from "./warehouses.js";

const at = (name: string) => timestamp(name, { withTimezone: true });
const quantity = (name: string) => bigint(name, { mode: "bigint" }).notNull();
const version = () => integer().notNull().default(1);
const zero = sql`0`;
const scope = () => ({
  organizationId: uuid("organization_id").notNull(),
  warehouseId: uuid("warehouse_id").notNull(),
  variantId: uuid("variant_id").notNull(),
});
const stock = () => ({
  physical: quantity("physical").default(zero),
  reserved: quantity("reserved").default(zero),
  unusable: quantity("unusable").default(zero),
});
const validStock = (physical: SQLWrapper, reserved: SQLWrapper, unusable: SQLWrapper) =>
  sql`${physical} >= 0 AND ${reserved} >= 0 AND ${unusable} >= 0 AND ${reserved} <= ${physical} - ${unusable}`;

export const inventoryBalances = pgTable("inventory_balances", {
  ...scope(), ...stock(), id: uuid().primaryKey().defaultRandom(), version: version(),
}, (t) => [
  unique("inventory_balance_key").on(t.organizationId, t.warehouseId, t.variantId),
  index("inventory_variant_locations").on(t.organizationId, t.variantId, t.warehouseId),
  foreignKey({ name: "inventory_balance_warehouse_fk", columns: [t.organizationId, t.warehouseId],
    foreignColumns: [warehouses.organizationId, warehouses.id] }),
  foreignKey({ name: "inventory_balance_variant_fk", columns: [t.organizationId, t.variantId],
    foreignColumns: [productVariants.organizationId, productVariants.id] }),
  check("inventory_balance_stock", validStock(t.physical, t.reserved, t.unusable)),
  check("inventory_balance_version", sql`${t.version} > 0`),
]);

export const inventoryPolicies = pgTable("inventory_policies", {
  ...scope(), reorderPoint: bigint("reorder_point", { mode: "bigint" }),
  minShelfLife: integer("min_shelf_life").notNull().default(0),
}, (t) => [
  primaryKey({ name: "inventory_policy_key", columns: [t.organizationId, t.warehouseId, t.variantId] }),
  foreignKey({ name: "inventory_policy_warehouse_fk", columns: [t.organizationId, t.warehouseId],
    foreignColumns: [warehouses.organizationId, warehouses.id] }),
  foreignKey({ name: "inventory_policy_variant_fk", columns: [t.organizationId, t.variantId],
    foreignColumns: [productVariants.organizationId, productVariants.id] }),
  check("inventory_policy_bounds", sql`(${t.reorderPoint} IS NULL OR ${t.reorderPoint} >= 0) AND ${t.minShelfLife} BETWEEN 0 AND 3650`),
]);

export const inventoryCommands = pgTable("inventory_commands", {
  id: uuid().primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull(),
  actorId: uuid("actor_id").notNull(),
  kind: text().notNull(), key: text().notNull(), fingerprint: text().notNull(),
  warehouseIds: uuid("warehouse_ids").array().notNull(),
  result: jsonb().notNull(), createdAt: at("created_at").notNull().defaultNow(),
}, (t) => [
  unique("inventory_command_tenant_id").on(t.organizationId, t.id),
  unique("inventory_command_actor_key").on(t.organizationId, t.actorId, t.kind, t.key),
  foreignKey({ name: "inventory_command_actor_fk", columns: [t.organizationId, t.actorId],
    foreignColumns: [memberships.organizationId, memberships.id] }),
  check("inventory_command_fields", sql`${t.key} ~ '^[A-Za-z0-9][A-Za-z0-9_-]{15,127}$'
    AND ${t.fingerprint} ~ '^[a-f0-9]{64}$' AND cardinality(${t.warehouseIds}) BETWEEN 1 AND 50
    AND array_position(${t.warehouseIds}, NULL::uuid) IS NULL AND jsonb_typeof(${t.result}) = 'object'`),
]);

export const stockBatchCodes = pgTable("stock_batch_codes", {
  ...scope(), code: text().notNull(),
  manufacturedOn: date("manufactured_on"), expiresOn: date("expires_on"), expiryTimezone: text("expiry_timezone"),
}, (t) => [
  primaryKey({ name: "stock_batch_code_key", columns: [t.organizationId, t.warehouseId, t.variantId, t.code] }),
  foreignKey({ name: "stock_batch_code_balance_fk", columns: [t.organizationId, t.warehouseId, t.variantId],
    foreignColumns: [inventoryBalances.organizationId, inventoryBalances.warehouseId, inventoryBalances.variantId] }),
  check("stock_batch_code_metadata", sql`${t.code} ~ '^[A-Z0-9][A-Z0-9._-]{0,63}$'
    AND (${t.manufacturedOn} IS NULL OR ${t.expiresOn} IS NULL OR ${t.manufacturedOn} < ${t.expiresOn})
    AND (${t.expiresOn} IS NULL) = (${t.expiryTimezone} IS NULL)`),
]);

export const stockBatches = pgTable("stock_batches", {
  ...scope(), ...stock(), id: uuid().primaryKey().defaultRandom(),
  batchCode: text("batch_code"), receivedAt: at("received_at").notNull(),
  receiptId: uuid("receipt_id").notNull(), receiptLine: integer("receipt_line").notNull(),
  unitCost: numeric("unit_cost"), currency: text(), version: version(),
  onHold: boolean("on_hold").notNull().default(false), inspected: quantity("inspected").default(zero),
}, (t) => [
  unique("stock_batch_identity").on(t.organizationId, t.warehouseId, t.variantId, t.id),
  unique("stock_batch_receipt_line").on(t.organizationId, t.receiptId, t.receiptLine),
  index("stock_batch_allocation").on(t.organizationId, t.warehouseId, t.variantId, t.receivedAt, t.id),
  foreignKey({ name: "stock_batch_balance_fk", columns: [t.organizationId, t.warehouseId, t.variantId],
    foreignColumns: [inventoryBalances.organizationId, inventoryBalances.warehouseId, inventoryBalances.variantId] }),
  foreignKey({ name: "stock_batch_code_fk", columns: [t.organizationId, t.warehouseId, t.variantId, t.batchCode],
    foreignColumns: [stockBatchCodes.organizationId, stockBatchCodes.warehouseId, stockBatchCodes.variantId, stockBatchCodes.code] }),
  foreignKey({ name: "stock_batch_receipt_fk", columns: [t.organizationId, t.receiptId],
    foreignColumns: [inventoryCommands.organizationId, inventoryCommands.id] }),
  check("stock_batch_stock", validStock(t.physical, t.reserved, t.unusable)),
  check("stock_batch_state", sql`${t.version} > 0 AND ${t.receiptLine} BETWEEN 1 AND 250 AND ${t.inspected} BETWEEN 0 AND ${t.unusable}
    AND ((${t.unitCost} IS NULL AND ${t.currency} IS NULL) OR
      (${t.unitCost} IS NOT NULL AND ${t.unitCost} >= 0 AND ${t.unitCost} < 100000000000000 AND scale(${t.unitCost}) <= 4
        AND ${t.currency} IS NOT NULL AND ${t.currency} ~ '^[A-Z]{3}$'))`),
]);

export const stockMovements = pgTable("stock_movements", {
  ...scope(), id: uuid().primaryKey().defaultRandom(),
  sequence: bigserial({ mode: "bigint" }).notNull(),
  batchId: uuid("batch_id").notNull(), operationId: uuid("operation_id").notNull(), actorId: uuid("actor_id").notNull(),
  kind: text().notNull(), referenceType: text("reference_type").notNull(), referenceId: uuid("reference_id").notNull(),
  physicalDelta: quantity("physical_delta"), reservedDelta: quantity("reserved_delta"), unusableDelta: quantity("unusable_delta"),
  reason: text().notNull(), occurredAt: at("occurred_at").notNull(),
}, (t) => [
  unique("stock_movement_sequence").on(t.sequence),
  index("stock_movement_history").on(t.organizationId, t.warehouseId, t.variantId, t.sequence),
  foreignKey({ name: "stock_movement_batch_fk", columns: [t.organizationId, t.warehouseId, t.variantId, t.batchId],
    foreignColumns: [stockBatches.organizationId, stockBatches.warehouseId, stockBatches.variantId, stockBatches.id] }),
  foreignKey({ name: "stock_movement_operation_fk", columns: [t.organizationId, t.operationId],
    foreignColumns: [inventoryCommands.organizationId, inventoryCommands.id] }),
  foreignKey({ name: "stock_movement_actor_fk", columns: [t.organizationId, t.actorId],
    foreignColumns: [memberships.organizationId, memberships.id] }),
  check("stock_movement_fields", sql`${t.kind} IN ('OPENING_STOCK','PURCHASE_RECEIPT','SALES_RESERVATION','RESERVATION_RELEASE',
    'SALES_DISPATCH','CUSTOMER_RETURN','PURCHASE_RETURN','TRANSFER_RESERVATION','TRANSFER_OUT','TRANSFER_IN','QUARANTINE',
    'RESTORE','EXPIRY','WRITE_OFF','ADJUSTMENT') AND (${t.physicalDelta},${t.reservedDelta},${t.unusableDelta}) <> (0,0,0)
    AND char_length(${t.reason}) BETWEEN 1 AND 400`),
]);

export const inventoryOpeningPreviews = pgTable("inventory_opening_previews", {
  id: uuid().primaryKey().defaultRandom(), organizationId: uuid("organization_id").notNull(),
  actorId: uuid("actor_id").notNull(), payload: jsonb(), warehouseIds: uuid("warehouse_ids").array().notNull(),
  expiresAt: at("expires_at").notNull(), confirmedAt: at("confirmed_at"),
}, (t) => [
  foreignKey({ name: "inventory_preview_actor_fk", columns: [t.organizationId, t.actorId],
    foreignColumns: [memberships.organizationId, memberships.id] }),
  index("inventory_preview_expiry").on(t.organizationId, t.expiresAt),
  check("inventory_preview_bounds", sql`cardinality(${t.warehouseIds}) BETWEEN 1 AND 50 AND
    ((${t.payload} IS NULL AND ${t.confirmedAt} IS NOT NULL) OR
      (${t.payload} IS NOT NULL AND ${t.confirmedAt} IS NULL AND jsonb_typeof(${t.payload}) = 'array'
        AND jsonb_array_length(${t.payload}) BETWEEN 1 AND 250 AND octet_length(${t.payload}::text) <= 262144))`),
]);

export const inventoryApprovalGrants = pgTable("inventory_approval_grants", {
  organizationId: uuid("organization_id").notNull(), warehouseId: uuid("warehouse_id").notNull(),
  membershipId: uuid("membership_id").notNull(), roleId: uuid("role_id").notNull(),
  roleGeneration: at("role_generation").notNull(), warehouseAssignmentId: uuid("warehouse_assignment_id"),
  delegatedBy: uuid("delegated_by").notNull(), delegationGeneration: at("delegation_generation").notNull(),
  currency: text().notNull(), maximum: numeric().notNull(),
}, (t) => [
  primaryKey({ name: "inventory_approval_grant_key", columns: [t.organizationId, t.warehouseId, t.membershipId, t.roleId] }),
  foreignKey({ name: "inventory_grant_warehouse_fk", columns: [t.organizationId, t.warehouseId],
    foreignColumns: [warehouses.organizationId, warehouses.id] }),
  foreignKey({ name: "inventory_grant_delegate_fk", columns: [t.organizationId, t.delegatedBy],
    foreignColumns: [memberships.organizationId, memberships.id] }),
  foreignKey({ name: "inventory_grant_target_fk", columns: [t.organizationId, t.membershipId],
    foreignColumns: [memberships.organizationId, memberships.id] }),
  check("inventory_approval_grant_fields", sql`${t.membershipId} <> ${t.delegatedBy} AND ${t.currency} ~ '^[A-Z]{3}$'
    AND ${t.maximum} >= 0 AND ${t.maximum} < 100000000000000 AND scale(${t.maximum}) <= 4`),
]);

export const stockAdjustments = pgTable("stock_adjustments", {
  ...scope(), id: uuid().primaryKey().defaultRandom(), batchId: uuid("batch_id").notNull(),
  batchVersion: integer("batch_version").notNull(), version: version(),
  kind: text().notNull(), status: text().notNull().default("requested"),
  quantity: quantity("quantity"), expected: quantity("expected"),
  reason: text().notNull(), evidence: text().notNull(), requestedBy: uuid("requested_by").notNull(),
  decidedBy: uuid("decided_by"), decisionReason: text("decision_reason"),
  decidedAt: at("decided_at"), createdAt: at("created_at").notNull().defaultNow(),
}, (t) => [
  index("inventory_adjustment_stock").on(t.organizationId, t.warehouseId, t.variantId, t.id),
  foreignKey({ name: "inventory_adjustment_batch_fk", columns: [t.organizationId, t.warehouseId, t.variantId, t.batchId],
    foreignColumns: [stockBatches.organizationId, stockBatches.warehouseId, stockBatches.variantId, stockBatches.id] }),
  foreignKey({ name: "inventory_adjustment_requester_fk", columns: [t.organizationId, t.requestedBy],
    foreignColumns: [memberships.organizationId, memberships.id] }),
  foreignKey({ name: "inventory_adjustment_approver_fk", columns: [t.organizationId, t.decidedBy],
    foreignColumns: [memberships.organizationId, memberships.id] }),
  check("inventory_adjustment_fields", sql`${t.kind} IN ('count','damage','quarantine','inspect','restore','write-off')
    AND ${t.quantity} >= 0 AND (${t.kind} = 'count' OR ${t.quantity} > 0) AND ${t.expected} >= 0 AND ${t.batchVersion} > 0
    AND char_length(${t.reason}) BETWEEN 1 AND 400 AND char_length(${t.evidence}) BETWEEN 1 AND 500`),
  check("inventory_adjustment_lifecycle", sql`(${t.status} = 'requested' AND ${t.version} = 1 AND ${t.decidedBy} IS NULL
      AND ${t.decisionReason} IS NULL AND ${t.decidedAt} IS NULL)
    OR (${t.status} IN ('applied','rejected') AND ${t.version} = 2 AND ${t.decidedBy} IS NOT NULL
      AND ${t.decidedBy} <> ${t.requestedBy} AND ${t.decidedAt} IS NOT NULL
      AND ${t.decisionReason} IS NOT NULL AND char_length(${t.decisionReason}) BETWEEN 1 AND 400)`),
]);

export const stockReservations = pgTable("stock_reservations", {
  ...scope(), id: uuid().primaryKey().defaultRandom(), version: version(),
  fixtureOwnerId: uuid("fixture_owner_id"), salesItemId: uuid("sales_item_id"), transferItemId: uuid("transfer_item_id"), original: quantity("original"),
  released: quantity("released").default(zero), consumed: quantity("consumed").default(zero),
  minShelfLife: integer("min_shelf_life").notNull().default(0),
  status: text().notNull().default("active"), expiresAt: at("expires_at"),
  createdAt: at("created_at").notNull().defaultNow(), updatedAt: at("updated_at").notNull().defaultNow(),
}, (t) => [
  unique("stock_reservation_scope").on(t.organizationId, t.warehouseId, t.variantId, t.id),
  index("stock_reservation_owner").on(t.organizationId, t.fixtureOwnerId),
  index("stock_reservation_expiry").on(t.organizationId, t.status, t.expiresAt, t.id),
  uniqueIndex("stock_reservation_active_sales_item").on(t.organizationId, t.salesItemId).where(sql`${t.status} = 'active'`),
  uniqueIndex("stock_reservation_active_transfer_item").on(t.organizationId, t.transferItemId).where(sql`${t.status} = 'active'`),
  foreignKey({ name: "stock_reservation_sales_item_fk", columns: [t.organizationId, t.warehouseId, t.variantId, t.salesItemId],
    foreignColumns: [salesOrderItems.organizationId, salesOrderItems.warehouseId, salesOrderItems.variantId, salesOrderItems.id] }),
  foreignKey({ name: "stock_reservation_transfer_item_fk", columns: [t.organizationId, t.warehouseId, t.variantId, t.transferItemId],
    foreignColumns: [stockTransferItems.organizationId, stockTransferItems.sourceWarehouseId, stockTransferItems.variantId, stockTransferItems.id] }),
  foreignKey({ name: "stock_reservation_balance_fk", columns: [t.organizationId, t.warehouseId, t.variantId],
    foreignColumns: [inventoryBalances.organizationId, inventoryBalances.warehouseId, inventoryBalances.variantId] }),
  check("stock_reservation_quantities", sql`${t.original} > 0 AND ${t.released} >= 0 AND ${t.consumed} >= 0
    AND ${t.released} <= ${t.original} - ${t.consumed} AND ${t.version} > 0`),
  check("stock_reservation_lifecycle", sql`(${t.expiresAt} IS NULL OR ${t.expiresAt} > ${t.createdAt})
    AND ((${t.status} = 'active' AND ${t.released} < ${t.original} - ${t.consumed}) OR
      (${t.status} IN ('closed','expired') AND ${t.released} = ${t.original} - ${t.consumed}))`),
  check("stock_reservation_shelf_life", sql`${t.minShelfLife} BETWEEN 0 AND 3650`),
  check("stock_reservation_exactly_one_owner", sql`num_nonnulls(${t.fixtureOwnerId},${t.salesItemId},${t.transferItemId}) = 1`),
]);

export const reservationAllocations = pgTable("reservation_allocations", {
  ...scope(), reservationId: uuid("reservation_id").notNull(), batchId: uuid("batch_id").notNull(),
  sequence: integer().notNull(), original: quantity("original"),
  released: quantity("released").default(zero), consumed: quantity("consumed").default(zero),
}, (t) => [
  primaryKey({ name: "reservation_allocation_key", columns: [t.organizationId, t.reservationId, t.batchId] }),
  unique("reservation_allocation_order").on(t.organizationId, t.reservationId, t.sequence),
  index("reservation_allocation_batch").on(t.organizationId, t.batchId, t.reservationId),
  foreignKey({ name: "reservation_allocation_header_fk", columns: [t.organizationId, t.warehouseId, t.variantId, t.reservationId],
    foreignColumns: [stockReservations.organizationId, stockReservations.warehouseId, stockReservations.variantId, stockReservations.id] }),
  foreignKey({ name: "reservation_allocation_batch_fk", columns: [t.organizationId, t.warehouseId, t.variantId, t.batchId],
    foreignColumns: [stockBatches.organizationId, stockBatches.warehouseId, stockBatches.variantId, stockBatches.id] }),
  check("reservation_allocation_quantities", sql`${t.original} > 0 AND ${t.released} >= 0 AND ${t.consumed} >= 0
    AND ${t.released} <= ${t.original} - ${t.consumed} AND ${t.sequence} > 0`),
]);

export const outboxEvents = pgTable("outbox_events", {
  eventId: uuid("event_id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id),
  operationId: uuid("operation_id").notNull(),
  aggregateType: text("aggregate_type").notNull(), aggregateId: uuid("aggregate_id").notNull(),
  aggregateVersion: integer("aggregate_version").notNull(),
  eventType: text("event_type").notNull(), schemaVersion: integer("schema_version").notNull().default(1),
  payload: jsonb().notNull(), occurredAt: at("occurred_at").notNull(), publishedAt: at("published_at"),
}, (t) => [
  index("outbox_pending").on(t.occurredAt, t.eventId).where(sql`${t.publishedAt} IS NULL`),
  unique("outbox_event_tenant_id").on(t.organizationId, t.eventId),
  foreignKey({ name: "outbox_inventory_operation_fk", columns: [t.organizationId, t.operationId],
    foreignColumns: [inventoryCommands.organizationId, inventoryCommands.id] }),
  check("inventory_outbox_fields", sql`${t.eventType} ~ '^[a-z][a-z.]+[.]v[1-9][0-9]*$' AND ${t.schemaVersion} > 0
    AND ${t.aggregateVersion} > 0 AND jsonb_typeof(${t.payload}) = 'object' AND octet_length(${t.payload}::text) <= 4096`),
]);
