import { sql } from "drizzle-orm";
import { bigint, boolean, check, foreignKey, index, integer, pgTable, text, unique, uuid } from "drizzle-orm/pg-core";
import { organizations } from "./organizations.js";

const masterColumns = () => ({
  id: uuid().primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id),
  code: text().notNull(),
  name: text().notNull(),
  description: text().notNull().default(""),
  version: integer().notNull().default(1),
});

const nameKey = () => text("name_key").generatedAlwaysAs(sql`normalize(casefold(name COLLATE pg_catalog."pg_unicode_fast"), NFC)`);

export const unitsOfMeasure = pgTable("units_of_measure", {
  ...masterColumns(),
  dimension: text().notNull(),
  numerator: bigint({ mode: "bigint" }).notNull(),
  denominator: bigint({ mode: "bigint" }).notNull(),
}, (t) => [
  unique("units_of_measure_tenant_id").on(t.organizationId, t.id),
  unique("units_of_measure_tenant_code").on(t.organizationId, t.code),
  check("units_of_measure_record", sql`char_length(${t.name}) BETWEEN 1 AND 120 AND char_length(${t.description}) <= 1000
    AND ${t.code} ~ '^[A-Z0-9][A-Z0-9._-]{0,63}$' AND ${t.version} > 0`),
  check("units_of_measure_conversion", sql`${t.dimension} IN ('count', 'mass', 'volume')
    AND ${t.numerator} BETWEEN 1 AND 1000000000000 AND ${t.denominator} BETWEEN 1 AND 1000000000000
    AND gcd(${t.numerator}, ${t.denominator}) = 1 AND (${t.dimension} <> 'count' OR ${t.denominator} = 1)`),
]);

export const categories = pgTable("categories", {
  ...masterColumns(),
  nameKey: nameKey(),
  parentId: uuid("parent_id"),
  archived: boolean().notNull().default(false),
}, (t) => [
  unique("categories_tenant_id").on(t.organizationId, t.id),
  unique("categories_tenant_code").on(t.organizationId, t.code),
  unique("categories_sibling_name").on(t.organizationId, t.parentId, t.nameKey).nullsNotDistinct(),
  foreignKey({ name: "categories_tenant_parent_fk", columns: [t.organizationId, t.parentId], foreignColumns: [t.organizationId, t.id] }),
  index("categories_active_children_idx").on(t.organizationId, t.parentId).where(sql`NOT ${t.archived}`),
  check("categories_record", sql`char_length(${t.name}) BETWEEN 1 AND 120 AND char_length(${t.description}) <= 1000
    AND ${t.code} ~ '^[A-Z0-9][A-Z0-9._-]{0,63}$' AND ${t.version} > 0 AND ${t.id} <> ${t.parentId}`),
]);

export const brands = pgTable("brands", {
  ...masterColumns(),
  nameKey: nameKey(),
  archived: boolean().notNull().default(false),
}, (t) => [
  unique("brands_tenant_id").on(t.organizationId, t.id),
  unique("brands_tenant_code").on(t.organizationId, t.code),
  unique("brands_tenant_name").on(t.organizationId, t.nameKey),
  check("brands_record", sql`char_length(${t.name}) BETWEEN 1 AND 120 AND char_length(${t.description}) <= 1000
    AND ${t.code} ~ '^[A-Z0-9][A-Z0-9._-]{0,63}$' AND ${t.version} > 0`),
]);
