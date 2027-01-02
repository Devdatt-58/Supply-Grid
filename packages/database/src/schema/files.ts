import {sql} from "drizzle-orm";
import {boolean,check,foreignKey,index,integer,jsonb,pgTable,text,timestamp,unique,uuid} from "drizzle-orm/pg-core";
import {jobExecutionRecords} from "./jobs.js";
import {memberships,organizations} from "./organizations.js";

const at=(name:string)=>timestamp(name,{withTimezone:true});

export const fileAssets=pgTable("file_assets",{
  id:uuid().defaultRandom().primaryKey(),
  organizationId:uuid("organization_id").notNull().references(()=>organizations.id),
  ownerId:uuid("owner_id").notNull(),
  jobId:uuid("job_id"),
  key:text().notNull().unique("file_asset_storage_key"),
  name:text().notNull(),
  purpose:text().notNull(),
  contentType:text("content_type").notNull().default("text/csv"),
  bytes:integer().notNull(),
  sha256:text().notNull(),
  sensitiveCost:boolean("sensitive_cost").notNull().default(false),
  sensitivePrice:boolean("sensitive_price").notNull().default(false),
  state:text().notNull().default("pending"),
  createdAt:at("created_at").notNull().defaultNow(),
  expiresAt:at("expires_at").notNull(),
  deletedAt:at("deleted_at"),
  reportContent:text("report_content"),
  reportMetadata:jsonb("report_metadata"),
},(t)=>[
  unique("file_asset_tenant_id").on(t.organizationId,t.id),
  unique("file_asset_job_purpose").on(t.organizationId,t.jobId,t.purpose),
  foreignKey({name:"file_asset_owner_fk",columns:[t.organizationId,t.ownerId],foreignColumns:[memberships.organizationId,memberships.id]}),
  foreignKey({name:"file_asset_job_fk",columns:[t.organizationId,t.jobId],foreignColumns:[jobExecutionRecords.organizationId,jobExecutionRecords.id]}),
  index("file_asset_expiry").on(t.expiresAt,t.id).where(sql`${t.deletedAt} IS NULL`),
  index("file_asset_owner").on(t.organizationId,t.ownerId,t.id),
  check("file_asset_contract",sql`${t.purpose} IN ('catalog-import','catalog-export','import-report','analytics-export') AND ${t.contentType}='text/csv'
    AND ${t.bytes} BETWEEN 1 AND 8388608 AND ${t.sha256} ~ '^[a-f0-9]{64}$' AND length(${t.name}) BETWEEN 1 AND 120
    AND ${t.key}=concat(${t.organizationId}::text,'/',${t.id}::text)
    AND (${t.purpose}='catalog-import')=(${t.jobId} IS NULL) AND ${t.expiresAt}>${t.createdAt}
    AND (NOT (${t.sensitiveCost} OR ${t.sensitivePrice}) OR ${t.purpose} IN ('catalog-export','analytics-export'))`),
  check("file_asset_states",sql`${t.state} IN ('pending','ready','expired') AND (${t.deletedAt} IS NULL OR ${t.state}='expired')`),
  check("file_asset_report_snapshot",sql`(${t.reportContent} IS NULL OR (${t.purpose}='analytics-export' AND octet_length(${t.reportContent})=${t.bytes}))
    AND (${t.reportMetadata} IS NULL OR (${t.purpose}='analytics-export' AND jsonb_typeof(${t.reportMetadata})='object'
      AND octet_length(${t.reportMetadata}::text)<=2048))`),
]);
