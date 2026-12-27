import { sql } from "drizzle-orm";
import { boolean, check, foreignKey, index, pgTable, primaryKey, text, timestamp, unique, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { memberships, organizations, roles } from "./organizations.js";

const at = (name: string) => timestamp(name, { withTimezone: true });

export const permissions = pgTable("permissions", {
  key: text().primaryKey(),
  active: boolean().notNull(),
}, (t) => [
  check("permissions_key_check", sql`${t.key} ~ '^[a-z][a-z0-9-]*(:[a-z][a-z0-9-]*)+$'`),
]);

export const rolePermissions = pgTable("role_permissions", {
  organizationId: uuid("organization_id").notNull(),
  roleId: uuid("role_id").notNull(),
  roleKey: text("role_key").notNull(),
  permissionKey: text("permission_key").notNull().references(() => permissions.key),
}, (t) => [
  primaryKey({ columns: [t.organizationId, t.roleId, t.permissionKey] }),
  foreignKey({
    name: "role_permissions_role_fk", columns: [t.organizationId, t.roleId, t.roleKey],
    foreignColumns: [roles.organizationId, roles.id, roles.key],
  }),
]);

export const invitations = pgTable("invitations", {
  id: uuid().primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id),
  email: text().notNull(),
  roleId: uuid("role_id").notNull(),
  roleKey: text("role_key").notNull(),
  inviterId: uuid("inviter_id").notNull(),
  tokenHash: text("token_hash").notNull(),
  status: text().notNull().default("pending"),
  delivery: text().notNull().default("uncertain"),
  createdAt: at("created_at").notNull().defaultNow(),
  issuedAt: at("issued_at").notNull().defaultNow(),
  expiresAt: at("expires_at").notNull(),
  finishedAt: at("finished_at"),
}, (t) => [
  unique("invitations_token_hash_unique").on(t.tokenHash),
  uniqueIndex("invitations_outstanding_email_unique").on(t.organizationId, t.email).where(sql`${t.status} = 'pending'`),
  index("invitations_organization_id_idx").on(t.organizationId, t.id),
  foreignKey({
    name: "invitations_role_fk", columns: [t.organizationId, t.roleId, t.roleKey],
    foreignColumns: [roles.organizationId, roles.id, roles.key],
  }),
  foreignKey({
    name: "invitations_inviter_fk", columns: [t.organizationId, t.inviterId],
    foreignColumns: [memberships.organizationId, memberships.id],
  }),
  check("invitations_role_check", sql`${t.roleKey} IN ('operations_manager','warehouse_manager','procurement_manager','sales_employee','inventory_staff')`),
  check("invitations_email_check", sql`length(${t.email}) BETWEEN 3 AND 254 AND ${t.email} = lower(btrim(${t.email}))`),
  check("invitations_hash_check", sql`${t.tokenHash} ~ '^[0-9a-f]{64}$'`),
  check("invitations_delivery_check", sql`${t.delivery} IN ('uncertain','outbox_written','provider_accepted','failed')`),
  check("invitations_dates_check", sql`${t.createdAt} <= ${t.issuedAt} AND ${t.expiresAt} > ${t.issuedAt}
    AND (${t.finishedAt} IS NULL OR ${t.finishedAt} >= ${t.issuedAt})`),
  check("invitations_status_check", sql`(${t.status} = 'pending' AND ${t.finishedAt} IS NULL)
    OR (${t.status} IN ('revoked','accepted') AND ${t.finishedAt} IS NOT NULL)`),
]);

export const invitationBudgets = pgTable("invitation_budgets", {
  organizationId: uuid("organization_id").primaryKey().references(() => organizations.id),
  attempts: at("attempts").array().notNull(),
}, (t) => [
  check("invitation_budgets_attempts_check", sql`cardinality(${t.attempts}) BETWEEN 1 AND 20 AND array_position(${t.attempts}, NULL) IS NULL`),
]);
