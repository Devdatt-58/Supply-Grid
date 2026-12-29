
import { z } from 'zod';

export const intelligenceScopeSchema = z.strictObject({ warehouseId: z.uuid(), variantId: z.uuid() });
export const forecastHorizonSchema = z.union([z.literal(7), z.literal(14), z.literal(30)]);
export const forecastRequestSchema = intelligenceScopeSchema.extend({ horizon: forecastHorizonSchema });
export const forecastQuerySchema = forecastRequestSchema.extend({
  horizon: z.enum(['7','14','30']).transform(value => Number(value) as 7 | 14 | 30).optional(),
  runId: z.uuid().optional(),
});
export const historicalPreviewSchema = z.strictObject({
  fileId: z.uuid(), warehouseId: z.uuid(),
  source: z.string().trim().min(1).max(120).regex(/^[^\p{Cc}]+$/u),
  synthetic: z.boolean(),
});

const quantity = z.string().regex(/^\d+$/);
export const demandDaySchema = z.strictObject({
  date: z.iso.date(),
  demand: quantity.nullable(),
  ordered: quantity,
  fulfilled: quantity,
  knownUnmet: quantity,
  returned: quantity,
  source: z.enum(['operational','imported','synthetic','missing']),
  censored: z.boolean(),
  datasetId: z.uuid().nullable(),
  provenance: z.array(z.object({ operationId: z.uuid(), itemId: z.uuid(), kind: z.string(), quantity })).optional(),
});
export type DemandDay = z.infer<typeof demandDaySchema>;

export const forecastPointSchema = z.strictObject({
  date: z.iso.date(), expected: quantity, lower: quantity.nullable(), upper: quantity.nullable(),
});
const metricSchema = z.strictObject({
  observations: z.number(), coverage: z.number(), mae: z.number().nullable(),
  wape: z.number().nullable(), signedBias: z.number(), normalizedBias: z.number().nullable(),
});
export const forecastEvaluationSchema = z.strictObject({
  model: z.string(), validation: metricSchema, holdout: metricSchema,
  folds: z.array(z.object({ origin: z.iso.date(), start: z.iso.date(), end: z.iso.date(), possible: z.number(), metrics: metricSchema })),
});
export const forecastQualitySchema = z.strictObject({
  eligible: z.number(), days: z.number(), missing: z.number(), censored: z.number(),
  synthetic: z.number(), excluded: z.number(), coverage: z.number(),
});
export const forecastViewSchema = z.strictObject({
  state: z.enum(['fresh','stale','running','failed','insufficient','unavailable']),
  businessDate: z.iso.date(),
  jobId: z.uuid().nullable(),
  run: z.strictObject({
    id: z.uuid(), trainingStart: z.iso.date().nullable(), trainingEnd: z.iso.date(),
    horizon: forecastHorizonSchema, model: z.string().nullable(), version: z.number(),
    completedAt: z.iso.datetime({ offset: true }), quality: forecastQualitySchema,
  }).nullable(),
  history: demandDaySchema.array(),
  points: forecastPointSchema.array(),
  evaluations: forecastEvaluationSchema.array(),
});
export type ForecastView = z.infer<typeof forecastViewSchema>;

export const historicalRowSchema = z.tuple([
  z.string().trim().toUpperCase().regex(/^[A-Z0-9][A-Z0-9._-]{0,63}$/),
  z.string().trim().pipe(z.iso.date()),
  z.string().trim().regex(/^\d{1,16}$/).refine(value => BigInt(value) <= BigInt(Number.MAX_SAFE_INTEGER)),
]);

export const forecastTrainingSchema = z.strictObject({
  end: z.iso.date(), horizon: forecastHorizonSchema, history: demandDaySchema.array().max(365),
});
export const intelligenceJobResultSchema = z.record(z.string(), z.unknown());
