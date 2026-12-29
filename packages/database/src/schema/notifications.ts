import {sql} from "drizzle-orm";
import {boolean,check,foreignKey,index,pgTable,primaryKey,text,timestamp,unique,uuid} from "drizzle-orm/pg-core";
import {memberships,organizations} from "./organizations.js";
import {warehouses} from "./warehouses.js";
import {outboxEvents} from "./inventory.js";
import {jobExecutionRecords} from "./jobs.js";

const at=(name:string)=>timestamp(name,{withTimezone:true});

export const notifications=pgTable("notifications",{
  id:uuid().defaultRandom().primaryKey(),
  organizationId:uuid("organization_id").notNull().references(()=>organizations.id),
  recipientId:uuid("recipient_id").notNull(),
  warehouseId:uuid("warehouse_id").notNull(),
  eventId:uuid("event_id"),
  type:text().notNull(),
  resource:text().notNull(),
  resourceId:uuid("resource_id").notNull(),
  dedupKey:text("dedup_key").notNull(),
  inApp:boolean("in_app").notNull(),
  createdAt:at("created_at").notNull().defaultNow(),
  readAt:at("read_at"),
},(t)=>[
  unique("notification_tenant_id").on(t.organizationId,t.id),
  unique("notification_logical_alert").on(t.organizationId,t.recipientId,t.type,t.dedupKey),
  foreignKey({name:"notification_recipient_fk",columns:[t.organizationId,t.recipientId],foreignColumns:[memberships.organizationId,memberships.id]}),
  foreignKey({name:"notification_warehouse_fk",columns:[t.organizationId,t.warehouseId],foreignColumns:[warehouses.organizationId,warehouses.id]}),
  foreignKey({name:"notification_event_fk",columns:[t.organizationId,t.eventId],foreignColumns:[outboxEvents.organizationId,outboxEvents.eventId]}),
  index("notification_inbox").on(t.organizationId,t.recipientId,t.createdAt.desc(),t.id.desc()).where(sql`${t.inApp}`),
  index("notification_unread").on(t.organizationId,t.recipientId).where(sql`${t.inApp} AND ${t.readAt} IS NULL`),
  check("notification_identity",sql`${t.type} ~ '^[a-z]+[.][a-z]+$' AND length(${t.dedupKey}) BETWEEN 1 AND 160
    AND ${t.resource} IN ('inventory','purchase','sales','transfer','recommendation')
    AND (${t.readAt} IS NULL OR (${t.inApp} AND ${t.readAt}>=${t.createdAt}))`),
]);

export const notificationPreferences=pgTable("notification_preferences",{
  organizationId:uuid("organization_id").notNull().references(()=>organizations.id),
  memberId:uuid("member_id").notNull(),
  type:text().notNull(),
  channel:text().notNull(),
  enabled:boolean().notNull(),
  updatedAt:at("updated_at").notNull().defaultNow(),
},(t)=>[
  primaryKey({name:"notification_preferences_pkey",columns:[t.organizationId,t.memberId,t.type,t.channel]}),
  foreignKey({name:"notification_preferences_member_fk",columns:[t.organizationId,t.memberId],foreignColumns:[memberships.organizationId,memberships.id]}),
  check("notification_preferences_identity",sql`${t.channel} IN ('in-app','email') AND ${t.type} ~ '^[a-z]+[.][a-z]+$'`),
]);

export const notificationEmailIntents=pgTable("notification_email_intents",{
  notificationId:uuid("notification_id").primaryKey(),
  organizationId:uuid("organization_id").notNull().references(()=>organizations.id),
  jobId:uuid("job_id").notNull(),
  state:text().notNull().default("pending"),
  createdAt:at("created_at").defaultNow().notNull(),
  settledAt:at("settled_at"),
},(t)=>[
  unique("notification_email_job").on(t.organizationId,t.jobId),
  foreignKey({name:"notification_email_notice_fk",columns:[t.organizationId,t.notificationId],foreignColumns:[notifications.organizationId,notifications.id]}),
  foreignKey({name:"notification_email_job_fk",columns:[t.organizationId,t.jobId],foreignColumns:[jobExecutionRecords.organizationId,jobExecutionRecords.id]}),
  check("notification_email_status",sql`${t.state} IN ('pending','accepted','suppressed','failed') AND (${t.state}='pending')=(${t.settledAt} IS NULL)`),
]);
