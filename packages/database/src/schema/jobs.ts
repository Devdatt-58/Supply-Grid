import { sql } from "drizzle-orm";
import { check, foreignKey, index, integer, jsonb, pgTable, primaryKey, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";
import { memberships, organizations } from "./organizations.js";
import { outboxEvents } from "./inventory.js";

const at = (name: string) => timestamp(name, { withTimezone: true });

export const jobExecutionRecords = pgTable("job_execution_records", {
  id: uuid().defaultRandom().primaryKey(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id),
  actorId: uuid("actor_id"),
  actorSession: text("actor_session"),
  type: text().notNull(),
  operationKey: text("operation_key").notNull(),
  requestId: text("request_id").notNull(),
  payloadVersion: integer("payload_version").default(1).notNull(),
  payload: jsonb().notNull(),
  state: text().default("pending").notNull(),
  progress: integer().default(0).notNull(),
  attempts: integer().default(0).notNull(),
  generation: integer().default(1).notNull(),
  availableAt: at("available_at").defaultNow().notNull(),
  queuedAt: at("queued_at"),
  publishToken: uuid("publish_token"),
  publishUntil: at("publish_until"),
  executionToken: uuid("execution_token"),
  executionUntil: at("execution_until"),
  result: jsonb(),
  error: text(),
  createdAt: at("created_at").defaultNow().notNull(),
  updatedAt: at("updated_at").defaultNow().notNull(),
}, (t) => [
  unique("job_execution_tenant_id").on(t.organizationId, t.id),
  unique("job_execution_operation").on(t.organizationId, t.type, t.operationKey).nullsNotDistinct(),
  foreignKey({ name: "job_execution_actor_fk", columns: [t.organizationId, t.actorId],
    foreignColumns: [memberships.organizationId, memberships.id] }),
  index("job_execution_pending").on(t.availableAt, t.id).where(sql`${t.state} IN ('pending','running')`),
  index("job_execution_actor_history").on(t.organizationId, t.actorId, t.id),
  check("job_execution_contract", sql`${t.type} ~ '^[a-z]+([.][a-z]+)+$' AND ${t.payloadVersion} BETWEEN 1 AND 32767
    AND ${t.generation} BETWEEN 1 AND 32767 AND ${t.attempts} BETWEEN 0 AND 5 AND ${t.progress} BETWEEN 0 AND 100
    AND length(${t.operationKey}) BETWEEN 1 AND 140 AND length(${t.requestId}) BETWEEN 1 AND 64
    AND jsonb_typeof(${t.payload}) = 'object' AND octet_length(${t.payload}::text) <= 16384
    AND (${t.result} IS NULL OR (jsonb_typeof(${t.result}) = 'object' AND octet_length(${t.result}::text) <= 16384))`),
  check("job_execution_state", sql`${t.state} IN ('pending','running','succeeded','failed')
    AND (${t.state} = 'running') = (${t.executionToken} IS NOT NULL AND ${t.executionUntil} IS NOT NULL)
    AND (${t.executionToken} IS NULL) = (${t.executionUntil} IS NULL)
    AND (${t.publishToken} IS NULL) = (${t.publishUntil} IS NULL)
    AND (${t.actorId} IS NULL) = (${t.actorSession} IS NULL)
    AND (${t.state} = 'succeeded') = (${t.result} IS NOT NULL)
    AND (${t.state} = 'failed') = (${t.error} IS NOT NULL)
    AND (${t.error} IS NULL OR ${t.error} IN ('authority_lost','invalid_input','resource_unavailable','retry_exhausted'))`),
]);

export const outboxRelayLeases = pgTable("outbox_relay_leases", {
  eventId: uuid("event_id").primaryKey(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id),
  jobId: uuid("job_id").notNull(),
  token: uuid(),
  availableAt: at("available_at").notNull(),
  acknowledgedAt: at("acknowledged_at"),
  attempts: integer().notNull().default(1),
},(t)=>[
  foreignKey({name:"outbox_relay_event_fk",columns:[t.organizationId,t.eventId],
    foreignColumns:[outboxEvents.organizationId,outboxEvents.eventId]}),
  foreignKey({name:"outbox_relay_job_fk",columns:[t.organizationId,t.jobId],
    foreignColumns:[jobExecutionRecords.organizationId,jobExecutionRecords.id]}),
  check("outbox_relay_state",sql`${t.attempts}>0 AND (${t.acknowledgedAt} IS NULL OR ${t.token} IS NULL)`),
]);

export const processedEvents = pgTable("processed_events", {
  consumerName: text("consumer_name").notNull(),
  eventId: uuid("event_id").notNull(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id),
  disposition: text().notNull(),
  processedAt: at("processed_at").defaultNow().notNull(),
},(t)=>[
  primaryKey({name:"processed_events_pkey",columns:[t.consumerName,t.eventId]}),
  foreignKey({name:"processed_event_source_fk",columns:[t.organizationId,t.eventId],
    foreignColumns:[outboxEvents.organizationId,outboxEvents.eventId]}),
  check("processed_event_contract",sql`${t.consumerName} ~ '^[a-z]+([.][a-z]+)+$' AND ${t.disposition} IN ('applied','stale')`),
]);

export const eventAggregateVersions = pgTable("event_aggregate_versions", {
  consumerName: text("consumer_name").notNull(),
  organizationId: uuid("organization_id").notNull().references(()=>organizations.id),
  aggregateType: text("aggregate_type").notNull(),
  aggregateId: uuid("aggregate_id").notNull(),
  version: integer().notNull(),
  eventId: uuid("event_id").notNull(),
},(t)=>[
  primaryKey({name:"event_aggregate_versions_pkey",columns:[t.consumerName,t.organizationId,t.aggregateType,t.aggregateId]}),
  foreignKey({name:"event_aggregate_source_fk",columns:[t.organizationId,t.eventId],
    foreignColumns:[outboxEvents.organizationId,outboxEvents.eventId]}),
  check("event_aggregate_version",sql`${t.version}>0`),
]);
