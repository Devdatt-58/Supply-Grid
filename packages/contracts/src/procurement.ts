import { z } from "zod";
import {
  commercialCurrencySchema, commercialMoneySchema, commercialPageSchema, commercialPositiveQuantitySchema,
  commercialVersionSchema,
} from "./suppliers.js";

export const purchaseStatuses = ["draft", "pending_approval", "rejected", "approved", "sent", "partially_received",
  "fully_received", "amendment_pending", "closed", "cancelled"] as const;
export const purchaseStatusSchema = z.enum(purchaseStatuses);
const quantity = z.union([z.literal("0"), commercialPositiveQuantitySchema]);
const timestamp = z.iso.datetime({ offset: true });
const reason = z.string().trim().min(1).max(400).refine((value) => !/[\u0000-\u001f\u007f]/u.test(value));
const basisPoints = z.number().int().min(0).max(10_000);
const orderLines = z.strictObject({ mappingId: z.uuid(), quantity: commercialPositiveQuantitySchema,
  taxBps: basisPoints, discountBps: basisPoints }).array().min(1).max(125);
export const purchaseDraftSchema = z.strictObject({ supplierId: z.uuid(), warehouseId: z.uuid(),
  expectedOn: z.iso.date().nullable(), notes: reason.nullable().optional(), lines: orderLines });
export const purchaseEditSchema = z.strictObject({ version: commercialVersionSchema, expectedOn: z.iso.date().nullable(),
  notes: reason.nullable().optional(), lines: orderLines });
const decision = z.strictObject({ version: commercialVersionSchema, reason });
const returnDecision = decision.extend({ returnId: z.uuid() });
const versioned = z.strictObject({ version: commercialVersionSchema });
const supplierReference = z.string().trim().toUpperCase().regex(/^[A-Z0-9][A-Z0-9./_-]{0,63}$/);
export const purchaseCommandSchemas = {
  submit: versioned, revise: versioned, approve: decision, reject: decision, send: versioned, cancel: decision, close: decision,
  amend: decision.extend({ quantities: z.strictObject({ itemId: z.uuid(), quantity: commercialPositiveQuantitySchema }).array().max(125),
    expectedOn: z.iso.date().nullable().optional() }).refine((value) => value.quantities.length > 0 || value.expectedOn !== undefined),
  receipts: z.strictObject({ version: commercialVersionSchema,
    supplierDocument: supplierReference,
    lines: z.strictObject({
      itemId: z.uuid(), accepted: quantity, quarantined: quantity, rejected: quantity,
      batchCode: z.string().trim().toUpperCase().regex(/^[A-Z0-9][A-Z0-9._-]{0,63}$/).nullable(),
      manufacturedOn: z.iso.date().nullable(), expiresOn: z.iso.date().nullable(),
    }).array().min(1).max(125),
  }),
  inspection: decision.extend({ receiptItemId: z.uuid(), quantity: commercialPositiveQuantitySchema, disposition: z.enum(["accepted", "rejected"]) }),
  returns: decision.extend({ supplierReference: supplierReference.nullable().optional(), lines: z.strictObject({
    receiptItemId: z.uuid(), lotId: z.uuid(), quantity: commercialPositiveQuantitySchema,
    disposition: z.enum(["accepted", "rejected"]), condition: z.enum(["available", "unusable"]),
  }).array().min(1).max(125) }),
  "return-approve": returnDecision, "return-reject": returnDecision, "return-execute": returnDecision,
} as const;
export const purchaseCommandSchema = z.enum(["submit", "revise", "approve", "reject", "send", "cancel", "close", "amend",
  "receipts", "inspection", "returns", "return-approve", "return-reject", "return-execute"]);
export const purchaseGrantInputSchema = z.strictObject({ warehouseId: z.uuid(), membershipId: z.uuid(), maximum: commercialMoneySchema.nullable() });
export const purchaseQuerySchema = z.strictObject({
  search: z.string().trim().max(120).optional(), after: z.uuid().optional(), warehouseId: z.uuid().optional(), supplierId: z.uuid().optional(),
  status: z.union([purchaseStatusSchema, z.enum(["requested", "executed"])]).optional(),
});

