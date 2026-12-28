import { sql } from "drizzle-orm";
import { check, foreignKey, index, integer, numeric, pgTable, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";
import { membershipRoles, memberships, organizations } from "./organizations.js";

const at = (name: string) => timestamp(name, { withTimezone: true });

export const warehouses = pgTable("warehouses", {
  id: uuid().primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id),
  code: text().notNull(), name: text().notNull(),
  line1: text().notNull(), line2: text(), locality: text().notNull(), region: text(),
  country: text().notNull(), postalCode: text("postal_code"), phone: text(),
  timezone: text().notNull(),
  latitude: numeric(), longitude: numeric(),
  capacityDimension: text("capacity_dimension"), capacityUnit: text("capacity_unit"), capacityValue: numeric("capacity_value"),
  status: text().notNull().default("active"), version: integer().notNull().default(1),
  archivedAt: at("archived_at"), createdAt: at("created_at").notNull().defaultNow(),
  updatedAt: at("updated_at").notNull().defaultNow(),
  creationActor: uuid("creation_actor").notNull(), creationKey: text("creation_key").notNull(),
  creationHash: text("creation_hash").notNull(),
}, (t) => [
  unique("warehouses_tenant_id").on(t.organizationId, t.id),
  unique("warehouses_tenant_code").on(t.organizationId, t.code),
  unique("warehouses_creation_key").on(t.organizationId, t.creationActor, t.creationKey),
  foreignKey({ name: "warehouses_creation_actor_fk", columns: [t.organizationId, t.creationActor],
    foreignColumns: [memberships.organizationId, memberships.id] }),
  index("warehouses_tenant_status_code_idx").on(t.organizationId, t.status, t.code),
  check("warehouses_identity", sql`${t.code} COLLATE pg_catalog."C" ~ '^[A-Z0-9][A-Z0-9-]{0,30}[A-Z0-9]$'
    AND char_length(${t.name}) BETWEEN 1 AND 120 AND ${t.name} = btrim(${t.name})
    AND ${t.creationKey} COLLATE pg_catalog."C" ~ '^[A-Za-z0-9][A-Za-z0-9_-]{15,127}$'
    AND ${t.creationHash} COLLATE pg_catalog."C" ~ '^[a-f0-9]{64}$'`),
  check("warehouses_address", sql`char_length(${t.line1}) BETWEEN 1 AND 160 AND char_length(${t.locality}) BETWEEN 1 AND 100
    AND ${t.country} COLLATE pg_catalog."C" ~ '^[A-Z]{2}$'
    AND (${t.line2} IS NULL OR char_length(${t.line2}) BETWEEN 1 AND 160)
    AND (${t.region} IS NULL OR char_length(${t.region}) BETWEEN 1 AND 100)
    AND (${t.postalCode} IS NULL OR char_length(${t.postalCode}) BETWEEN 1 AND 24)
    AND (${t.phone} IS NULL OR ${t.phone} COLLATE pg_catalog."C" ~ '^[+0-9][0-9 .()/-]{3,31}$')
    AND char_length(${t.timezone}) BETWEEN 1 AND 64`),
  check("warehouses_coordinates", sql`(${t.latitude} IS NULL AND ${t.longitude} IS NULL)
    OR (${t.latitude} IS NOT NULL AND ${t.longitude} IS NOT NULL AND ${t.latitude} BETWEEN -90 AND 90
      AND ${t.longitude} BETWEEN -180 AND 180 AND scale(${t.latitude}) <= 6 AND scale(${t.longitude}) <= 6)`),
  check("warehouses_capacity", sql`(${t.capacityDimension} IS NULL AND ${t.capacityUnit} IS NULL AND ${t.capacityValue} IS NULL)
    OR (${t.capacityDimension} IS NOT NULL AND ${t.capacityUnit} IS NOT NULL AND ${t.capacityValue} IS NOT NULL
      AND ${t.capacityValue} > 0 AND ${t.capacityValue} < 1000000000000 AND scale(${t.capacityValue}) <= 3
      AND ((${t.capacityDimension} = 'count' AND ${t.capacityUnit} = 'pallet' AND scale(${t.capacityValue}) = 0)
       OR (${t.capacityDimension} = 'mass' AND ${t.capacityUnit} = 'kg')
       OR (${t.capacityDimension} = 'volume' AND ${t.capacityUnit} = 'L')))`),
  check("warehouses_lifecycle", sql`${t.version} > 0 AND
    ((${t.status} = 'active' AND ${t.archivedAt} IS NULL) OR (${t.status} = 'archived' AND ${t.archivedAt} IS NOT NULL))`),
]);

export const warehouseMembers = pgTable("warehouse_members", {
  id: uuid().primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull(),
  warehouseId: uuid("warehouse_id").notNull(),
  membershipId: uuid("membership_id").notNull(),
  roleId: uuid("role_id").notNull(),
  createdAt: at("created_at").notNull().defaultNow(),
}, (t) => [
  unique("warehouse_members_location_role").on(t.organizationId, t.warehouseId, t.membershipId, t.roleId),
  index("warehouse_members_member_idx").on(t.organizationId, t.membershipId, t.roleId, t.warehouseId),
  foreignKey({ name: "warehouse_members_location_fk", columns: [t.organizationId, t.warehouseId],
    foreignColumns: [warehouses.organizationId, warehouses.id] }),
  foreignKey({ name: "warehouse_members_role_fk", columns: [t.organizationId, t.membershipId, t.roleId],
    foreignColumns: [membershipRoles.organizationId, membershipRoles.membershipId, membershipRoles.roleId] }).onDelete("cascade"),
]);
