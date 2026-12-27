import { z } from "zod";

const code = z.string().trim().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/).transform((value) => value.toUpperCase());
export const skuSchema = code;
export function normalizeBarcode(value: string): string | null {
  const parsed = code.safeParse(value);
  if (!parsed.success) return null;
  const normalized = parsed.data;
  if (/[A-Z]/.test(normalized)) return normalized;
  if (!/^(?:[0-9]{8}|[0-9]{12,14})$/.test(normalized) || /^0+$/.test(normalized)) return null;
  let sum = 0;
  for (let index = normalized.length - 2, weight = 3; index >= 0; index--, weight = 4 - weight) {
    sum += Number(normalized[index]) * weight;
  }
  return (10 - sum % 10) % 10 === Number(normalized.at(-1)) ? normalized.padStart(14, "0") : null;
}

export const barcodeSchema = z.string().max(128).transform((value, ctx) => {
  const normalized = normalizeBarcode(value);
  if (normalized !== null) return normalized;
  ctx.addIssue({ code: "custom", message: "Enter a valid GTIN or internal barcode." });
  return z.NEVER;
});
const version = z.number().int().min(1).max(2_147_483_647);
const clean = (max: number) => z.string().trim().max(max).refine((value) => !/[\u0000\uD800-\uDFFF]/u.test(value));
const price = z.string().regex(/^(?:0|[1-9][0-9]{0,13})(?:\.[0-9]{1,4})?$/).transform((value) =>
  value.includes(".") ? value.replace(/0+$/, "").replace(/\.$/, "") : value);
const weight = z.string().regex(/^[1-9][0-9]{0,18}$/).refine((value) => value.length < 19 || value <= "9223372036854775807");
const pack = z.string().regex(/^[1-9][0-9]{0,6}$/).refine((value) => value.length < 7 || value === "1000000");
const currency = z.string().regex(/^[A-Z]{3}$/);
const attributes = z.record(clean(40).refine(Boolean), clean(120)).refine((value) => Object.keys(value).length <= 12 &&
  !Object.keys(value).some((key) => ["__proto__", "prototype", "constructor"].includes(key)));

export const productMetadataSchema = z.strictObject({
  name: clean(120).transform((value) => value.replace(/\s+/gu, " ").normalize("NFC")).pipe(z.string().min(1)),
  description: clean(1000), categoryId: z.uuid().nullable(), brandId: z.uuid().nullable(),
  hsn: z.string().regex(/^(?:[0-9]{4}|[0-9]{6}|[0-9]{8})$/).nullable(),
  batchTracking: z.boolean(), expiryTracking: z.boolean(),
}).refine((value) => !value.expiryTracking || value.batchTracking, { path: ["expiryTracking"], message: "Expiry tracking requires batch tracking." });

const variantFields = {
  barcode: barcodeSchema.nullable(), unitId: z.uuid(), packMultiple: pack, weightMg: weight.nullable(), attributes,
  purchasePrice: price.nullable(), sellingPrice: price.nullable(), currency: currency.nullable(),
};
const hasCurrency = (input: { purchasePrice: string | null; sellingPrice: string | null; currency: string | null }) =>
  (input.purchasePrice !== null || input.sellingPrice !== null) === (input.currency !== null);
const currencyIssue = { path: ["currency"], message: "Choose the current workspace currency for a priced SKU." };
export const newVariantSchema = z.strictObject({ sku: skuSchema, ...variantFields }).refine(hasCurrency, currencyIssue);
export const createProductSchema = z.strictObject({ product: productMetadataSchema, variant: newVariantSchema });
export const editProductSchema = z.strictObject({ product: productMetadataSchema, version });
export const archiveProductSchema = z.strictObject({ version, reason: clean(240).refine(Boolean) });
export const addVariantSchema = z.strictObject({ productVersion: version, variant: newVariantSchema });
export const changeVariantSchema = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("edit"), version, productVersion: version, variant: z.strictObject(variantFields).refine(hasCurrency, currencyIssue) }),
  z.strictObject({ action: z.literal("archive"), version, productVersion: version, replaceDefaultWith: z.uuid().nullable(), reason: clean(240).refine(Boolean) }),
]);

