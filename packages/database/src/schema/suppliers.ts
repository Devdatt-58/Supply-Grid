import { sql } from "drizzle-orm";
import { bigint, boolean, check, foreignKey, index, integer, numeric, pgTable, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";
import { organizations } from "./organizations.js";
import { productVariants } from "./products.js";

const time = (name: string) => timestamp(name, { withTimezone: true }).notNull().defaultNow();

export const suppliers = pgTable("suppliers", {
  id: uuid().primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id),
  name: text().notNull(), contactName: text("contact_name"), email: text(), phone: text(),
  address: text(), gstin: text(), paymentTerms: text("payment_terms"),
  active: boolean().notNull().default(true), version: integer().notNull().default(1),
  createdAt: time("created_at"), updatedAt: time("updated_at"),
}, (t) => [
  unique("supplier_tenant_id").on(t.organizationId, t.id),
  index("supplier_directory_idx").on(t.organizationId, t.active, t.id),
  check("supplier_fields", sql`${t.version}>0 AND char_length(${t.name}) BETWEEN 1 AND 120
    AND ${t.name}=btrim(${t.name}) AND char_length(${t.contactName}) BETWEEN 1 AND 120 IS NOT FALSE
    AND (${t.email} IS NULL OR (char_length(${t.email})<=254 AND ${t.email} ~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$'))
    AND (${t.phone} IS NULL OR ${t.phone} ~ '^[+0-9][0-9 .()/-]{3,31}$')
    AND (${t.address} IS NULL OR char_length(${t.address}) BETWEEN 1 AND 400)
    AND (${t.gstin} IS NULL OR ${t.gstin} ~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$')
    AND (${t.paymentTerms} IS NULL OR char_length(${t.paymentTerms}) BETWEEN 1 AND 240)`),
]);

export const supplierProducts = pgTable("supplier_products", {
  id: uuid().primaryKey().defaultRandom(), organizationId: uuid("organization_id").notNull(),
  supplierId: uuid("supplier_id").notNull(), variantId: uuid("variant_id").notNull(),
  supplierSku: text("supplier_sku").notNull(), unitPrice: numeric("unit_price").notNull(), currency: text().notNull(),
  minimum: bigint({ mode: "bigint" }).notNull(), multiple: bigint({ mode: "bigint" }).notNull(),
  leadDays: integer("lead_days").notNull(), active: boolean().notNull().default(true),
  version: integer().notNull().default(1), updatedAt: time("updated_at"),
}, (t) => [
  unique("supplier_product_tenant_id").on(t.organizationId, t.id),
  unique("supplier_product_variant_key").on(t.organizationId, t.supplierId, t.variantId),
  unique("supplier_product_sku_key").on(t.organizationId, t.supplierId, t.supplierSku),
  foreignKey({ name: "supplier_product_supplier_fk", columns: [t.organizationId, t.supplierId], foreignColumns: [suppliers.organizationId, suppliers.id] }),
  foreignKey({ name: "supplier_product_variant_fk", columns: [t.organizationId, t.variantId], foreignColumns: [productVariants.organizationId, productVariants.id] }),
  index("supplier_product_variant_idx").on(t.organizationId, t.variantId),
  check("supplier_product_terms", sql`${t.supplierSku} ~ '^[A-Z0-9][A-Z0-9._/-]{0,63}$'
    AND ${t.unitPrice}>=0 AND ${t.unitPrice}<100000000000000 AND scale(${t.unitPrice})<=4
    AND ${t.currency} ~ '^[A-Z]{3}$' AND ${t.minimum}>0 AND ${t.multiple}>0
    AND ${t.leadDays} BETWEEN 0 AND 3650 AND ${t.version}>0`),
]);

export const supplierPriceHistory = pgTable("supplier_price_history", {
  id: uuid().primaryKey().defaultRandom(), organizationId: uuid("organization_id").notNull(),
  mappingId: uuid("mapping_id").notNull(), version: integer().notNull(), effectiveAt: time("effective_at"),
  unitPrice: numeric("unit_price").notNull(), currency: text().notNull(),
}, (t) => [
  unique("supplier_price_version_key").on(t.organizationId, t.mappingId, t.version),
  foreignKey({ name: "supplier_price_mapping_fk", columns: [t.organizationId, t.mappingId], foreignColumns: [supplierProducts.organizationId, supplierProducts.id] }),
  check("supplier_price_terms", sql`${t.version}>0 AND ${t.unitPrice}>=0 AND ${t.unitPrice}<100000000000000
    AND scale(${t.unitPrice})<=4 AND ${t.currency} ~ '^[A-Z]{3}$'`),
]);
