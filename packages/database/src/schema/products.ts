import { sql } from "drizzle-orm";
import { bigint, boolean, check, foreignKey, index, integer, jsonb, numeric, pgTable, primaryKey, text, timestamp, unique, uuid,
  type PgTableExtraConfigValue } from "drizzle-orm/pg-core";
import { brands, categories, unitsOfMeasure } from "./catalog.js";
import { memberships, organizations } from "./organizations.js";

const at = (name: string) => timestamp(name, { withTimezone: true });
const tenant = () => uuid("organization_id").notNull().references(() => organizations.id);
const version = () => integer().notNull().default(1);

export const products = pgTable("products", {
  id: uuid().primaryKey(), organizationId: tenant(), name: text().notNull(), description: text().notNull(),
  categoryId: uuid("category_id"), brandId: uuid("brand_id"), hsn: text(),
  batchTracking: boolean("batch_tracking").notNull(), expiryTracking: boolean("expiry_tracking").notNull(),
  defaultVariantId: uuid("default_variant_id").notNull(), archived: boolean().notNull().default(false), version: version(),
  createdAt: at("created_at").notNull().defaultNow(), updatedAt: at("updated_at").notNull().defaultNow(),
  creationActor: uuid("creation_actor").notNull(), creationKey: text("creation_key").notNull(), creationHash: text("creation_hash").notNull(),
  creationVariantId: uuid("creation_variant_id").notNull(),
}, (t): PgTableExtraConfigValue[] => [
  unique("products_tenant_id").on(t.organizationId, t.id),
  unique("products_creation_key").on(t.organizationId, t.creationActor, t.creationKey),
  foreignKey({ name: "products_tenant_category_fk", columns: [t.organizationId, t.categoryId], foreignColumns: [categories.organizationId, categories.id] }),
  foreignKey({ name: "products_tenant_brand_fk", columns: [t.organizationId, t.brandId], foreignColumns: [brands.organizationId, brands.id] }),
  foreignKey({ name: "products_tenant_creation_actor_fk", columns: [t.organizationId, t.creationActor], foreignColumns: [memberships.organizationId, memberships.id] }),
  foreignKey({ name: "products_default_variant_fk", columns: [t.organizationId, t.id, t.defaultVariantId],
    foreignColumns: [productVariants.organizationId, productVariants.productId, productVariants.id] }),
  index("products_active_category_idx").on(t.organizationId, t.categoryId).where(sql`NOT ${t.archived}`),
  index("products_active_brand_idx").on(t.organizationId, t.brandId).where(sql`NOT ${t.archived}`),
  check("products_fields", sql`char_length(${t.name}) BETWEEN 1 AND 120 AND char_length(${t.description}) <= 1000
    AND (${t.hsn} IS NULL OR ${t.hsn} ~ '^([0-9]{4}|[0-9]{6}|[0-9]{8})$')
    AND (NOT ${t.expiryTracking} OR ${t.batchTracking}) AND ${t.version} > 0
    AND ${t.creationKey} ~ '^[A-Za-z0-9][A-Za-z0-9_-]{15,127}$' AND ${t.creationHash} ~ '^[a-f0-9]{64}$'`),
]);

