import { sql } from "drizzle-orm";
import { boolean, check, foreignKey, index, jsonb, pgTable, primaryKey, text, timestamp, unique, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { users } from "./auth.js";

const at = (name: string) => timestamp(name, { withTimezone: true });

export const organizations = pgTable("organizations", {
  id: uuid().primaryKey().defaultRandom(),
  name: text().notNull(),
  slug: text().notNull().unique("organizations_slug_unique"),
  currency: text().notNull(),
  catalogCurrencyLocked: boolean("catalog_currency_locked").notNull().default(false),
  timezone: text().notNull(),
  status: text().notNull().default("active"),
  settings: jsonb().notNull().default({}),
  ownerMembershipId: uuid("owner_membership_id").notNull(),
  ownerStatus: text("owner_status").notNull().default("active"),
  ownerRole: text("owner_role").notNull().default("owner"),
  warehouseCompletedAt: at("warehouse_completed_at"),
  catalogCompletedAt: at("catalog_completed_at"),
  openingStockCompletedAt: at("opening_stock_completed_at"),
  employeesCompletedAt: at("employees_completed_at"),
  archivedAt: at("archived_at"),
  createdAt: at("created_at").defaultNow().notNull(),
  updatedAt: at("updated_at").defaultNow().notNull(),
}, (t) => [
  check("organizations_name_check", sql`length(${t.name}) BETWEEN 1 AND 120 AND ${t.name} = btrim(${t.name})`),
  check("organizations_slug_check", sql`length(${t.slug}) BETWEEN 3 AND 63 AND ${t.slug} ~ '^[a-z0-9]+(-[a-z0-9]+)*$'
    AND ${t.slug} NOT IN ('admin','api','health','login','register','forgot-password','reset-password','verify-email','onboarding','organizations','settings','assets','www')`),
  check("organizations_currency_check", sql`${t.currency} ~ '^[A-Z]{3}$'`),
  check("organizations_status_check", sql`(${t.status} IN ('active','inactive') AND ${t.archivedAt} IS NULL)
    OR (${t.status} = 'archived' AND ${t.archivedAt} IS NOT NULL)`),
  check("organizations_owner_check", sql`${t.ownerStatus} = 'active' AND ${t.ownerRole} = 'owner'`),
  check("organizations_settings_check", sql`jsonb_typeof(${t.settings}) = 'object'`),
]);

export const memberships = pgTable("memberships", {
  id: uuid().primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id),
  userId: text("user_id").notNull().references(() => users.id),
  status: text().notNull().default("active"),
  createdAt: at("created_at").defaultNow().notNull(),
  updatedAt: at("updated_at").defaultNow().notNull(),
}, (t) => [
  unique("memberships_organization_user_unique").on(t.organizationId, t.userId),
  unique("memberships_organization_id_unique").on(t.organizationId, t.id),
  unique("memberships_organization_id_status_unique").on(t.organizationId, t.id, t.status),
  index("memberships_active_user_idx").on(t.userId, t.organizationId).where(sql`${t.status} = 'active'`),
  check("memberships_status_check", sql`${t.status} IN ('active','inactive')`),
]);

export const roles = pgTable("roles", {
  id: uuid().primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id),
  key: text().notNull(),
  name: text().notNull(),
  status: text().notNull().default("active"),
  createdAt: at("created_at").defaultNow().notNull(),
}, (t) => [
  unique("roles_organization_key_unique").on(t.organizationId, t.key),
  unique("roles_organization_id_key_unique").on(t.organizationId, t.id, t.key),
  check("roles_status_check", sql`${t.status} IN ('active','inactive') AND (${t.key} <> 'owner' OR ${t.status} = 'active')`),
]);

export const membershipRoles = pgTable("membership_roles", {
  organizationId: uuid("organization_id").notNull(),
  membershipId: uuid("membership_id").notNull(),
  roleId: uuid("role_id").notNull(),
  roleKey: text("role_key").notNull(),
  createdAt: at("created_at").defaultNow().notNull(),
}, (t) => [
  primaryKey({ columns: [t.organizationId, t.membershipId, t.roleId] }),
  unique("membership_roles_organization_member_key_unique").on(t.organizationId, t.membershipId, t.roleKey),
  uniqueIndex("membership_roles_single_owner").on(t.organizationId).where(sql`${t.roleKey} = 'owner'`),
  foreignKey({ name: "membership_roles_membership_fk", columns: [t.organizationId, t.membershipId], foreignColumns: [memberships.organizationId, memberships.id] }),
  foreignKey({ name: "membership_roles_role_fk", columns: [t.organizationId, t.roleId, t.roleKey], foreignColumns: [roles.organizationId, roles.id, roles.key] }),
]);

export const auditLogs = pgTable("audit_logs", {
  id: uuid().primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id),
  actorMembershipId: uuid("actor_membership_id").notNull(),
  action: text().notNull(),
  resourceType: text("resource_type").notNull(),
  resourceId: uuid("resource_id").notNull(),
  before: jsonb(),
  after: jsonb(),
  requestId: text("request_id").notNull(),
  occurredAt: at("occurred_at").defaultNow().notNull(),
}, (t) => [
  foreignKey({ name: "audit_logs_actor_fk", columns: [t.organizationId, t.actorMembershipId], foreignColumns: [memberships.organizationId, memberships.id] }),
  index("audit_logs_organization_time_idx").on(t.organizationId, t.occurredAt),
]);

export const idempotencyKeys = pgTable("idempotency_keys", {
  actorId: text("actor_id").notNull().references(() => users.id),
  operation: text().notNull(),
  key: text().notNull(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id),
  requestHash: text("request_hash").notNull(),
  createdAt: at("created_at").defaultNow().notNull(),
  expiresAt: at("expires_at").notNull(),
}, (t) => [
  primaryKey({ columns: [t.actorId, t.operation, t.key] }),
  check("idempotency_keys_expiry_check", sql`${t.expiresAt} > ${t.createdAt}`),
]);
