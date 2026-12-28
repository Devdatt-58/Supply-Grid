import { sql } from "drizzle-orm";
import { boolean, check, foreignKey, index, integer, pgTable, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";
import { organizations } from "./organizations.js";

export const customers = pgTable("customers", {
  id: uuid().primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id),
  name: text().notNull(),
  contactName: text("contact_name"),
  email: text(),
  phone: text(),
  gstin: text(),
  active: boolean().notNull().default(true),
  version: integer().notNull().default(1),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  unique("customer_tenant_id").on(t.organizationId, t.id),
  index("customer_directory_idx").on(t.organizationId, t.active, t.id),
  check("customer_fields", sql`${t.version} > 0 AND char_length(${t.name}) BETWEEN 1 AND 120
    AND ${t.name} = btrim(${t.name}) AND ${t.name} !~ '[[:cntrl:]]'
    AND (${t.contactName} IS NULL OR (char_length(${t.contactName}) BETWEEN 1 AND 120 AND ${t.contactName} !~ '[[:cntrl:]]'))
    AND (${t.email} IS NULL OR (char_length(${t.email}) <= 254 AND ${t.email} !~ '[[:cntrl:]]'
      AND ${t.email} ~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$'))
    AND (${t.phone} IS NULL OR ${t.phone} ~ '^[+0-9][0-9 .()/-]{3,31}$')
    AND (${t.gstin} IS NULL OR ${t.gstin} ~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$')`),
]);

export const customerAddresses = pgTable("customer_addresses", {
  id: uuid().primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull(),
  customerId: uuid("customer_id").notNull(),
  label: text().notNull(),
  address: text().notNull(),
  active: boolean().notNull().default(true),
  version: integer().notNull().default(1),
}, (t) => [
  unique("customer_address_scope").on(t.organizationId, t.customerId, t.id),
  foreignKey({ name: "customer_address_customer_fk", columns: [t.organizationId, t.customerId],
    foreignColumns: [customers.organizationId, customers.id] }),
  check("customer_address_fields", sql`${t.version} > 0 AND char_length(${t.label}) BETWEEN 1 AND 80
    AND ${t.label} = btrim(${t.label}) AND ${t.label} !~ '[[:cntrl:]]'
    AND char_length(${t.address}) BETWEEN 1 AND 400 AND ${t.address} = btrim(${t.address})
    AND ${t.address} !~ '[[:cntrl:]]'`),
]);
