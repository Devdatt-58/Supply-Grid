import { z } from "zod";
import { catalogDimensionSchema, catalogQuantitySchema, maxBaseQuantity } from "./catalog.js";

const uuid = z.uuid();
const unsigned = z.string().regex(/^(0|[1-9][0-9]{0,18})$/)
  .refine((value) => /^(0|[1-9][0-9]{0,18})$/.test(value) && BigInt(value) <= maxBaseQuantity);
export const stockQuantitySchema = unsigned;
export const positiveStockQuantitySchema = unsigned.refine((value) => value !== "0");
export const signedStockDeltaSchema = z.string().regex(/^(0|-?[1-9][0-9]{0,18})$/)
  .refine((value) => unsigned.safeParse(value.replace(/^-/, "")).success);
export const inventoryMoneySchema = z.string().regex(/^(0|[1-9][0-9]{0,13})(\.[0-9]{1,4})?$/);
const currency = z.string().regex(/^[A-Z]{3}$/);
const date = z.iso.date();
const instant = z.iso.datetime({ offset: true });
const version = z.number().int().min(1).max(2147483647);
const cleanText = (limit: number) => z.string().trim().min(1).max(limit).refine((value) => !/[\u0000-\u001f\u007f]/u.test(value));
const reason = cleanText(400);
const batch = z.string().trim().regex(/^[a-z0-9][a-z0-9._-]{0,63}$/i).transform((value) => value.toUpperCase());
const basis = z.enum(["base", "unit", "pack"]);

export const inventoryPermissions = [
  "inventory:read", "inventory:availability:read", "inventory:adjust", "inventory:adjust:request",
  "inventory:adjust:approve", "inventory:count",
] as const;
export const stockMovementTypeSchema = z.enum([
  "OPENING_STOCK", "PURCHASE_RECEIPT", "SALES_RESERVATION", "RESERVATION_RELEASE", "SALES_DISPATCH", "CUSTOMER_RETURN",
  "PURCHASE_RETURN", "TRANSFER_RESERVATION", "TRANSFER_OUT", "TRANSFER_IN", "QUARANTINE", "RESTORE", "EXPIRY",
  "WRITE_OFF", "ADJUSTMENT",
]);
export const openingStockLineSchema = z.strictObject({
  warehouseId: uuid, variantId: uuid, basis,
  accepted: catalogQuantitySchema, quarantined: catalogQuantitySchema,
  batchCode: batch.optional(), manufacturedOn: date.optional(), expiresOn: date.optional(),
  unitCost: inventoryMoneySchema.optional(), currency: currency.optional(),
});
export const openingStockSchema = z.strictObject({
  line: openingStockLineSchema, confirmed: z.literal(true), source: cleanText(120), reason,
});
export const openingStockConfirmSchema = z.strictObject({ confirmed: z.literal(true) });
export const openingStockCsvFields = ["sku", "basis", "accepted", "quarantined", "batchCode",
  "manufacturedOn", "expiresOn", "unitCost"] as const;
