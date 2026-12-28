import { z } from "zod";

export const catalogKinds = ["units", "categories", "brands"] as const;
export type CatalogKind = typeof catalogKinds[number];

export const catalogBaseUnits = { count: "Piece", mass: "Milligram", volume: "Microlitre" } as const;
export const catalogDimensionSchema = z.enum(["count", "mass", "volume"]);
export const maxCatalogFactor = 1_000_000_000_000n;
export const maxPackMultiple = 1_000_000n;
export const maxBaseQuantity = 9_223_372_036_854_775_807n;

const positiveInteger = (maximum: bigint) => z.string().regex(/^[1-9][0-9]{0,18}$/)
  .refine((value) => /^[1-9][0-9]{0,18}$/.test(value) && BigInt(value) <= maximum, "Value exceeds the supported limit.");
const factor = positiveInteger(maxCatalogFactor);
const pack = positiveInteger(maxPackMultiple);
export const catalogQuantitySchema = z.string().regex(/^(0|[1-9][0-9]{0,18})(\.[0-9]{1,9})?$/);
const name = z.string().max(512).transform((value) => value.trim().replace(/\s+/gu, " ").normalize("NFC"))
  .pipe(z.string().min(1).max(120).regex(/^[^\p{Cc}\p{Cs}]+$/u, "Use a valid name."));
const code = z.string().trim().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/).transform((value) => value.toUpperCase());
const description = z.string().trim().max(1000).refine((value) => !value.includes("\0"));
const version = z.number().int().min(1).max(2_147_483_647);
const fields = { name, description };
const unitFields = {
  ...fields, dimension: catalogDimensionSchema, numerator: factor, denominator: factor,
};

function reducedUnit<T extends { dimension: z.infer<typeof catalogDimensionSchema>; numerator: string; denominator: string }>(unit: T, ctx: z.RefinementCtx) {
  let numerator = BigInt(unit.numerator);
  let denominator = BigInt(unit.denominator);
  if (unit.dimension === "count" && numerator % denominator !== 0n) {
    ctx.addIssue({ code: "custom", path: ["denominator"], message: "Count units must represent whole pieces." });
    return z.NEVER;
  }
  while (denominator !== 0n) [numerator, denominator] = [denominator, numerator % denominator];
  return { ...unit, numerator: String(BigInt(unit.numerator) / numerator), denominator: String(BigInt(unit.denominator) / numerator) };
}

export const createUnitSchema = z.strictObject({ ...unitFields, code }).transform(reducedUnit);
export const editUnitSchema = z.strictObject({ ...unitFields, version }).transform(reducedUnit);
export const createCategorySchema = z.strictObject({ ...fields, parentId: z.uuid().nullable() });
export const editCategorySchema = createCategorySchema.extend({ version, archived: z.boolean() });
export const createBrandSchema = z.strictObject(fields);
export const editBrandSchema = createBrandSchema.extend({ version, archived: z.boolean() });

const record = z.strictObject({ id: z.uuid(), code, name: z.string(), description: z.string(), version, archived: z.boolean() });
export const catalogRecordSchema = z.discriminatedUnion("kind", [
  record.extend({ kind: z.literal("units"), dimension: catalogDimensionSchema, numerator: factor, denominator: factor }),
  record.extend({ kind: z.literal("categories"), parentId: z.uuid().nullable(), parentName: z.string().nullable() }),
  record.extend({ kind: z.literal("brands") }),
]);
export const catalogListQuerySchema = z.strictObject({
  after: z.uuid().optional(),
  search: z.string().trim().max(120).optional(),
  activeOnly: z.enum(["true", "false"]).optional().transform((value) => value === "true"),
});
export const catalogListSchema = z.strictObject({ items: catalogRecordSchema.array(), nextCursor: z.uuid().nullable() });
export const catalogReferenceSchema = z.strictObject({ id: z.uuid() });

export type CatalogRecord = z.infer<typeof catalogRecordSchema>;
export type CatalogListQuery = z.infer<typeof catalogListQuerySchema>;
export type CatalogCreate = z.infer<typeof createUnitSchema | typeof createCategorySchema | typeof createBrandSchema>;
export type CatalogEdit = z.infer<typeof editUnitSchema | typeof editCategorySchema | typeof editBrandSchema>;

/** Converts a decimal amount in sellable units or packs to a positive inventory quantity. */
export function toInventoryBaseQuantity(amount: string, factorNumerator: string, factorDenominator: string, packMultiple = "1"): string | null {
  if (!catalogQuantitySchema.safeParse(amount).success || !factor.safeParse(factorNumerator).success ||
      !factor.safeParse(factorDenominator).success || !pack.safeParse(packMultiple).success) return null;
  const [whole, fraction = ""] = amount.split(".");
  const scaled = BigInt(`${whole}${fraction}`) * BigInt(factorNumerator) * BigInt(packMultiple);
  const divisor = 10n ** BigInt(fraction.length) * BigInt(factorDenominator);
  if (scaled % divisor !== 0n) return null;
  const result = scaled / divisor;
  return result > 0n && result <= maxBaseQuantity ? result.toString() : null;
}