export const productVariants = pgTable("product_variants", {
  id: uuid().primaryKey(), organizationId: tenant(), productId: uuid("product_id").notNull(),
  sku: text().notNull(), barcode: text(), unitId: uuid("unit_id").notNull(), packMultiple: bigint("pack_multiple", { mode: "bigint" }).notNull(),
  basePerUnit: bigint("base_per_unit", { mode: "bigint" }).notNull(), basePerPack: bigint("base_per_pack", { mode: "bigint" }).notNull(),
  weightMg: bigint("weight_mg", { mode: "bigint" }), attributes: jsonb().notNull(),
  purchasePrice: numeric("purchase_price"), sellingPrice: numeric("selling_price"), currency: text(),
  archived: boolean().notNull().default(false), version: version(), updatedAt: at("updated_at").notNull().defaultNow(),
}, (t): PgTableExtraConfigValue[] => [
  unique("product_variants_tenant_id").on(t.organizationId, t.id),
  unique("product_variants_product_id").on(t.organizationId, t.productId, t.id),
  unique("product_variants_sku").on(t.organizationId, t.sku),
  foreignKey({ name: "variants_tenant_product_fk", columns: [t.organizationId, t.productId], foreignColumns: [products.organizationId, products.id] }),
  foreignKey({ name: "variants_tenant_unit_fk", columns: [t.organizationId, t.unitId], foreignColumns: [unitsOfMeasure.organizationId, unitsOfMeasure.id] }),
  foreignKey({ name: "variants_current_barcode_fk", columns: [t.organizationId, t.barcode, t.id],
    foreignColumns: [productBarcodes.organizationId, productBarcodes.code, productBarcodes.variantId] }),
  index("product_variants_unit_idx").on(t.organizationId, t.unitId),
  check("variants_fields", sql`${t.sku} ~ '^[A-Z0-9][A-Z0-9._-]{0,63}$' AND ${t.version} > 0
    AND ${t.packMultiple} BETWEEN 1 AND 1000000 AND ${t.basePerUnit} > 0
    AND ${t.basePerPack}::numeric = ${t.basePerUnit}::numeric * ${t.packMultiple} AND (${t.weightMg} IS NULL OR ${t.weightMg} > 0)
    AND jsonb_typeof(${t.attributes}) = 'object' AND octet_length(${t.attributes}::text) <= 8000`),
  check("variants_prices", sql`(${t.purchasePrice} IS NULL OR (${t.purchasePrice} >= 0 AND ${t.purchasePrice} < 100000000000000 AND scale(${t.purchasePrice}) <= 4))
    AND (${t.sellingPrice} IS NULL OR (${t.sellingPrice} >= 0 AND ${t.sellingPrice} < 100000000000000 AND scale(${t.sellingPrice}) <= 4))
    AND ((((${t.purchasePrice} IS NOT NULL OR ${t.sellingPrice} IS NOT NULL)) AND ${t.currency} IS NOT NULL AND ${t.currency} ~ '^[A-Z]{3}$')
      OR (${t.purchasePrice} IS NULL AND ${t.sellingPrice} IS NULL AND ${t.currency} IS NULL))`),
]);

export const productBarcodes = pgTable("product_barcodes", {
  organizationId: tenant(), code: text().notNull(), variantId: uuid("variant_id").notNull(),
}, (t): PgTableExtraConfigValue[] => [
  primaryKey({ name: "product_barcodes_pkey", columns: [t.organizationId, t.code] }),
  unique("product_barcodes_owner").on(t.organizationId, t.code, t.variantId),
  foreignKey({ name: "barcodes_tenant_variant_fk", columns: [t.organizationId, t.variantId], foreignColumns: [productVariants.organizationId, productVariants.id] }),
  check("product_barcodes_format", sql`${t.code} ~ '^([0-9]{14}|[A-Z0-9][A-Z0-9._-]{0,63})$'`),
]);

export const catalogImports = pgTable("catalog_imports", {
  id: uuid().primaryKey().defaultRandom(), organizationId: tenant(), actorId: uuid("actor_id").notNull(),
  payload: jsonb(), sample: jsonb(), rowCount: integer("row_count").notNull(), sizeBytes: integer("size_bytes").notNull(),
  expiresAt: at("expires_at").notNull(), confirmedAt: at("confirmed_at"),
}, (t) => [
  foreignKey({ name: "catalog_imports_actor_fk", columns: [t.organizationId, t.actorId], foreignColumns: [memberships.organizationId, memberships.id] }),
  index("catalog_imports_expiry_idx").on(t.organizationId, t.expiresAt, t.id),
  check("catalog_imports_state", sql`${t.rowCount} BETWEEN 1 AND 1000 AND (
    (${t.confirmedAt} IS NULL AND ${t.payload} IS NOT NULL AND ${t.sample} IS NOT NULL
      AND jsonb_typeof(${t.payload}) = 'array' AND jsonb_array_length(${t.payload}) = ${t.rowCount} AND jsonb_typeof(${t.sample}) = 'array'
      AND ${t.sizeBytes} BETWEEN 1 AND 4194304 AND ${t.sizeBytes} = octet_length(${t.payload}::text) + octet_length(${t.sample}::text))
    OR (${t.confirmedAt} IS NOT NULL AND ${t.payload} IS NULL AND ${t.sample} IS NULL AND ${t.sizeBytes} = 0))`),
]);
