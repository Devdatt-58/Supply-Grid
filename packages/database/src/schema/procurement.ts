import { sql } from "drizzle-orm";
import { bigint, check, date, foreignKey, index, integer, jsonb, numeric, pgTable, primaryKey, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";
import { inventoryCommands, stockBatches } from "./inventory.js";
import { membershipRoles, memberships, organizations } from "./organizations.js";
import { productVariants } from "./products.js";
import { supplierProducts, suppliers } from "./suppliers.js";
import { warehouses } from "./warehouses.js";

const organization = () => uuid("organization_id").notNull();
const qty = (name: string) => bigint(name, { mode: "bigint" }).notNull();
const time = (name: string) => timestamp(name, { withTimezone: true }).notNull().defaultNow();
const zero = sql`0`;

export const purchaseNumbers = pgTable("purchase_numbers", {
  organizationId: organization().references(() => organizations.id), kind: text().notNull(), last: qty("last"),
}, (t) => [
  primaryKey({ name: "purchase_number_key", columns: [t.organizationId, t.kind] }),
  check("purchase_number_fields", sql`${t.kind} IN ('PO','GRN','PR') AND ${t.last}>0`),
]);

export const purchaseOrders = pgTable("purchase_orders", {
  id: uuid().primaryKey().defaultRandom(), organizationId: organization(), supplierId: uuid("supplier_id").notNull(),
  warehouseId: uuid("warehouse_id").notNull(), number: text().notNull(), status: text().notNull().default("draft"),
  creatorId: uuid("creator_id").notNull(), requesterId: uuid("requester_id"), version: integer().notNull().default(1),
  revision: integer().notNull().default(1), currency: text().notNull(), expectedOn: date("expected_on"), notes: text(),
  subtotal: numeric().notNull().default("0"), tax: numeric().notNull().default("0"),
  discount: numeric().notNull().default("0"), total: numeric().notNull().default("0"),
  amendment: jsonb(), priorStatus: text("prior_status"), issuedAt: timestamp("issued_at", { withTimezone: true }),
  createdAt: time("created_at"), updatedAt: time("updated_at"),
}, (t) => [
  unique("purchase_order_tenant_id").on(t.organizationId, t.id),
  unique("purchase_order_tenant_number").on(t.organizationId, t.number),
  foreignKey({ name: "purchase_order_supplier_fk", columns: [t.organizationId, t.supplierId], foreignColumns: [suppliers.organizationId, suppliers.id] }),
  foreignKey({ name: "purchase_order_warehouse_fk", columns: [t.organizationId, t.warehouseId], foreignColumns: [warehouses.organizationId, warehouses.id] }),
  foreignKey({ name: "purchase_order_creator_fk", columns: [t.organizationId, t.creatorId], foreignColumns: [memberships.organizationId, memberships.id] }),
  foreignKey({ name: "purchase_order_requester_fk", columns: [t.organizationId, t.requesterId], foreignColumns: [memberships.organizationId, memberships.id] }),
  index("purchase_order_warehouse_status").on(t.organizationId, t.warehouseId, t.status),
  index("purchase_order_supplier_status").on(t.organizationId, t.supplierId, t.status),
  check("purchase_order_fields", sql`${t.status} IN ('draft','pending_approval','rejected','approved','sent','partially_received','fully_received','amendment_pending','closed','cancelled')
    AND ${t.version}>0 AND ${t.revision}>0 AND ${t.currency} ~ '^[A-Z]{3}$'
    AND least(${t.subtotal},${t.tax},${t.discount},${t.total})>=0 AND ${t.discount}<=${t.subtotal}
    AND ${t.total}=${t.subtotal}-${t.discount}+${t.tax} AND greatest(${t.subtotal},${t.tax},${t.total})<100000000000000
    AND (${t.notes} IS NULL OR char_length(${t.notes}) BETWEEN 1 AND 400)
    AND ((${t.status}='amendment_pending' AND ${t.amendment} IS NOT NULL AND ${t.priorStatus} IN ('sent','partially_received','fully_received'))
      OR (${t.status}<>'amendment_pending' AND ${t.amendment} IS NULL AND ${t.priorStatus} IS NULL))`),
]);

export const purchaseOrderItems = pgTable("purchase_order_items", {
  id: uuid().primaryKey().defaultRandom(), organizationId: organization(), orderId: uuid("order_id").notNull(),
  variantId: uuid("variant_id").notNull(), mappingId: uuid("mapping_id").notNull(), mappingVersion: integer("mapping_version").notNull(),
  sku: text().notNull(), name: text().notNull(), supplierSku: text("supplier_sku").notNull(),
  ordered: qty("ordered"), accepted: qty("accepted").default(zero), pending: qty("pending").default(zero),
  rejected: qty("rejected").default(zero), basePerUnit: qty("base_per_unit"), unitPrice: numeric("unit_price").notNull(),
  taxBps: integer("tax_bps").notNull(), discountBps: integer("discount_bps").notNull(),
}, (t) => [
  unique("purchase_item_tenant_order_id").on(t.organizationId, t.orderId, t.id),
  unique("purchase_item_variant_key").on(t.organizationId, t.orderId, t.variantId),
  foreignKey({ name: "purchase_item_order_fk", columns: [t.organizationId, t.orderId], foreignColumns: [purchaseOrders.organizationId, purchaseOrders.id] }),
  foreignKey({ name: "purchase_item_variant_fk", columns: [t.organizationId, t.variantId], foreignColumns: [productVariants.organizationId, productVariants.id] }),
  foreignKey({ name: "purchase_item_mapping_fk", columns: [t.organizationId, t.mappingId], foreignColumns: [supplierProducts.organizationId, supplierProducts.id] }),
  index("purchase_item_variant_idx").on(t.organizationId, t.variantId),
  check("purchase_item_fields", sql`${t.ordered}>0 AND ${t.accepted}>=0 AND ${t.pending}>=0 AND ${t.rejected}>=0
    AND ${t.accepted}<=${t.ordered}-${t.pending} AND ${t.basePerUnit}>0 AND ${t.mappingVersion}>0
    AND ${t.unitPrice}>=0 AND ${t.unitPrice}<100000000000000 AND scale(${t.unitPrice})<=4
    AND ${t.taxBps} BETWEEN 0 AND 10000 AND ${t.discountBps} BETWEEN 0 AND 10000`),
]);

export const purchaseApprovalGrants = pgTable("purchase_approval_grants", {
  organizationId: organization(), warehouseId: uuid("warehouse_id").notNull(), memberId: uuid("member_id").notNull(),
  roleId: uuid("role_id").notNull(), roleGeneration: time("role_generation"), delegatedBy: uuid("delegated_by").notNull(),
  delegateGeneration: time("delegate_generation"), currency: text().notNull(), maximum: numeric().notNull(),
}, (t) => [
  primaryKey({ name: "purchase_approval_grant_key", columns: [t.organizationId, t.warehouseId, t.memberId] }),
  foreignKey({ name: "purchase_grant_warehouse_fk", columns: [t.organizationId, t.warehouseId], foreignColumns: [warehouses.organizationId, warehouses.id] }),
  foreignKey({ name: "purchase_grant_role_fk", columns: [t.organizationId, t.memberId, t.roleId],
    foreignColumns: [membershipRoles.organizationId, membershipRoles.membershipId, membershipRoles.roleId] }).onDelete("cascade"),
  foreignKey({ name: "purchase_grant_delegator_fk", columns: [t.organizationId, t.delegatedBy], foreignColumns: [memberships.organizationId, memberships.id] }),
  check("purchase_grant_fields", sql`${t.memberId}<>${t.delegatedBy} AND ${t.maximum}>=0 AND ${t.maximum}<100000000000000
    AND scale(${t.maximum})<=4 AND ${t.currency} ~ '^[A-Z]{3}$'`),
]);

export const goodsReceipts = pgTable("goods_receipts", {
  id: uuid().primaryKey().defaultRandom(), organizationId: organization(), orderId: uuid("order_id").notNull(),
  supplierId: uuid("supplier_id").notNull(), operationId: uuid("operation_id").notNull(), number: text().notNull(),
  supplierDocument: text("supplier_document").notNull(), receivedBy: uuid("received_by").notNull(), receivedAt: time("received_at"),
}, (t) => [
  unique("goods_receipt_tenant_order_id").on(t.organizationId, t.orderId, t.id),
  unique("goods_receipt_number").on(t.organizationId, t.number),
  unique("goods_receipt_supplier_document").on(t.organizationId, t.supplierId, t.supplierDocument),
  unique("goods_receipt_operation").on(t.organizationId, t.operationId),
  foreignKey({ name: "goods_receipt_order_fk", columns: [t.organizationId, t.orderId], foreignColumns: [purchaseOrders.organizationId, purchaseOrders.id] }),
  foreignKey({ name: "goods_receipt_supplier_fk", columns: [t.organizationId, t.supplierId], foreignColumns: [suppliers.organizationId, suppliers.id] }),
  foreignKey({ name: "goods_receipt_actor_fk", columns: [t.organizationId, t.receivedBy], foreignColumns: [memberships.organizationId, memberships.id] }),
  foreignKey({ name: "goods_receipt_operation_fk", columns: [t.organizationId, t.operationId], foreignColumns: [inventoryCommands.organizationId, inventoryCommands.id] }),
  check("goods_receipt_document_bounds", sql`${t.supplierDocument} ~ '^[A-Z0-9][A-Z0-9./_-]{0,63}$'`),
]);

export const goodsReceiptItems = pgTable("goods_receipt_items", {
  id: uuid().primaryKey().defaultRandom(), organizationId: organization(), orderId: uuid("order_id").notNull(),
  receiptId: uuid("receipt_id").notNull(), itemId: uuid("item_id").notNull(),
  warehouseId: uuid("warehouse_id").notNull(), variantId: uuid("variant_id").notNull(),
  originalAccepted: qty("original_accepted"), originalHeld: qty("original_held"), originalRejected: qty("original_rejected"),
  inspectionAccepted: qty("inspection_accepted").default(zero), inspectionRejected: qty("inspection_rejected").default(zero),
  acceptedLot: uuid("accepted_lot"), heldLot: uuid("held_lot"), batchCode: text("batch_code"),
  manufacturedOn: date("manufactured_on"), expiresOn: date("expires_on"),
}, (t) => [
  unique("goods_receipt_item_tenant_order_id").on(t.organizationId, t.orderId, t.id),
  index("goods_receipt_held_lot_idx").on(t.organizationId, t.heldLot),
  foreignKey({ name: "goods_receipt_item_receipt_fk", columns: [t.organizationId, t.orderId, t.receiptId],
    foreignColumns: [goodsReceipts.organizationId, goodsReceipts.orderId, goodsReceipts.id] }),
  foreignKey({ name: "goods_receipt_item_order_item_fk", columns: [t.organizationId, t.orderId, t.itemId],
    foreignColumns: [purchaseOrderItems.organizationId, purchaseOrderItems.orderId, purchaseOrderItems.id] }),
  foreignKey({ name: "goods_receipt_accepted_lot_fk", columns: [t.organizationId, t.warehouseId, t.variantId, t.acceptedLot],
    foreignColumns: [stockBatches.organizationId, stockBatches.warehouseId, stockBatches.variantId, stockBatches.id] }),
  foreignKey({ name: "goods_receipt_held_lot_fk", columns: [t.organizationId, t.warehouseId, t.variantId, t.heldLot],
    foreignColumns: [stockBatches.organizationId, stockBatches.warehouseId, stockBatches.variantId, stockBatches.id] }),
  check("goods_receipt_item_fields", sql`least(${t.originalAccepted},${t.originalHeld},${t.originalRejected},
    ${t.inspectionAccepted},${t.inspectionRejected})>=0 AND greatest(${t.originalAccepted},${t.originalHeld},${t.originalRejected})>0
    AND ${t.inspectionAccepted}<=${t.originalHeld}-${t.inspectionRejected}
    AND (${t.originalAccepted}>0)=(${t.acceptedLot} IS NOT NULL) AND (${t.originalHeld}>0)=(${t.heldLot} IS NOT NULL)`),
]);

export const purchaseReturns = pgTable("purchase_returns", {
  id: uuid().primaryKey().defaultRandom(), organizationId: organization(), orderId: uuid("order_id").notNull(),
  number: text().notNull(), warehouseId: uuid("warehouse_id").notNull(), supplierReference: text("supplier_reference"),
  requester: uuid().notNull(), approver: uuid(), status: text().notNull().default("requested"), operationId: uuid("operation_id"),
  createdAt: time("created_at"), updatedAt: time("updated_at"),
}, (t) => [
  unique("purchase_return_tenant_number").on(t.organizationId, t.number),
  unique("purchase_return_tenant_order_id").on(t.organizationId, t.orderId, t.id),
  index("purchase_return_warehouse_status").on(t.organizationId, t.warehouseId, t.status),
  foreignKey({ name: "purchase_return_order_fk", columns: [t.organizationId, t.orderId], foreignColumns: [purchaseOrders.organizationId, purchaseOrders.id] }),
  foreignKey({ name: "purchase_return_warehouse_fk", columns: [t.organizationId, t.warehouseId], foreignColumns: [warehouses.organizationId, warehouses.id] }),
  foreignKey({ name: "purchase_return_operation_fk", columns: [t.organizationId, t.operationId],
    foreignColumns: [inventoryCommands.organizationId, inventoryCommands.id] }),
  foreignKey({ name: "purchase_return_requester_fk", columns: [t.organizationId, t.requester], foreignColumns: [memberships.organizationId, memberships.id] }),
  foreignKey({ name: "purchase_return_approver_fk", columns: [t.organizationId, t.approver], foreignColumns: [memberships.organizationId, memberships.id] }),
  check("purchase_return_fields", sql`${t.status} IN ('requested','approved','rejected','executed')
    AND (${t.supplierReference} IS NULL OR ${t.supplierReference} ~ '^[A-Z0-9][A-Z0-9./_-]{0,63}$')
    AND ((${t.status}='requested')=(${t.approver} IS NULL)) AND ((${t.status}='executed')=(${t.operationId} IS NOT NULL))
    AND (${t.approver} IS NULL OR ${t.approver}<>${t.requester})`),
]);

export const purchaseReturnItems = pgTable("purchase_return_items", {
  id: uuid().primaryKey().defaultRandom(), organizationId: organization(), orderId: uuid("order_id").notNull(),
  returnId: uuid("return_id").notNull(), receiptItemId: uuid("receipt_item_id").notNull(), lotId: uuid("lot_id").notNull(),
  warehouseId: uuid("warehouse_id").notNull(), variantId: uuid("variant_id").notNull(), quantity: qty("quantity"),
  disposition: text().notNull(), condition: text().notNull(),
}, (t) => [
  unique("purchase_return_item_lineage").on(t.organizationId, t.orderId, t.returnId, t.receiptItemId, t.lotId, t.disposition),
  index("purchase_return_receipt_item_idx").on(t.organizationId, t.orderId, t.receiptItemId),
  foreignKey({ name: "purchase_return_item_return_fk", columns: [t.organizationId, t.orderId, t.returnId],
    foreignColumns: [purchaseReturns.organizationId, purchaseReturns.orderId, purchaseReturns.id] }),
  foreignKey({ name: "purchase_return_receipt_fk", columns: [t.organizationId, t.orderId, t.receiptItemId],
    foreignColumns: [goodsReceiptItems.organizationId, goodsReceiptItems.orderId, goodsReceiptItems.id] }),
  foreignKey({ name: "purchase_return_lot_fk", columns: [t.organizationId, t.warehouseId, t.variantId, t.lotId],
    foreignColumns: [stockBatches.organizationId, stockBatches.warehouseId, stockBatches.variantId, stockBatches.id] }),
  check("purchase_return_item_fields", sql`${t.quantity}>0 AND ${t.disposition} IN ('accepted','rejected')
    AND ${t.condition} IN ('available','unusable') AND (${t.disposition}<>'rejected' OR ${t.condition}='unusable')`),
]);

export const purchaseApprovals = pgTable("purchase_approvals", {
  id: uuid().primaryKey().defaultRandom(), organizationId: organization(), orderId: uuid("order_id").notNull(),
  actorId: uuid("actor_id").notNull(), operationId: uuid("operation_id").notNull(), revision: integer().notNull(),
  version: integer().notNull(), action: text().notNull(), status: text().notNull(), associatedId: uuid("associated_id"),
  reason: text(), decisionSnapshot: jsonb("decision_snapshot"), createdAt: time("created_at"),
}, (t) => [
  unique("purchase_history_order_version").on(t.organizationId, t.orderId, t.version),
  foreignKey({ name: "purchase_history_order_fk", columns: [t.organizationId, t.orderId], foreignColumns: [purchaseOrders.organizationId, purchaseOrders.id] }),
  foreignKey({ name: "purchase_history_actor_fk", columns: [t.organizationId, t.actorId], foreignColumns: [memberships.organizationId, memberships.id] }),
  foreignKey({ name: "purchase_history_operation_fk", columns: [t.organizationId, t.operationId],
    foreignColumns: [inventoryCommands.organizationId, inventoryCommands.id] }),
  check("purchase_history_fields", sql`${t.revision}>0 AND ${t.version}>0 AND
    (${t.reason} IS NULL OR char_length(${t.reason}) BETWEEN 1 AND 400)`),
]);