export const purchaseSummarySchema = z.strictObject({
  id: z.uuid(), number: z.string(), status: purchaseStatusSchema, version: commercialVersionSchema, revision: commercialVersionSchema,
  supplierId: z.uuid(), supplierName: z.string(), warehouseId: z.uuid(), warehouseName: z.string(), createdAt: timestamp,
  expectedOn: z.iso.date().nullable(), issuedAt: timestamp.nullable(), proposedExpectedOn: z.iso.date().nullable().optional(),
  notes: z.string().nullable().optional(),
  currency: commercialCurrencySchema.optional(), subtotal: commercialMoneySchema.optional(), discount: commercialMoneySchema.optional(),
  tax: commercialMoneySchema.optional(), total: commercialMoneySchema.optional(),
  approvalCurrency: commercialCurrencySchema.optional(), approvalAmount: commercialMoneySchema.optional(),
  canApprove: z.boolean().optional(), canReject: z.boolean().optional(),
});
const orderItem = z.strictObject({
  id: z.uuid(), mappingId: z.uuid(), variantId: z.uuid(), sku: z.string(), name: z.string(), supplierSku: z.string(),
  ordered: commercialPositiveQuantitySchema, accepted: quantity, pending: quantity, rejected: quantity,
  outstanding: quantity, receivable: quantity, batchTracking: z.boolean(), expiryTracking: z.boolean(),
  proposedQuantity: commercialPositiveQuantitySchema.nullable().optional(),
  unitPrice: commercialMoneySchema.optional(), basePerUnit: commercialPositiveQuantitySchema.optional(),
  taxBps: basisPoints.optional(), discountBps: basisPoints.optional(),
});
export const purchaseDetailSchema = purchaseSummarySchema.extend({ items: orderItem.array() });
export const purchasePageSchema = commercialPageSchema(purchaseSummarySchema);
export const receiptSummarySchema = z.strictObject({ id: z.uuid(), orderId: z.uuid(), orderNumber: z.string(),
  number: z.string(), supplierDocument: z.string(), receivedAt: timestamp });
export const receiptDetailSchema = receiptSummarySchema.extend({ items: z.strictObject({
  id: z.uuid(), itemId: z.uuid(), sku: z.string(), accepted: quantity, quarantined: quantity, rejected: quantity, pending: quantity,
  inspectionAccepted: quantity, inspectionRejected: quantity, acceptedLot: z.uuid().nullable(), heldLot: z.uuid().nullable(),
  batchCode: z.string().nullable(), manufacturedOn: z.iso.date().nullable(), expiresOn: z.iso.date().nullable(),
}).array() });
export const receiptPageSchema = commercialPageSchema(receiptSummarySchema);
export const purchaseReturnSchema = z.strictObject({
  id: z.uuid(), number: z.string(), orderId: z.uuid(), orderNumber: z.string(), supplierReference: z.string().nullable(),
  status: z.enum(["requested", "approved", "rejected", "executed"]),
  items: z.strictObject({
    id: z.uuid(), receiptId: z.uuid(), receiptItemId: z.uuid(), lotId: z.uuid(), sku: z.string(), quantity: commercialPositiveQuantitySchema,
    condition: z.enum(["available", "unusable"]), disposition: z.enum(["accepted", "rejected"]),
  }).array(),
  operationId: z.uuid().nullable(), createdAt: timestamp, canApprove: z.boolean().optional(), canReject: z.boolean().optional(),
  approvalAmount: commercialMoneySchema.optional(), approvalCurrency: commercialCurrencySchema.optional(),
});
export const purchaseReturnPageSchema = commercialPageSchema(purchaseReturnSchema);
export const purchaseTimelineSchema = commercialPageSchema(z.strictObject({
  id: z.uuid(), actorId: z.uuid(), action: z.string(), status: purchaseStatusSchema, version: commercialVersionSchema,
  revision: commercialVersionSchema, associatedId: z.uuid().nullable(), createdAt: timestamp, reason: z.string().nullable().optional(),
}));
export const purchaseGrantPageSchema = commercialPageSchema(z.strictObject({
  id: z.uuid(), warehouseId: z.uuid(), currency: commercialCurrencySchema, maximum: commercialMoneySchema,
}));
export type PurchaseCommand = z.infer<typeof purchaseCommandSchema>;
export type PurchaseSummary = z.infer<typeof purchaseSummarySchema>;
export type PurchaseOrder = z.infer<typeof purchaseDetailSchema>;
export type PurchaseReturn = z.infer<typeof purchaseReturnSchema>;
export type Receipt = z.infer<typeof receiptDetailSchema>;
