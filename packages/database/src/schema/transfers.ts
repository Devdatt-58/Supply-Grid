import { sql } from "drizzle-orm";
import { bigint, boolean, check, date, foreignKey, index, integer, numeric, pgTable, text, timestamp, unique, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { inventoryCommands, reservationAllocations, stockBatches } from "./inventory.js";
import { memberships, roles } from "./organizations.js";
import { productVariants } from "./products.js";
import { warehouses } from "./warehouses.js";

const at = (name: string) => timestamp(name, { withTimezone: true });
const quantity = (name: string) => bigint(name, { mode: "bigint" }).notNull();
const zero = sql`0`;

export const transferGrants = pgTable("transfer_grants", {
  id: uuid().primaryKey().defaultRandom(), organizationId: uuid("organization_id").notNull(),
  sourceWarehouseId: uuid("source_warehouse_id").notNull(), destinationWarehouseId: uuid("destination_warehouse_id").notNull(),
  memberId: uuid("member_id").notNull(), roleId: uuid("role_id").notNull(), roleKey: text("role_key").notNull().default("operations_manager"),
  roleGeneration: at("role_generation").notNull(), delegatedBy: uuid("delegated_by").notNull(), delegationGeneration: at("delegation_generation").notNull(),
  action: text().notNull(), currency: text().notNull(), maximum: numeric().notNull(), active: boolean().notNull().default(true),
}, (t) => [
  unique("transfer_grant_tenant_id").on(t.organizationId, t.id),
  uniqueIndex("transfer_live_grant").on(t.organizationId, t.sourceWarehouseId, t.destinationWarehouseId, t.memberId, t.action).where(sql`${t.active}`),
  foreignKey({ name: "transfer_grant_source_fk", columns: [t.organizationId, t.sourceWarehouseId], foreignColumns: [warehouses.organizationId, warehouses.id] }),
  foreignKey({ name: "transfer_grant_destination_fk", columns: [t.organizationId, t.destinationWarehouseId], foreignColumns: [warehouses.organizationId, warehouses.id] }),
  foreignKey({ name: "transfer_grant_member_fk", columns: [t.organizationId, t.memberId], foreignColumns: [memberships.organizationId, memberships.id] }),
  foreignKey({ name: "transfer_grant_delegator_fk", columns: [t.organizationId, t.delegatedBy], foreignColumns: [memberships.organizationId, memberships.id] }),
  foreignKey({ name: "transfer_grant_role_fk", columns: [t.organizationId, t.roleId, t.roleKey], foreignColumns: [roles.organizationId, roles.id, roles.key] }),
  check("transfer_grant_fields", sql`${t.sourceWarehouseId} <> ${t.destinationWarehouseId} AND ${t.memberId} <> ${t.delegatedBy}
    AND ${t.roleKey} = 'operations_manager' AND ${t.action} IN ('approve','loss') AND ${t.currency} ~ '^[A-Z]{3}$'
    AND ${t.maximum} >= 0 AND ${t.maximum} < 100000000000000 AND scale(${t.maximum}) <= 4`),
]);

export const stockTransfers = pgTable("stock_transfers", {
  id: uuid().primaryKey().defaultRandom(), organizationId: uuid("organization_id").notNull(), number: quantity("number"),
  sourceWarehouseId: uuid("source_warehouse_id").notNull(), destinationWarehouseId: uuid("destination_warehouse_id").notNull(),
  requester: uuid().notNull(), approver: uuid(), grantId: uuid("grant_id"),
  reason: text().notNull(), status: text().notNull().default("requested"), version: integer().notNull().default(1),
  dispatchReference: text("dispatch_reference"), dispatchedAt: at("dispatched_at"), dueAt: at("due_at"), closedAt: at("closed_at"),
  createdAt: at("created_at").notNull().defaultNow(), updatedAt: at("updated_at").notNull().defaultNow(),
}, (t) => [
  unique("stock_transfer_tenant_id").on(t.organizationId, t.id),
  unique("stock_transfer_number").on(t.organizationId, t.number),
  unique("stock_transfer_source_scope").on(t.organizationId, t.sourceWarehouseId, t.id),
  unique("stock_transfer_destination_scope").on(t.organizationId, t.destinationWarehouseId, t.id),
  index("stock_transfer_source_status").on(t.organizationId, t.sourceWarehouseId, t.status),
  index("stock_transfer_destination_status").on(t.organizationId, t.destinationWarehouseId, t.status),
  foreignKey({ name: "stock_transfer_source_fk", columns: [t.organizationId, t.sourceWarehouseId], foreignColumns: [warehouses.organizationId, warehouses.id] }),
  foreignKey({ name: "stock_transfer_destination_fk", columns: [t.organizationId, t.destinationWarehouseId], foreignColumns: [warehouses.organizationId, warehouses.id] }),
  foreignKey({ name: "stock_transfer_requester_fk", columns: [t.organizationId, t.requester], foreignColumns: [memberships.organizationId, memberships.id] }),
  foreignKey({ name: "stock_transfer_approver_fk", columns: [t.organizationId, t.approver], foreignColumns: [memberships.organizationId, memberships.id] }),
  foreignKey({ name: "stock_transfer_approval_fk", columns: [t.organizationId, t.grantId], foreignColumns: [transferGrants.organizationId, transferGrants.id] }),
  check("stock_transfer_fields", sql`${t.sourceWarehouseId} <> ${t.destinationWarehouseId} AND ${t.number} > 0 AND ${t.version} > 0
    AND char_length(${t.reason}) BETWEEN 1 AND 400 AND ${t.reason} !~ '[[:cntrl:]]'
    AND ${t.status} IN ('requested','rejected','reserved','cancelled','in_transit','partially_received','received','reconciled','closed')
    AND (${t.approver} IS NULL) = (${t.grantId} IS NULL) AND (${t.approver} IS NULL OR ${t.approver} <> ${t.requester})
    AND (${t.status} NOT IN ('reserved','in_transit','partially_received','received','reconciled','closed') OR ${t.approver} IS NOT NULL)
    AND (${t.dispatchReference} IS NOT NULL) = (${t.status} IN ('in_transit','partially_received','received','reconciled','closed'))
    AND (${t.dispatchedAt} IS NULL) = (${t.dispatchReference} IS NULL) AND (${t.dueAt} IS NULL) = (${t.dispatchedAt} IS NULL)
    AND (${t.dueAt} IS NULL OR ${t.dueAt} > ${t.dispatchedAt}) AND (${t.closedAt} IS NOT NULL) = (${t.status} = 'closed')`),
]);

export const stockTransferItems = pgTable("stock_transfer_items", {
  id: uuid().primaryKey().defaultRandom(), organizationId: uuid("organization_id").notNull(), transferId: uuid("transfer_id").notNull(),
  sourceWarehouseId: uuid("source_warehouse_id").notNull(), variantId: uuid("variant_id").notNull(), requested: quantity("requested"),
  sku: text().notNull(), name: text().notNull(),
}, (t) => [
  unique("transfer_item_reservation_scope").on(t.organizationId, t.sourceWarehouseId, t.variantId, t.id),
  unique("transfer_item_lot_scope").on(t.organizationId, t.transferId, t.sourceWarehouseId, t.variantId, t.id),
  index("transfer_item_transfer_variant").on(t.organizationId, t.transferId, t.variantId),
  index("transfer_item_variant").on(t.organizationId, t.variantId),
  foreignKey({ name: "transfer_item_transfer_fk", columns: [t.organizationId, t.sourceWarehouseId, t.transferId],
    foreignColumns: [stockTransfers.organizationId, stockTransfers.sourceWarehouseId, stockTransfers.id] }),
  foreignKey({ name: "transfer_item_variant_fk", columns: [t.organizationId, t.variantId], foreignColumns: [productVariants.organizationId, productVariants.id] }),
  check("transfer_item_quantity", sql`${t.requested} > 0`),
]);

export const transferLots = pgTable("transfer_lots", {
  id: uuid().primaryKey().defaultRandom(), organizationId: uuid("organization_id").notNull(), transferId: uuid("transfer_id").notNull(),
  itemId: uuid("item_id").notNull(), sourceWarehouseId: uuid("source_warehouse_id").notNull(), variantId: uuid("variant_id").notNull(),
  reservationId: uuid("reservation_id").notNull(), sourceBatchId: uuid("source_batch_id").notNull(), batchCode: text("batch_code"),
  manufacturedOn: date("manufactured_on"), expiresOn: date("expires_on"), expiryTimezone: text("expiry_timezone"),
  unitCost: numeric("unit_cost"), currency: text(), basePerUnit: quantity("base_per_unit"),
  quantity: quantity("quantity"), accepted: quantity("accepted").default(zero), quarantined: quantity("quarantined").default(zero), lost: quantity("lost").default(zero),
}, (t) => [
  unique("transfer_lot_tenant_transfer_id").on(t.organizationId, t.transferId, t.id),
  unique("transfer_lot_original_allocation").on(t.organizationId, t.reservationId, t.sourceBatchId),
  foreignKey({ name: "transfer_lot_item_fk", columns: [t.organizationId, t.transferId, t.sourceWarehouseId, t.variantId, t.itemId],
    foreignColumns: [stockTransferItems.organizationId, stockTransferItems.transferId, stockTransferItems.sourceWarehouseId, stockTransferItems.variantId, stockTransferItems.id] }),
  foreignKey({ name: "transfer_lot_allocation_fk", columns: [t.organizationId, t.reservationId, t.sourceBatchId],
    foreignColumns: [reservationAllocations.organizationId, reservationAllocations.reservationId, reservationAllocations.batchId] }),
  foreignKey({ name: "transfer_lot_source_fk", columns: [t.organizationId, t.sourceWarehouseId, t.variantId, t.sourceBatchId],
    foreignColumns: [stockBatches.organizationId, stockBatches.warehouseId, stockBatches.variantId, stockBatches.id] }),
  check("transfer_lot_fields", sql`${t.quantity} > 0 AND ${t.basePerUnit} > 0 AND ${t.accepted} >= 0 AND ${t.quarantined} >= 0 AND ${t.lost} >= 0
    AND ${t.accepted} <= ${t.quantity} - ${t.quarantined} - ${t.lost} AND (${t.unitCost} IS NULL) = (${t.currency} IS NULL)
    AND (${t.expiresOn} IS NULL) = (${t.expiryTimezone} IS NULL)`),
]);

export const transferReceipts = pgTable("transfer_receipts", {
  id: uuid().primaryKey().defaultRandom(), organizationId: uuid("organization_id").notNull(), transferId: uuid("transfer_id").notNull(),
  destinationWarehouseId: uuid("destination_warehouse_id").notNull(), operationId: uuid("operation_id").notNull(), receiver: uuid().notNull(),
  reference: text().notNull(), reason: text().notNull(), receivedAt: at("received_at").notNull(),
}, (t) => [
  unique("transfer_receipt_scope").on(t.organizationId, t.transferId, t.id),
  unique("transfer_receipt_reference").on(t.organizationId, t.transferId, t.reference),
  unique("transfer_receipt_operation").on(t.organizationId, t.operationId),
  foreignKey({ name: "transfer_receipt_transfer_fk", columns: [t.organizationId, t.destinationWarehouseId, t.transferId],
    foreignColumns: [stockTransfers.organizationId, stockTransfers.destinationWarehouseId, stockTransfers.id] }),
  foreignKey({ name: "transfer_receipt_command_fk", columns: [t.organizationId, t.operationId], foreignColumns: [inventoryCommands.organizationId, inventoryCommands.id] }),
  foreignKey({ name: "transfer_receipt_receiver_fk", columns: [t.organizationId, t.receiver], foreignColumns: [memberships.organizationId, memberships.id] }),
  check("transfer_receipt_fields", sql`${t.reference} ~ '^[A-Z0-9][A-Z0-9._/-]{0,79}$'
    AND char_length(${t.reason}) BETWEEN 1 AND 400 AND ${t.reason} !~ '[[:cntrl:]]'`),
]);

export const transferReceiptItems = pgTable("transfer_receipt_items", {
  id: uuid().primaryKey().defaultRandom(), organizationId: uuid("organization_id").notNull(), transferId: uuid("transfer_id").notNull(),
  receiptId: uuid("receipt_id").notNull(), lotId: uuid("lot_id").notNull(), destinationWarehouseId: uuid("destination_warehouse_id").notNull(),
  variantId: uuid("variant_id").notNull(), acceptedLotId: uuid("accepted_lot_id"), heldLotId: uuid("held_lot_id"),
  accepted: quantity("accepted"), quarantined: quantity("quarantined"),
}, (t) => [
  unique("transfer_receipt_item_lot_key").on(t.organizationId, t.receiptId, t.lotId),
  foreignKey({ name: "transfer_receipt_item_parent_fk", columns: [t.organizationId, t.transferId, t.receiptId],
    foreignColumns: [transferReceipts.organizationId, transferReceipts.transferId, transferReceipts.id] }),
  foreignKey({ name: "transfer_receipt_item_lot_fk", columns: [t.organizationId, t.transferId, t.lotId],
    foreignColumns: [transferLots.organizationId, transferLots.transferId, transferLots.id] }),
  foreignKey({ name: "transfer_receipt_item_accepted_fk", columns: [t.organizationId, t.destinationWarehouseId, t.variantId, t.acceptedLotId],
    foreignColumns: [stockBatches.organizationId, stockBatches.warehouseId, stockBatches.variantId, stockBatches.id] }),
  foreignKey({ name: "transfer_receipt_item_held_fk", columns: [t.organizationId, t.destinationWarehouseId, t.variantId, t.heldLotId],
    foreignColumns: [stockBatches.organizationId, stockBatches.warehouseId, stockBatches.variantId, stockBatches.id] }),
  check("transfer_receipt_item_quantities", sql`${t.accepted} >= 0 AND ${t.quarantined} >= 0 AND (${t.accepted} > 0 OR ${t.quarantined} > 0)
    AND (${t.acceptedLotId} IS NOT NULL) = (${t.accepted} > 0) AND (${t.heldLotId} IS NOT NULL) = (${t.quarantined} > 0)`),
]);

export const transferLosses = pgTable("transfer_losses", {
  id: uuid().primaryKey().defaultRandom(), organizationId: uuid("organization_id").notNull(), transferId: uuid("transfer_id").notNull(),
  lotId: uuid("lot_id").notNull(), quantity: quantity("quantity"), reference: text().notNull(), reason: text().notNull(), evidence: text().notNull(),
  requestedBy: uuid("requested_by").notNull(), decidedBy: uuid("decided_by"), grantId: uuid("grant_id"),
  status: text().notNull().default("requested"), createdAt: at("created_at").notNull(), decidedAt: at("decided_at"),
}, (t) => [
  unique("transfer_loss_reference").on(t.organizationId, t.transferId, t.reference),
  index("transfer_loss_pending").on(t.organizationId, t.transferId, t.status),
  foreignKey({ name: "transfer_loss_lot_fk", columns: [t.organizationId, t.transferId, t.lotId],
    foreignColumns: [transferLots.organizationId, transferLots.transferId, transferLots.id] }),
  foreignKey({ name: "transfer_loss_requester_fk", columns: [t.organizationId, t.requestedBy], foreignColumns: [memberships.organizationId, memberships.id] }),
  foreignKey({ name: "transfer_loss_approver_fk", columns: [t.organizationId, t.decidedBy], foreignColumns: [memberships.organizationId, memberships.id] }),
  foreignKey({ name: "transfer_loss_grant_fk", columns: [t.organizationId, t.grantId], foreignColumns: [transferGrants.organizationId, transferGrants.id] }),
  check("transfer_loss_fields", sql`${t.quantity} > 0 AND ${t.reference} ~ '^[A-Z0-9][A-Z0-9._/-]{0,79}$'
    AND char_length(${t.reason}) BETWEEN 1 AND 400 AND ${t.reason} !~ '[[:cntrl:]]'
    AND char_length(${t.evidence}) BETWEEN 1 AND 500 AND ${t.evidence} !~ '[[:cntrl:]]' AND ${t.status} IN ('requested','confirmed','rejected')
    AND (${t.decidedBy} IS NOT NULL) = (${t.status} <> 'requested') AND (${t.decidedAt} IS NULL) = (${t.decidedBy} IS NULL)
    AND (${t.grantId} IS NULL) = (${t.decidedBy} IS NULL) AND (${t.decidedBy} IS NULL OR ${t.decidedBy} <> ${t.requestedBy})`),
]);

export const transferEvents = pgTable("transfer_events", {
  id: uuid().primaryKey().defaultRandom(), organizationId: uuid("organization_id").notNull(), transferId: uuid("transfer_id").notNull(),
  operationId: uuid("operation_id").notNull(), actorId: uuid("actor_id").notNull(), version: integer().notNull(), action: text().notNull(),
  reason: text().notNull(), occurredAt: at("occurred_at").notNull(),
}, (t) => [
  unique("transfer_event_version").on(t.organizationId, t.transferId, t.version),
  foreignKey({ name: "transfer_event_transfer_fk", columns: [t.organizationId, t.transferId], foreignColumns: [stockTransfers.organizationId, stockTransfers.id] }),
  foreignKey({ name: "transfer_event_operation_fk", columns: [t.organizationId, t.operationId], foreignColumns: [inventoryCommands.organizationId, inventoryCommands.id] }),
  foreignKey({ name: "transfer_event_actor_fk", columns: [t.organizationId, t.actorId], foreignColumns: [memberships.organizationId, memberships.id] }),
  check("transfer_event_fields", sql`${t.version} > 0 AND char_length(${t.reason}) BETWEEN 1 AND 400 AND ${t.reason} !~ '[[:cntrl:]]'`),
]);
