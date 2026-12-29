
import { sql } from "drizzle-orm";
import { check, date, foreignKey, index, integer, jsonb, pgTable, primaryKey, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";
import { fileAssets } from "./files.js";
import { jobExecutionRecords } from "./jobs.js";
import { organizations } from "./organizations.js";
import { productVariants } from "./products.js";
import { warehouses } from "./warehouses.js";
import { numeric } from "drizzle-orm/pg-core";

const organization = () => uuid("organization_id").notNull().references(() => organizations.id);
const warehouse = () => uuid("warehouse_id").notNull();
const variant = () => uuid("variant_id").notNull();
const now = (name: string) => timestamp(name, { withTimezone: true }).notNull().defaultNow();

export const demandDatasets = pgTable("demand_datasets", {
  organizationId: organization(),
  id: uuid().primaryKey(),
  assetId: uuid("asset_id").notNull(),
  warehouseId: warehouse(),
  source: text().notNull(),
  sha256: text().notNull(),
  synthetic: text().notNull(),
  rows: jsonb().notNull(),
  createdAt: now("created_at"),
  confirmedAt: timestamp("confirmed_at", { withTimezone: true }),
}, t => [
  unique("demand_dataset_tenant_id").on(t.organizationId, t.id),
  foreignKey({ name: "demand_dataset_job_fk", columns: [t.organizationId, t.id],
    foreignColumns: [jobExecutionRecords.organizationId, jobExecutionRecords.id] }),
  foreignKey({ name: "demand_dataset_file_fk", columns: [t.organizationId, t.assetId],
    foreignColumns: [fileAssets.organizationId, fileAssets.id] }),
  foreignKey({ name: "demand_dataset_warehouse_fk", columns: [t.organizationId, t.warehouseId],
    foreignColumns: [warehouses.organizationId, warehouses.id] }),
  check("demand_dataset_content", sql`length(${t.source}) BETWEEN 1 AND 120 AND ${t.sha256} ~ '^[a-f0-9]{64}$'
    AND ${t.synthetic} IN ('real','synthetic') AND jsonb_typeof(${t.rows})='array' AND jsonb_array_length(${t.rows}) BETWEEN 1 AND 3000`),
]);

export const importedDemand = pgTable("imported_demand", {
  organizationId: organization(),
  warehouseId: warehouse(),
  variantId: variant(),
  day: date().notNull(),
  sourceKind: text("source_kind").notNull(),
  datasetId: uuid("dataset_id").notNull(),
  quantity: numeric().notNull(),
}, t => [
  primaryKey({ name: "imported_demand_key", columns: [t.organizationId,t.warehouseId,t.variantId,t.day,t.sourceKind] }),
  foreignKey({ name: "imported_demand_dataset_fk", columns: [t.organizationId,t.datasetId],
    foreignColumns: [demandDatasets.organizationId,demandDatasets.id] }),
  foreignKey({ name: "imported_demand_variant_fk", columns: [t.organizationId,t.variantId],
    foreignColumns: [productVariants.organizationId,productVariants.id] }),
  foreignKey({ name: "imported_demand_warehouse_fk", columns: [t.organizationId,t.warehouseId],
    foreignColumns: [warehouses.organizationId,warehouses.id] }),
  check("imported_demand_content", sql`${t.sourceKind} IN ('real','synthetic') AND scale(${t.quantity})=0
    AND ${t.quantity} BETWEEN 0 AND 9007199254740991`),
]);

export const forecastRuns = pgTable("forecast_runs", {
  organizationId: organization(),
  id: uuid().primaryKey(),
  warehouseId: warehouse(),
  variantId: variant(),
  horizon: integer().notNull(),
  trainingEnd: date("training_end").notNull(),
  trainingStart: date("training_start"),
  version: integer().notNull(),
  status: text().notNull(),
  model: text(),
  quality: jsonb().notNull(),
  inputs: jsonb().notNull(),
  completedAt: now("completed_at"),
}, t => [
  unique("forecast_run_tenant_id").on(t.organizationId,t.id),
  unique("forecast_run_scope_id").on(t.organizationId,t.warehouseId,t.variantId,t.id),
  index("forecast_run_scope_time").on(t.organizationId,t.warehouseId,t.variantId,t.horizon,t.trainingEnd,t.completedAt),
  foreignKey({ name: "forecast_run_job_fk", columns: [t.organizationId,t.id],
    foreignColumns: [jobExecutionRecords.organizationId,jobExecutionRecords.id] }),
  foreignKey({ name: "forecast_run_variant_fk", columns: [t.organizationId,t.variantId],
    foreignColumns: [productVariants.organizationId,productVariants.id] }),
  foreignKey({ name: "forecast_run_warehouse_fk", columns: [t.organizationId,t.warehouseId],
    foreignColumns: [warehouses.organizationId,warehouses.id] }),
  check("forecast_run_content", sql`${t.horizon} IN (7,14,30) AND ${t.version}>0 AND ${t.status} IN ('succeeded','insufficient')
    AND (${t.status}='succeeded')=(${t.model} IS NOT NULL) AND ${t.trainingStart}<=${t.trainingEnd}
    AND jsonb_typeof(${t.quality})='object' AND jsonb_typeof(${t.inputs})='array'`),
]);

export const demandForecasts = pgTable("demand_forecasts", {
  organizationId: organization(),
  runId: uuid("run_id").notNull(),
  day: date().notNull(),
  expected: numeric().notNull(),
  lower: numeric(),
  upper: numeric(),
}, t => [
  primaryKey({ name: "demand_forecast_key", columns: [t.organizationId,t.runId,t.day] }),
  foreignKey({ name: "demand_forecast_run_fk", columns: [t.organizationId,t.runId],
    foreignColumns: [forecastRuns.organizationId,forecastRuns.id] }),
  check("demand_forecast_bounds", sql`${t.expected}>=0 AND ((${t.lower} IS NULL AND ${t.upper} IS NULL)
    OR (${t.lower}>=0 AND ${t.lower} IS NOT NULL AND ${t.upper} IS NOT NULL AND ${t.lower}<=${t.expected} AND ${t.upper}>=${t.expected}))`),
]);

export const forecastEvaluations = pgTable("forecast_evaluations", {
  organizationId: organization(),
  runId: uuid("run_id").notNull(),
  model: text().notNull(),
  evaluation: jsonb().notNull(),
}, t => [
  primaryKey({ name: "forecast_evaluation_key", columns: [t.organizationId,t.runId,t.model] }),
  foreignKey({ name: "forecast_evaluation_run_fk", columns: [t.organizationId,t.runId],
    foreignColumns: [forecastRuns.organizationId,forecastRuns.id] }),
  check("forecast_evaluation_content", sql`jsonb_typeof(${t.evaluation})='object'`),
]);
