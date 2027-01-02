import { sql } from "drizzle-orm";
import { bigint, check, foreignKey, integer, pgTable, primaryKey, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";
import { recommendations } from "./decisions.js";
import { memberships } from "./organizations.js";
import { purchaseOrders } from "./procurement.js";
import { stockTransfers } from "./transfers.js";

export const recommendationActions = pgTable("recommendation_actions", {
  organizationId: uuid("organization_id").notNull(),
  recommendationId: uuid("recommendation_id").notNull(),
  version: integer().notNull(),
  actorId: uuid("actor_id").notNull(),
  action: text().notNull(),
  priorState: text("prior_state").notNull(),
  reason: text().notNull(),
  quantity: bigint({ mode: "bigint" }),
  snoozedUntil: timestamp("snoozed_until", { withTimezone: true }),
  requestId: text("request_id").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
}, t => [
  primaryKey({ name: "recommendation_action_version", columns: [t.organizationId,t.recommendationId,t.version] }),
  foreignKey({ name: "recommendation_action_recommendation_fk", columns: [t.organizationId,t.recommendationId],
    foreignColumns: [recommendations.organizationId,recommendations.id] }),
  foreignKey({ name: "recommendation_action_actor_fk", columns: [t.organizationId,t.actorId],
    foreignColumns: [memberships.organizationId,memberships.id] }),
  check("recommendation_action_fields", sql`${t.version}>1 AND ${t.action} IN ('approve','reject','modify','snooze','execute')
    AND ${t.priorState} IN ('pending','approved','snoozed')
    AND (${t.action}='modify')=(${t.quantity} IS NOT NULL) AND (${t.quantity} IS NULL OR ${t.quantity}>0)
    AND (${t.action}='snooze')=(${t.snoozedUntil} IS NOT NULL) AND length(${t.reason}) BETWEEN 1 AND 400
    AND length(${t.requestId}) BETWEEN 1 AND 128`),
]);

export const recommendationOutcomes = pgTable("recommendation_outcomes", {
  organizationId: uuid("organization_id").notNull(),
  recommendationId: uuid("recommendation_id").notNull(),
  version: integer().notNull(),
  purchaseOrderId: uuid("purchase_order_id"),
  transferId: uuid("transfer_id"),
  quantity: bigint({ mode: "bigint" }).notNull(),
  linkedAt: timestamp("linked_at", { withTimezone: true }).notNull(),
}, t => [
  primaryKey({ name: "recommendation_outcome_key", columns: [t.organizationId,t.recommendationId] }),
  foreignKey({ name: "recommendation_outcome_action_fk", columns: [t.organizationId,t.recommendationId,t.version],
    foreignColumns: [recommendationActions.organizationId,recommendationActions.recommendationId,recommendationActions.version] }),
  foreignKey({ name: "recommendation_outcome_purchase_fk", columns: [t.organizationId,t.purchaseOrderId],
    foreignColumns: [purchaseOrders.organizationId,purchaseOrders.id] }),
  foreignKey({ name: "recommendation_outcome_transfer_fk", columns: [t.organizationId,t.transferId],
    foreignColumns: [stockTransfers.organizationId,stockTransfers.id] }),
  unique("recommendation_outcome_purchase_key").on(t.organizationId,t.purchaseOrderId),
  unique("recommendation_outcome_transfer_key").on(t.organizationId,t.transferId),
  check("recommendation_outcome_fields", sql`num_nonnulls(${t.purchaseOrderId},${t.transferId})=1 AND ${t.quantity}>0`),
]);
