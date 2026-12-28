import { z } from "zod";
import { organizationSettingsInputSchema } from "./organizations.js";

const uuid = z.uuid();
const text = (max: number) => z.string().trim().min(1).max(max).refine((value) => !/\p{Cc}/u.test(value));
const optionalText = (max: number) => text(max).nullable();
const code = z.string().regex(/^[A-Z0-9][A-Z0-9-]{0,30}[A-Z0-9]$/);
const country = z.string().regex(/^[A-Z]{2}$/);
const version = z.number().int().min(1).max(2147483647);
const timezone = organizationSettingsInputSchema.shape.timezone;
const status = z.enum(["active", "archived"]);
const phone = z.string().trim().regex(/^[+0-9][0-9 .()/-]{3,31}$/).refine((value) => /\d/.test(value)).nullable();
const address = z.strictObject({
  line1: text(160), line2: optionalText(160), locality: text(100), region: optionalText(100),
  country, postalCode: optionalText(24),
});
const addressInput = address.extend({
  country: z.string().trim().regex(/^[A-Za-z]{2}$/).transform((value) => value.toUpperCase()),
  line2: address.shape.line2.default(null), region: address.shape.region.default(null),
  postalCode: address.shape.postalCode.default(null),
});
const coordinate = (bound: number) => z.string().regex(/^-?(?:0|[1-9]\d{0,2})(?:\.\d{1,6})?$/)
  .refine((value) => Math.abs(Number(value)) <= bound);
const coordinates = z.strictObject({ latitude: coordinate(90), longitude: coordinate(180) });
const metricCapacity = z.string().regex(/^(?:0|[1-9]\d{0,11})(?:\.\d{1,3})?$/).refine((value) => /[1-9]/.test(value));
export const warehouseCapacitySchema = z.discriminatedUnion("dimension", [
  z.strictObject({ dimension: z.literal("count"), unit: z.literal("pallet"), value: z.string().regex(/^[1-9]\d{0,11}$/) }),
  z.strictObject({ dimension: z.literal("mass"), unit: z.literal("kg"), value: metricCapacity }),
  z.strictObject({ dimension: z.literal("volume"), unit: z.literal("L"), value: metricCapacity }),
]);
const metadata = z.strictObject({
  name: text(120), address: addressInput, timezone,
  phone: phone.default(null), coordinates: coordinates.nullable().default(null), capacity: warehouseCapacitySchema.nullable().default(null),
});
export const createWarehouseSchema = metadata.extend({
  code: z.string().trim().regex(/^[A-Za-z0-9][A-Za-z0-9-]{0,30}[A-Za-z0-9]$/).transform((value) => value.toUpperCase()),
  timezone: timezone.optional(),
  onboarding: z.boolean().default(false),
});
export const editWarehouseSchema = metadata.extend({ version });
export const archiveWarehouseSchema = z.strictObject({ version });
export const warehouseReferenceSchema = z.strictObject({ id: uuid });
export const warehouseSummarySchema = warehouseReferenceSchema.extend({
  name: text(120), code, locality: text(100), country, timezone, status, version,
});
export const warehouseDetailSchema = warehouseSummarySchema.extend({
  address, phone, coordinates: coordinates.nullable(), capacity: warehouseCapacitySchema.nullable(),
  archivedAt: z.iso.datetime({ offset: true }).nullable(),
});
const limit = z.string().regex(/^[1-9][0-9]?$/).transform(Number).pipe(z.number().int().max(50)).optional();
export const warehouseQuerySchema = z.strictObject({
  search: text(120).optional(), status: z.enum(["active", "archived", "all"]).default("active"),
  order: z.enum(["asc", "desc"]).default("asc"), after: code.optional(), limit,
});
export const warehouseListSchema = z.strictObject({
  items: z.array(warehouseSummarySchema), total: z.number().int().nonnegative(), nextCursor: code.nullable(),
});
export const warehouseStaffQuerySchema = z.strictObject({
  after: uuid.optional(), search: text(120).optional(), assigned: z.enum(["yes", "no"]).default("yes"), limit,
});
export const warehouseStaffItemSchema = z.strictObject({ id: uuid, name: z.string(), assigned: z.boolean() });
export const warehouseStaffSchema = z.strictObject({ items: z.array(warehouseStaffItemSchema), nextCursor: uuid.nullable() });
export const memberWarehousesSchema = z.strictObject({
  revision: z.string().regex(/^[a-f0-9]{64}$/),
  warehouseIds: z.array(uuid).max(50).refine((ids) => new Set(ids.map((id) => id.toLowerCase())).size === ids.length),
});

export type CreateWarehouse = z.infer<typeof createWarehouseSchema>;
export type EditWarehouse = z.infer<typeof editWarehouseSchema>;
export type WarehouseQuery = z.infer<typeof warehouseQuerySchema>;
export type WarehouseStaffQuery = z.infer<typeof warehouseStaffQuerySchema>;
export type WarehouseSummary = z.infer<typeof warehouseSummarySchema>;
export type WarehouseDetail = z.infer<typeof warehouseDetailSchema>;
export type WarehouseCapacity = z.infer<typeof warehouseCapacitySchema>;
export type MemberWarehouses = z.infer<typeof memberWarehousesSchema>;