export const openingStockCsvLimits = { bytes: 262144, records: 250, columns: 16, fieldBytes: 512 } as const;
export const openingStockCsvMappingSchema = z.partialRecord(z.enum(openingStockCsvFields), z.number().int().min(0).max(15));
export const openingStockCsvSourceSchema = z.strictObject({ warehouseId: uuid, source: cleanText(120), reason, currency });
export const openingStockCsvLineSchema = openingStockLineSchema.omit({ variantId: true }).extend({
  sku: z.string().trim().regex(/^[a-z0-9][a-z0-9._-]{0,63}$/i).transform((value) => value.toUpperCase()),
});
export const inventoryQuerySchema = z.strictObject({
  warehouseId: uuid.optional(), variantId: uuid.optional(), batchId: uuid.optional(), after: uuid.optional(),
  search: z.string().trim().max(100).refine((value) => !value.includes("\0")).optional(),
  limit: z.string().regex(/^(?:[1-9]|[1-4][0-9]|50)$/).transform(Number).optional(),
});
export const inventoryStockSchema = z.strictObject({
  id: uuid, warehouseId: uuid, warehouseName: z.string(), variantId: uuid, sku: z.string(), productName: z.string(),
  dimension: catalogDimensionSchema, available: stockQuantitySchema, eligible: stockQuantitySchema,
  physical: stockQuantitySchema.optional(), reserved: stockQuantitySchema.optional(), unusable: stockQuantitySchema.optional(),
  version: version.optional(), reorderPoint: stockQuantitySchema.nullable(), minShelfLife: z.number().int().nonnegative(),
});
export const inventoryBatchSchema = z.strictObject({
  id: uuid, warehouseId: uuid, variantId: uuid, sku: z.string(), batchCode: batch.nullable(),
  manufacturedOn: date.nullable(), expiresOn: date.nullable(), expiryTimezone: z.string().nullable(),
  available: stockQuantitySchema, physical: stockQuantitySchema, reserved: stockQuantitySchema, unusable: stockQuantitySchema,
  eligible: stockQuantitySchema, receivedAt: instant, version, onHold: z.boolean(),
  unitCost: inventoryMoneySchema.nullable().optional(), currency: currency.nullable().optional(),
});
export const inventoryMovementSchema = z.strictObject({
  id: uuid, warehouseId: uuid, variantId: uuid, batchId: uuid, kind: stockMovementTypeSchema,
  physicalDelta: signedStockDeltaSchema, reservedDelta: signedStockDeltaSchema, unusableDelta: signedStockDeltaSchema,
  referenceId: uuid, referenceType: z.string(), actorId: uuid, reason: z.string(), occurredAt: instant,
});
const adjustmentKind = z.enum(["count", "damage", "quarantine", "inspect", "restore", "write-off"]);
export const inventoryAdjustmentRequestSchema = z.strictObject({
  batchId: uuid, version, kind: adjustmentKind, quantity: stockQuantitySchema, reason, evidence: cleanText(500),
}).refine((input) => input.kind === "count" || input.quantity !== "0", { path: ["quantity"], message: "Enter a positive quantity." });
export const inventoryDecisionSchema = z.strictObject({ version, reason });
export const inventoryAdjustmentSchema = z.strictObject({
  id: uuid, warehouseId: uuid, variantId: uuid, batchId: uuid, version, kind: adjustmentKind,
  status: z.enum(["requested", "applied", "rejected"]), quantity: stockQuantitySchema,
  expected: stockQuantitySchema, requestedBy: uuid, reason: z.string(), evidence: z.string(),
  decidedBy: uuid.nullable(), decisionReason: z.string().nullable(), createdAt: instant,
  canApprove: z.boolean(), canReject: z.boolean(),
});
export const inventoryPolicySchema = z.strictObject({
  warehouseId: uuid, variantId: uuid, reorderPoint: stockQuantitySchema.nullable(), minShelfLife: z.number().int().min(0).max(3650),
});
export const inventoryApprovalGrantSchema = z.strictObject({
  warehouseId: uuid, membershipId: uuid, role: z.enum(["operations_manager", "warehouse_manager"]),
  maximum: inventoryMoneySchema.nullable(), currency,
});
export const inventoryReconciliationSchema = z.strictObject({
  id: uuid, warehouseId: uuid, variantId: uuid, sku: z.string(), lotsMatch: z.boolean(),
  ledgerMatches: z.boolean(), reservationsMatch: z.boolean(),
});
export const inventoryOperationSchema = z.strictObject({ id: uuid, count: z.number().int().min(0).max(250) });
export const openingStockPreviewSchema = z.strictObject({
  id: uuid, count: z.number().int().positive().max(250), expiresAt: instant,
  items: z.array(z.strictObject({ sku: z.string(), accepted: stockQuantitySchema, quarantined: stockQuantitySchema, batchCode: batch.nullable() })),
});
export const inventoryReservationSchema = z.strictObject({
  id: uuid, warehouseId: uuid, variantId: uuid, original: positiveStockQuantitySchema, released: stockQuantitySchema,
  consumed: stockQuantitySchema, remaining: stockQuantitySchema,
  status: z.enum(["active", "closed", "expired"]), expiresAt: instant.nullable(), version,
});
export const inventoryPageSchema = <T extends z.ZodType>(item: T) => z.strictObject({
  items: item.array(), nextCursor: uuid.nullable(),
});

export type OpeningStockLine = z.infer<typeof openingStockLineSchema>;
export type OpeningStock = z.infer<typeof openingStockSchema>;
export type InventoryQuery = z.infer<typeof inventoryQuerySchema>;
export type InventoryStock = z.infer<typeof inventoryStockSchema>;
export type InventoryBatch = z.infer<typeof inventoryBatchSchema>;
export type InventoryMovement = z.infer<typeof inventoryMovementSchema>;
export type InventoryAdjustmentRequest = z.infer<typeof inventoryAdjustmentRequestSchema>;
export type InventoryAdjustment = z.infer<typeof inventoryAdjustmentSchema>;
export type InventoryDecision = z.infer<typeof inventoryDecisionSchema>;
export type InventoryPolicy = z.infer<typeof inventoryPolicySchema>;
export type InventoryApprovalGrant = z.infer<typeof inventoryApprovalGrantSchema>;
export type InventoryReconciliation = z.infer<typeof inventoryReconciliationSchema>;
export type OpeningStockPreview = z.infer<typeof openingStockPreviewSchema>;
