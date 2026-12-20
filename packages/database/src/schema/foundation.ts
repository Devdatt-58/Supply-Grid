import { sql } from "drizzle-orm";
import { check, pgTable, text, timestamp } from "drizzle-orm/pg-core";

// Infrastructure fixtures only; not an application configuration store.
export const foundationMetadata = pgTable("foundation_metadata", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [check("foundation_metadata_key_nonempty", sql`length(${table.key}) > 0`)]);

export type FoundationMetadata = typeof foundationMetadata.$inferSelect;
export type NewFoundationMetadata = typeof foundationMetadata.$inferInsert;
