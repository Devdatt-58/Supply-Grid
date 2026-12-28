import { z } from "zod";
import { commercialCurrencySchema, commercialMoneySchema, commercialPageSchema, commercialPositiveQuantitySchema,
  commercialReferenceSchema, commercialVersionSchema } from "./suppliers.js";

const timestamp = z.iso.datetime({ offset: true });
const quantity = z.string().regex(/^(0|[1-9][0-9]{0,18})$/);
const reason = z.string().trim().min(1).max(400).refine((value) => !/[\u0000-\u001f\u007f]/u.test(value));
const evidence = z.string().trim().min(1).max(500).refine((value) => !/[\u0000-\u001f\u007f]/u.test(value));
const reference = z.string().trim().toUpperCase().regex(/^[A-Z0-9][A-Z0-9._/-]{0,79}$/);
const endpoints = { sourceWarehouseId: z.uuid(), destinationWarehouseId: z.uuid() };
const grantAction = z.enum(["approve", "loss"]);

export const transferStatusSchema = z.enum([
  "requested", "reserved", "rejected", "cancelled", "in_transit", "partially_received", "received", "reconciled", "closed",
]);
export const transferQuerySchema = z.strictObject({
  after: z.uuid().optional(), sourceWarehouseId: z.uuid().optional(), destinationWarehouseId: z.uuid().optional(),
  status: transferStatusSchema.optional(), from: z.iso.date().optional(), through: z.iso.date().optional(),
}).refine((query) => !query.from || !query.through || query.from <= query.through);
export const transferRequestSchema = z.strictObject({
  ...endpoints, reason, lines: z.strictObject({ variantId: z.uuid(), quantity: commercialPositiveQuantitySchema }).array().min(1).max(50),
}).refine((input) => input.sourceWarehouseId !== input.destinationWarehouseId);
export const transferSummarySchema = commercialReferenceSchema.extend({
  ...endpoints, number: z.string(), sourceWarehouseName: z.string(), destinationWarehouseName: z.string(), status: transferStatusSchema,
  version: commercialVersionSchema, requested: z.string().regex(/^[1-9][0-9]{0,20}$/), createdAt: timestamp, updatedAt: timestamp,
  dispatchedAt: timestamp.nullable(), dueAt: timestamp.nullable(), overdue: z.boolean(),
});
const transferItem = z.strictObject({
  id: z.uuid(), variantId: z.uuid(), sku: z.string(), name: z.string(), requested: commercialPositiveQuantitySchema,
  dispatched: quantity, received: quantity, quarantined: quantity, lost: quantity, outstanding: quantity,
});
const transferLot = z.strictObject({
  id: z.uuid(), itemId: z.uuid(), sourceBatchId: z.uuid(), batchCode: z.string().nullable(), expiresOn: z.iso.date().nullable(),
  quantity: commercialPositiveQuantitySchema, accepted: quantity, quarantined: quantity, lost: quantity, outstanding: quantity,
  unitCost: commercialMoneySchema.nullable().optional(), currency: commercialCurrencySchema.nullable().optional(), expiryTimezone: z.string().nullable().optional(),
});
const transferAllocation = z.strictObject({
  itemId: z.uuid(), reservationId: z.uuid(), batchId: z.uuid(), batchCode: z.string().nullable(), quantity: commercialPositiveQuantitySchema,
  expiresOn: z.iso.date().nullable(), reservationExpiresAt: timestamp, eligible: z.boolean(),
});
const transferLoss = z.strictObject({
  id: z.uuid(), lotId: z.uuid(), reference, quantity: commercialPositiveQuantitySchema,
  status: z.enum(["requested", "confirmed", "rejected"]), canDecide: z.boolean(), reason: z.string().optional(), evidence: z.string().optional(),
});
export const transferDetailSchema = transferSummarySchema.extend({
  reason: z.string(), dispatchReference: reference.nullable(), closedAt: timestamp.nullable(), actions: z.string().array(),
  items: transferItem.array(), lots: transferLot.array(), allocations: transferAllocation.array(), losses: transferLoss.array(),
});
export const transferPageSchema = commercialPageSchema(transferSummarySchema);
export const transferTimelineSchema = z.strictObject({ id: z.uuid(), action: z.string(), version: commercialVersionSchema, occurredAt: timestamp }).array();
export const transferReceiptPageSchema = commercialPageSchema(z.strictObject({ id: z.uuid(), reference, receivedAt: timestamp,
  items: z.strictObject({ id: z.uuid(), lotId: z.uuid(), accepted: quantity, quarantined: quantity,
    acceptedLotId: z.uuid().nullable(), heldLotId: z.uuid().nullable() }).array(),
}));

const commandInput = z.strictObject({ version: commercialVersionSchema, reason });
const lossDecision = z.enum(["confirm-loss", "reject-loss"]);
export const transferReceiptInputSchema = commandInput.extend({ reference,
  items: z.strictObject({ lotId: z.uuid(), accepted: quantity, quarantined: quantity }).array().min(1).max(50),
});
const transferReconcileSchema = z.union([
  commandInput.extend({ decision: z.literal("request-loss"), lotId: z.uuid(), reference, quantity: commercialPositiveQuantitySchema, evidence }),
  commandInput.extend({ decision: lossDecision, lossId: z.uuid() }),
]);
export const transferCommandSchemas = {
  approve: commandInput, reject: commandInput, cancel: commandInput, recover: commandInput, close: commandInput,
  dispatch: commandInput.extend({ reference }), reconcile: transferReconcileSchema,
};
export const transferCommandSchema = z.enum(["approve", "reject", "cancel", "recover", "close", "dispatch", "reconcile"]);
const grantFields = { ...endpoints, membershipId: z.uuid(), action: grantAction };
export const transferGrantInputSchema = z.strictObject({ ...grantFields, maximum: commercialMoneySchema.nullable() })
  .refine((grant) => grant.sourceWarehouseId !== grant.destinationWarehouseId);
export const transferGrantPageSchema = commercialPageSchema(z.strictObject({ ...grantFields, id: z.uuid(), maximum: commercialMoneySchema,
  currency: commercialCurrencySchema,
}));

export type TransferDetail = z.infer<typeof transferDetailSchema>;
export type TransferCommand = z.infer<typeof transferCommandSchema>;
