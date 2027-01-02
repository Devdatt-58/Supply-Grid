import { z } from 'zod';
export type { ZodType } from 'zod';
export * from './auth.js';
export * from './organizations.js';
export * from './employees.js';
export * from './catalog.js';
export * from './permissions.js';
export * from './products.js';
export * from './warehouses.js';
export * from './inventory.js';
export * from './suppliers.js';
export * from './procurement.js';
export * from './customers.js';
export * from './sales.js';
export * from './transfers.js';
export * from './jobs.js';
export * from './files.js';
export * from './notifications.js';

export const requestIdHeader = 'x-request-id';
export const requestIdSchema = z.string().max(64).regex(/^[A-Za-z0-9][A-Za-z0-9_-]*$/);

export const errorStatuses = {
  VALIDATION_ERROR: 400,
  UNAUTHENTICATED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  CONFLICT: 409,
  DOMAIN_INPUT_ERROR: 422,
  RATE_LIMITED: 429,
  INTERNAL_ERROR: 500,
  SERVICE_UNAVAILABLE: 503,
  INSUFFICIENT_STOCK: 409,
  TRANSFER_CAPACITY_EXCEEDED: 409,
  TRANSFER_QUANTITY_CONFLICT: 409,
  INVALID_ORDER_TRANSITION: 409,
  DUPLICATE_SKU: 409,
  DUPLICATE_BARCODE: 409,
  CATALOG_CURRENCY_LOCKED: 409,
  CATALOG_PREVIEW_STALE: 409,
  CATALOG_EXPORT_LIMIT: 422,
  WAREHOUSE_ACCESS_DENIED: 403,
  RESERVATION_EXPIRED: 409,
  PURCHASE_ORDER_OVER_RECEIPT: 422,
  EXPIRED_BATCH: 422,
  DUPLICATE_RECEIPT: 409,
  RECOMMENDATION_EXPIRED: 409,
  IDEMPOTENCY_KEY_CONFLICT: 409,
  VERSION_CONFLICT: 409,
  WAREHOUSE_CAPACITY_EXCEEDED: 422,
  ORGANIZATION_SLUG_TAKEN: 409,
  OWNER_PASSWORD_INVALID: 403,
  OWNER_TARGET_INELIGIBLE: 422,
  WORKSPACE_NAME_MISMATCH: 409,
} as const;

export type ApiErrorCode = keyof typeof errorStatuses;

export const apiErrorSchema = z.strictObject({
  success: z.literal(false),
  error: z.strictObject({
    code: z.custom<ApiErrorCode>((value) => typeof value === 'string' && Object.hasOwn(errorStatuses, value)),
    message: z.string(),
    details: z.record(z.string(), z.unknown()),
  }),
  requestId: requestIdSchema,
});

export const paginationSchema = z.strictObject({
  limit: z.number().int().positive(),
  nextCursor: z.string().nullable(),
  hasMore: z.boolean(),
});

export function apiSuccessSchema<T extends z.ZodType>(data: T) {
  return z.strictObject({
    success: z.literal(true),
    data,
    requestId: requestIdSchema,
    pagination: paginationSchema.optional(),
  });
}

export const liveSchema = z.strictObject({ status: z.literal('ok') });
export const unavailableSchema = z.strictObject({ status: z.literal('unavailable') });
export type ApiErrorEnvelope = z.infer<typeof apiErrorSchema>;
export type Pagination = z.infer<typeof paginationSchema>;
export type ApiSuccessEnvelope<T> = z.infer<ReturnType<typeof apiSuccessSchema<z.ZodType<T>>>>;
export type Liveness = z.infer<typeof liveSchema>;
export type Unavailable = z.infer<typeof unavailableSchema>;
export * from "./intelligence.js";
export * from "./decisions.js";
export * from "./action-center.js";
export * from "./analytics.js";
