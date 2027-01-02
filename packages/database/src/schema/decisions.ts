
import { sql } from "drizzle-orm";
import { bigint, check, date, foreignKey, index, integer, jsonb, pgTable, primaryKey, text, timestamp, unique, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { forecastRuns } from "./intelligence.js";
import { jobExecutionRecords } from "./jobs.js";
import { memberships, organizations } from "./organizations.js";
import { productVariants } from "./products.js";
import { warehouses } from "./warehouses.js";

const scope = () => ({
  organizationId: uuid("organization_id").notNull().references(() => organizations.id),
  warehouseId: uuid("warehouse_id").notNull(),
  variantId: uuid("variant_id").notNull(),
});
const at = (name: string) => timestamp(name, { withTimezone: true });

export const decisionPolicies = pgTable("decision_policies", {
  ...scope(),
  revision: integer().notNull().default(1),
  changedBy: uuid("changed_by").notNull(),
  changedAt: at("changed_at").notNull().defaultNow(),
  data: jsonb().notNull(),
}, t => [
  primaryKey({ name: "decision_policy_key", columns: [t.organizationId,t.warehouseId,t.variantId] }),
  foreignKey({ name: "decision_policy_warehouse_fk", columns: [t.organizationId,t.warehouseId],
    foreignColumns: [warehouses.organizationId,warehouses.id] }),
  foreignKey({ name: "decision_policy_variant_fk", columns: [t.organizationId,t.variantId],
    foreignColumns: [productVariants.organizationId,productVariants.id] }),
  foreignKey({ name: "decision_policy_actor_fk", columns: [t.organizationId,t.changedBy],
    foreignColumns: [memberships.organizationId,memberships.id] }),
  check("decision_policy_fields", sql`${t.revision}>0 AND jsonb_typeof(${t.data})='object' AND octet_length(${t.data}::text)<=16384`),
]);

export const decisionRuns = pgTable("decision_runs", {
  ...scope(),
  id: uuid().primaryKey(),
  forecastId: uuid("forecast_id"),
  businessDate: date("business_date").notNull(),
  algorithmVersion: integer("algorithm_version").notNull(),
  inputHash: text("input_hash").notNull(),
  inputs: jsonb().notNull(),
  summary: jsonb().notNull(),
  createdAt: at("created_at").notNull().defaultNow(),
  expiresAt: at("expires_at").notNull(),
}, t => [
  unique("decision_run_scope_id").on(t.organizationId,t.warehouseId,t.variantId,t.id),
  index("decision_run_scope_time").on(t.organizationId,t.warehouseId,t.variantId,t.createdAt),
  foreignKey({ name: "decision_run_job_fk", columns: [t.organizationId,t.id],
    foreignColumns: [jobExecutionRecords.organizationId,jobExecutionRecords.id] }),
  foreignKey({ name: "decision_run_forecast_fk", columns: [t.organizationId,t.warehouseId,t.variantId,t.forecastId],
    foreignColumns: [forecastRuns.organizationId,forecastRuns.warehouseId,forecastRuns.variantId,forecastRuns.id] }),
  foreignKey({ name: "decision_run_warehouse_fk", columns: [t.organizationId,t.warehouseId],
    foreignColumns: [warehouses.organizationId,warehouses.id] }),
  foreignKey({ name: "decision_run_variant_fk", columns: [t.organizationId,t.variantId],
    foreignColumns: [productVariants.organizationId,productVariants.id] }),
  check("decision_run_fields", sql`${t.algorithmVersion}>0 AND ${t.inputHash} ~ '^[a-f0-9]{64}$' AND ${t.expiresAt}>${t.createdAt}
    AND jsonb_typeof(${t.inputs})='object' AND jsonb_typeof(${t.summary})='object'`),
]);

export const recommendations = pgTable("recommendations", {
  ...scope(),
  id: uuid().defaultRandom().primaryKey(),
  runId: uuid("run_id").notNull(),
  kind: text().notNull(),
  priority: integer().notNull(),
  sourceWarehouseId: uuid("source_warehouse_id"),
  data: jsonb().notNull(),
  financial: jsonb(),
  createdAt: at("created_at").notNull().defaultNow(),
  expiresAt: at("expires_at").notNull(),
  supersededAt: at("superseded_at"),
  reviewState: text("review_state").notNull().default("pending"),
  reviewVersion: integer("review_version").notNull().default(1),
  quantityOverride: bigint("quantity_override", { mode: "bigint" }),
  snoozedUntil: at("snoozed_until"),
}, t => [
  unique("recommendation_tenant_id").on(t.organizationId,t.id),
  uniqueIndex("recommendation_active_kind").on(t.organizationId,t.warehouseId,t.variantId,t.kind)
    .where(sql`${t.supersededAt} IS NULL`),
  index("recommendation_active_allocations").on(t.organizationId,t.variantId,t.sourceWarehouseId,t.expiresAt)
    .where(sql`${t.supersededAt} IS NULL AND ${t.sourceWarehouseId} IS NOT NULL`),
  index("recommendation_center_listing").on(t.organizationId,t.warehouseId,t.createdAt.desc(),t.id.desc()),
  foreignKey({ name: "recommendation_run_fk", columns: [t.organizationId,t.warehouseId,t.variantId,t.runId],
    foreignColumns: [decisionRuns.organizationId,decisionRuns.warehouseId,decisionRuns.variantId,decisionRuns.id] }),
  foreignKey({ name: "recommendation_source_fk", columns: [t.organizationId,t.sourceWarehouseId],
    foreignColumns: [warehouses.organizationId,warehouses.id] }),
  check("recommendation_fields", sql`${t.kind} IN ('stockout','replenishment','redistribution','expiry','overstock','supplier-comparison')
    AND ${t.priority} BETWEEN 1 AND 4 AND (${t.kind}='redistribution')=(${t.sourceWarehouseId} IS NOT NULL)
    AND ${t.expiresAt}>${t.createdAt} AND jsonb_typeof(${t.data})='object'
    AND (${t.financial} IS NULL OR jsonb_typeof(${t.financial})='object')`),
  check("recommendation_review_fields", sql`${t.reviewVersion} > 0
    AND ${t.reviewState} IN ('pending','approved','rejected','snoozed','executed')
    AND (${t.reviewState} = 'snoozed') = (${t.snoozedUntil} IS NOT NULL)
    AND (${t.snoozedUntil} IS NULL OR ${t.snoozedUntil} < ${t.expiresAt})
    AND (${t.quantityOverride} IS NULL OR (${t.quantityOverride} > 0 AND ${t.kind} IN ('replenishment','redistribution')))`),
]);
