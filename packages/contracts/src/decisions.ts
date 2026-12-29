
import { z } from 'zod';
import { intelligenceScopeSchema } from './intelligence.js';

const quantity = z.string().regex(/^\d{1,30}$/);
const monetary = z.string().regex(/^\d{1,14}(\.\d{1,4})?$/);
const version = z.number().int().positive();
const days = z.number().int().min(0).max(3650);
const id = z.uuid();

const decisionThresholds = z.strictObject({
  nearExpiryDays: z.number().int().min(1).max(90),
  overstockCoverageDays: z.number().int().min(1).max(365),
  slowMovingAgeDays: z.number().int().min(1).max(365),
  deadStockDays: z.number().int().min(1).max(365),
});

export const decisionPolicySchema = intelligenceScopeSchema.extend({
  safetyStock: quantity,
  reviewDays: z.number().int().min(1).max(30),
  budget: monetary.nullable(),
  thresholds: decisionThresholds.optional(),
  supplierShelfLife: z.array(z.strictObject({ mappingId: id, days })).max(50),
  transferTerms: z.array(z.strictObject({ sourceWarehouseId: id, days: days.min(1).max(30), cost: monetary })).max(24),
});

const predicted = z.strictObject({ date: z.iso.date(), expected: quantity });
const inbound = z.strictObject({
  id, kind: z.enum(['purchase', 'transfer']), date: z.iso.date().nullable(), quantity,
  state: z.enum(['confirmed', 'overdue', 'unconfirmed', 'unknown-shelf-life']),
  usableThrough: z.number().int().nullable(), version,
});
const lot = z.strictObject({
  id, available: quantity, physical: quantity, unusable: quantity, reserved: quantity,
  receivedOn: z.iso.date(), expiresOn: z.iso.date().nullable(), usableDays: z.number().int().nullable(),
  expired: z.boolean(), version,
});
const supplier = z.strictObject({
  id, mappingId: id, name: z.string(), active: z.boolean(), cost: monetary, currency: z.string().length(3),
  minimum: quantity, multiple: quantity, leadDays: days, version, shelfLife: days.nullable(),
  lastPrice: monetary.nullable(), samples: z.number().int().nonnegative(), promised: z.number().int().nonnegative(),
  onTime: z.number().int().nonnegative(), leadSum: z.number().int().nonnegative(),
  inspected: quantity, rejected: quantity, qualityReceipts: z.number().int().nonnegative(),
});
export const decisionSiteSchema = z.strictObject({
  id, today: z.iso.date(), version, minShelfLife: days,
  lots: lot.array().max(501), inbound: inbound.array().max(501),
  observedToday: quantity, backlog: quantity,
  observedDays: z.number().int().min(0).max(365), recordedDemand: quantity,
  thresholds: decisionThresholds,
  capacity: quantity.nullable(), budgetCommitted: z.string().regex(/^\d+(\.\d{1,4})?$/),
  forecast: z.strictObject({ id, points: predicted.array().max(30) }).nullable(),
  safety: quantity.nullable(), reviewDays: days,
});
export const decisionInputSchema = z.strictObject({
  destination: decisionSiteSchema,
  sources: z.array(decisionSiteSchema.extend({ travelDays: days, travelCost: monetary, claimedLots: z.array(z.strictObject({ id, quantity })).max(501) })).max(24),
  suppliers: supplier.array().max(51),
  currency: z.string().length(3), currencyDigits: z.number().int().min(0).max(4),
  variantVersion: version, basePerUnit: quantity, pack: quantity, expiryTracking: z.boolean(), budget: monetary.nullable(),
});
export type DecisionInput = z.infer<typeof decisionInputSchema>;
export type DecisionSite = z.infer<typeof decisionSiteSchema>;
export type DecisionSupplier = z.infer<typeof supplier>;

export const decisionKindSchema = z.enum(['stockout','replenishment','redistribution','expiry','overstock','supplier-comparison']);
export type DecisionKind = z.infer<typeof decisionKindSchema>;

const evidence = z.record(z.string(), z.unknown());
export const decisionRecordSchema = z.strictObject({
  id, kind: decisionKindSchema, priority: z.number().int().min(1).max(4),
  explanation: z.string(), evidence, action: evidence, impact: evidence, assumptions: z.string().array(),
  dataQuality: evidence, financial: evidence.nullable(), forecastId: id.nullable(),
  sourceWarehouseId: id.nullable(), createdAt: z.iso.datetime({offset:true}),
  expiresAt: z.iso.datetime({offset:true}), state: z.enum(['current','stale','superseded']),
});
export const decisionViewSchema = z.strictObject({
  state: z.enum(['unavailable','current','stale','running','failed']),
  jobId: id.nullable(), computedAt: z.iso.datetime({offset:true}).nullable(), summary: evidence.nullable(),
  items: decisionRecordSchema.array().max(64),
});
export type DecisionView = z.infer<typeof decisionViewSchema>;

export const decisionQuerySchema = intelligenceScopeSchema.extend({
  history: z.enum(['true','false']).optional(),
});

export const decisionDetailQuerySchema = decisionQuerySchema.extend({ variantId: z.uuid().optional() });