export const productFiltersSchema = z.strictObject({
  search: clean(120).optional(), categoryId: z.uuid().optional(), brandId: z.uuid().optional(),
  status: z.enum(["active", "archived", "all"]).default("active"),
  sort: z.enum(["name", "sku", "updated"]).default("name"), direction: z.enum(["asc", "desc"]).default("asc"),
});
export const productListQuerySchema = productFiltersSchema.extend({ cursor: z.string().max(700).optional() });
export const productDetailQuerySchema = z.strictObject({ after: z.uuid().optional() });
export const exportCatalogSchema = z.strictObject({ filters: productFiltersSchema, includePurchasePrice: z.boolean().default(false) });

const variant = z.strictObject({
  id: z.uuid(), productId: z.uuid(), sku: z.string(), barcode: z.string().nullable(), unitId: z.uuid(), unitName: z.string(),
  unitCode: z.string(), packMultiple: pack, weightMg: weight.nullable(), attributes, archived: z.boolean(), version,
  purchasePrice: price.nullable().optional(), sellingPrice: price.nullable().optional(), currency: currency.nullable().optional(),
});
export const variantViewSchema = variant;
export const productReferenceSchema = z.strictObject({ id: z.uuid(), variantId: z.uuid() });
const productRecord = z.strictObject({
  id: z.uuid(), name: z.string(), description: z.string(), categoryId: z.uuid().nullable(), categoryName: z.string().nullable(),
  brandId: z.uuid().nullable(), brandName: z.string().nullable(), hsn: z.string().nullable(), batchTracking: z.boolean(),
  expiryTracking: z.boolean(), archived: z.boolean(), version, defaultVariantId: z.uuid(),
});
export const productDetailSchema = z.strictObject({
  product: productRecord, variants: variant.array(), nextVariant: z.uuid().nullable(),
});
export const productListSchema = z.strictObject({
  items: variant.pick({ id: true, productId: true, sku: true, barcode: true, unitName: true, archived: true,
    purchasePrice: true, sellingPrice: true, currency: true }).extend({ name: z.string(), categoryName: z.string().nullable(), brandName: z.string().nullable() }).array(),
  nextCursor: z.string().nullable(), productCount: z.number().int().nonnegative(), skuCount: z.number().int().nonnegative(),
});
export const barcodeLookupSchema = productReferenceSchema.extend({ archived: z.boolean(), sku: z.string(), name: z.string() });

export const csvFields = ["name", "sku", "unitCode", "categoryCode", "brandCode", "description", "hsn", "barcode",
  "packMultiple", "purchasePrice", "sellingPrice", "weightMg", "batchTracking", "expiryTracking"] as const;
export const csvMappingSchema = z.partialRecord(z.enum(csvFields), z.number().int().min(0).max(31));
export const csvIssueSchema = z.strictObject({ record: z.number().int().positive(), field: z.string(), issue: z.string() });
export const csvHeadersSchema = z.strictObject({ headers: z.string().array(), records: z.number().int().nonnegative() });
export const csvPreviewSchema = z.strictObject({
  id: z.uuid().nullable(), records: z.number().int().nonnegative(), errors: csvIssueSchema.array(),
  sample: z.strictObject({ record: z.number().int().positive(), name: z.string(), sku: z.string() }).array(),
});
export const csvImportResultSchema = z.strictObject({ id: z.uuid(), imported: z.number().int().nonnegative() });
export const csvImportStatusSchema = z.union([csvPreviewSchema, csvImportResultSchema]);
export const csvLimits = { bytes: 2_097_152, records: 1000, columns: 32, fieldBytes: 4096, exportRows: 10_000, exportBytes: 8_388_608 } as const;

export type ProductFilters = z.infer<typeof productFiltersSchema>;
export type ProductListQuery = z.infer<typeof productListQuerySchema>;
export type ProductMetadata = z.infer<typeof productMetadataSchema>;
export type CreateProduct = z.infer<typeof createProductSchema>;
export type EditProduct = z.infer<typeof editProductSchema>;
export type ArchiveProduct = z.infer<typeof archiveProductSchema>;
export type AddVariant = z.infer<typeof addVariantSchema>;
export type ChangeVariant = z.infer<typeof changeVariantSchema>;
export type ProductDetail = z.infer<typeof productDetailSchema>;
export type VariantView = z.infer<typeof variantViewSchema>;
export type CsvMapping = z.infer<typeof csvMappingSchema>;
export type CsvIssue = z.infer<typeof csvIssueSchema>;
