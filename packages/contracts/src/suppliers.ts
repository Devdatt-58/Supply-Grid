import { z } from "zod";

const textField = (max: number) => z.string().trim().min(1).max(max).refine((s) => !/[\u0000-\u001f\u007f]/u.test(s));
export const commercialVersionSchema = z.number().int().min(1).max(2_147_483_647);
export const commercialMoneySchema = z.string().regex(/^(?:0|[1-9][0-9]{0,13})(?:\.[0-9]{1,4})?$/);
export const commercialCurrencySchema = z.string().regex(/^[A-Z]{3}$/);
export const commercialPositiveQuantitySchema = z.string().regex(/^[1-9][0-9]{0,18}$/)
  .refine((value) => value.length < 19 || value <= "9223372036854775807");
export const commercialReferenceSchema = z.strictObject({ id: z.uuid() });
export const commercialVersionInputSchema = z.strictObject({ version: commercialVersionSchema });
export const supplierInputSchema = z.strictObject({
  name: textField(120),
  contactName: textField(120).nullable(),
  email: z.email().max(254).nullable(),
  phone: z.string().regex(/^[+0-9][0-9 .()/-]{3,31}$/).nullable(),
  address: textField(400).nullable(),
  gstin: z.string().regex(/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/).nullable(),
  paymentTerms: textField(240).nullable(),
});
export const supplierEditSchema = supplierInputSchema.extend({ version: commercialVersionSchema });
export const supplierSchema = supplierInputSchema.omit({ paymentTerms: true }).extend({
  id: z.uuid(), active: z.boolean(), version: commercialVersionSchema, paymentTerms: z.string().nullable().optional(),
});
export const commercialCursorSchema = z.strictObject({ after: z.uuid().optional() });
export const supplierQuerySchema = commercialCursorSchema.extend({
  search: z.string().trim().max(120).optional(), status: z.enum(["active", "archived", "all"]).optional(),
});
const mappingTerms = {
  supplierSku: z.string().trim().toUpperCase().regex(/^[A-Z0-9][A-Z0-9._/-]{0,63}$/),
  unitPrice: commercialMoneySchema, currency: commercialCurrencySchema, minimum: commercialPositiveQuantitySchema,
  multiple: commercialPositiveQuantitySchema, leadDays: z.number().int().min(0).max(3650), active: z.boolean(),
};
export const supplierMappingInputSchema = z.strictObject({ ...mappingTerms, variantId: z.uuid() });
export const supplierMappingEditSchema = z.strictObject({ ...mappingTerms, version: commercialVersionSchema });
export const supplierMappingSchema = supplierMappingInputSchema.extend({
  id: z.uuid(), sku: z.string(), name: z.string(), eligible: z.boolean(), version: commercialVersionSchema,
  unitPrice: commercialMoneySchema.optional(), currency: commercialCurrencySchema.optional(),
  basePerUnit: commercialPositiveQuantitySchema.optional(),
});
export const supplierPriceSchema = z.strictObject({
  id: z.uuid(), mappingId: z.uuid(), supplierSku: z.string(), version: commercialVersionSchema, effectiveAt: z.iso.datetime({ offset: true }),
  unitPrice: commercialMoneySchema, currency: commercialCurrencySchema,
});
export function commercialPageSchema<T extends z.ZodType>(item: T) {
  return z.strictObject({ items: item.array(), nextCursor: z.uuid().nullable() });
}
export const supplierPageSchema = commercialPageSchema(supplierSchema);
export const supplierMappingPageSchema = commercialPageSchema(supplierMappingSchema);
export const supplierPricePageSchema = commercialPageSchema(supplierPriceSchema);

export type SupplierInput = z.infer<typeof supplierInputSchema>;
export type Supplier = z.infer<typeof supplierSchema>;
export type SupplierMapping = z.infer<typeof supplierMappingSchema>;
