import { z } from "zod";
import {
  commercialCurrencySchema, commercialMoneySchema, commercialPageSchema, commercialPositiveQuantitySchema,
  commercialReferenceSchema, commercialVersionSchema,
} from "./suppliers.js";

const timestamp = z.iso.datetime({ offset: true });
const quantity = z.string().regex(/^(0|[1-9][0-9]{0,18})$/);
const rate = z.number().int().min(0).max(10_000);
const reason = z.string().trim().min(1).max(400).refine((value) => !/[\u0000-\u001f\u007f]/u.test(value));

export const salesStatusSchema = z.enum([
  "draft", "reserved", "picking", "packed", "needs_reservation", "dispatched", "delivered", "cancelled",
]);
export const salesQuerySchema = z.strictObject({
  after: z.uuid().optional(), warehouseId: z.uuid().optional(), status: salesStatusSchema.optional(),
  search: z.string().trim().max(120).optional(), from: z.iso.date().optional(), through: z.iso.date().optional(),
}).refine((query) => !query.from || !query.through || query.from <= query.through);
export const salesDraftSchema = z.strictObject({
  customerId: z.uuid(), addressId: z.uuid(), warehouseId: z.uuid(),
  notes: z.string().trim().max(400).optional(),
  lines: z.array(z.strictObject({ variantId: z.uuid(), quantity: commercialPositiveQuantitySchema,
    unitPrice: commercialMoneySchema.optional(), taxBps: rate.optional(), discountBps: rate.optional() })).min(1).max(50),
});
export const salesEditSchema = salesDraftSchema.extend({ version: commercialVersionSchema });
export const salesOrderSchema = commercialReferenceSchema.extend({
  number: z.string(), status: salesStatusSchema, version: commercialVersionSchema,
  warehouseId: z.uuid(), warehouseName: z.string(), createdAt: timestamp, updatedAt: timestamp,
  customerId: z.uuid().optional(), customerName: z.string().optional(), currency: commercialCurrencySchema.optional(),
  subtotal: commercialMoneySchema.optional(), tax: commercialMoneySchema.optional(),
  discount: commercialMoneySchema.optional(), total: commercialMoneySchema.optional(),
});
const salesLineSchema = z.strictObject({
  id: z.uuid(), variantId: z.uuid(), sku: z.string(), name: z.string(), ordered: commercialPositiveQuantitySchema,
  dispatched: quantity, returned: quantity, available: quantity.optional(), unitPrice: commercialMoneySchema.optional(),
  basePerUnit: commercialPositiveQuantitySchema.optional(), discountBps: rate.optional(), taxBps: rate.optional(),
  catalogPrice: z.boolean().optional(),
});
export const salesAllocationInputSchema = z.strictObject({
  reservationId: z.uuid(), batchId: z.uuid(), batchCode: z.string().nullable(), quantity: commercialPositiveQuantitySchema,
});
const salesAllocationSchema = salesAllocationInputSchema.extend({
  itemId: z.uuid(), expiresOn: z.iso.date().nullable(), eligible: z.boolean(),
});
export const salesDetailSchema = salesOrderSchema.extend({
  address: z.string().optional(), addressId: z.uuid().optional(), notes: z.string().nullable().optional(), lines: salesLineSchema.array(),
  allocations: salesAllocationSchema.array().optional(), reservationExpiresAt: timestamp.nullable().optional(),
  actions: z.string().array().optional(), pricingOverridden: z.boolean().optional(),
});
export const salesPageSchema = commercialPageSchema(salesOrderSchema);
export const salesTimelineSchema = z.array(z.strictObject({
  id: z.uuid(), action: z.string(), version: commercialVersionSchema, occurredAt: timestamp,
}));

const versionedCommand = z.strictObject({ version: commercialVersionSchema });
const verifyLots = versionedCommand.extend({ allocations: salesAllocationInputSchema.array().min(1).max(1000) });
const reconcile = versionedCommand.extend({ reason, allocations: salesAllocationInputSchema.array().min(1).max(1000).optional() });
export const salesCommandSchemas = {
  confirm: versionedCommand, pick: verifyLots, pack: verifyLots, dispatch: versionedCommand, deliver: versionedCommand,
  cancel: reconcile.extend({ stockout: z.boolean().optional() }), expire: reconcile, recover: reconcile,
};
export const salesCommandSchema = z.enum(Object.keys(salesCommandSchemas) as [keyof typeof salesCommandSchemas, ...(keyof typeof salesCommandSchemas)[]]);

export type SalesOrder = z.infer<typeof salesOrderSchema>;
export type SalesDetail = z.infer<typeof salesDetailSchema>;
export type SalesDraft = z.infer<typeof salesDraftSchema>;
export type SalesCommand = z.infer<typeof salesCommandSchema>;

const returnStatus = z.enum(["requested", "inspected", "approved", "executed", "rejected"]);
const returnCondition = z.enum(["sound", "damaged", "expired", "unverified"]);
const returnDisposition = z.enum(["sellable", "quarantine", "noncustody", "disposal"]);
const returnLine = z.strictObject({ reservationId: z.uuid(), batchId: z.uuid(), quantity: commercialPositiveQuantitySchema });
export const salesReturnQuerySchema = z.strictObject({ after: z.uuid().optional(), warehouseId: z.uuid().optional(), status: returnStatus.optional() });
export const salesReturnSchema = commercialReferenceSchema.extend({
  orderId: z.uuid(), orderNumber: z.string(), warehouseId: z.uuid(), number: z.string(), reference: z.string(),
  createdAt: timestamp, version: commercialVersionSchema, status: returnStatus, actions: z.string().array(),
  items: returnLine.extend({ id: z.uuid(), sku: z.string(), condition: returnCondition.nullable(),
    disposition: returnDisposition.nullable(), receiptLotId: z.uuid().nullable() }).array(),
});
export const salesReturnPageSchema = commercialPageSchema(salesReturnSchema);
export const salesReturnRequestSchema = versionedCommand.extend({
  reference: z.string().trim().toUpperCase().regex(/^[A-Z0-9][A-Z0-9._/-]{0,79}$/), reason, items: returnLine.array().min(1).max(50),
});
const returnDecision = versionedCommand.extend({ reason });
export const salesReturnCommandSchemas = {
  inspect: returnDecision.extend({ items: z.strictObject({ id: z.uuid(), condition: returnCondition,
    disposition: returnDisposition, disposedOutsideCustody: z.boolean().optional() }).array().min(1).max(50) }),
  approve: returnDecision, reject: returnDecision, execute: returnDecision.extend({ receivedIntoCustody: z.boolean() }),
};
export const salesReturnCommandSchema = z.enum(["inspect", "approve", "reject", "execute"]);
export const salesReturnGrantInputSchema = z.strictObject({ warehouseId: z.uuid(), membershipId: z.uuid(), maximum: commercialMoneySchema.nullable() });
export const salesReturnGrantPageSchema = commercialPageSchema(salesReturnGrantInputSchema.extend({
  id: z.uuid(), maximum: commercialMoneySchema, currency: commercialCurrencySchema,
}));
export type SalesReturn = z.infer<typeof salesReturnSchema>;
export type SalesReturnCommand = z.infer<typeof salesReturnCommandSchema>;
