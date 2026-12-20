import { Pool } from "pg";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { readPasswordFile, validateConnectionConfig, type DatabaseConfig } from "./config.js";
import * as schema from "./schema/index.js";
import { createReadinessCheck } from "./readiness.js";

export type Database = NodePgDatabase<typeof schema>;

export interface DatabaseClient {
  readonly db: Database;
  ready(): Promise<boolean>;
  /** The creator owns this client and must await close() during shutdown. */
  close(): Promise<void>;
}

export function createDatabaseClient(config: DatabaseConfig): DatabaseClient {
  const validated = validateConnectionConfig(config, "supplygrid_app");
  const pool = new Pool({
    host: validated.host,
    port: validated.port,
    database: validated.database,
    user: validated.user,
    password: readPasswordFile(validated.passwordFile),
    max: 10,
    min: 0,
    connectionTimeoutMillis: 5000,
    idleTimeoutMillis: 30000,
    statement_timeout: 10000,
    application_name: "supplygrid-api",
  });
  pool.on("error", () => {
    process.emitWarning("An idle database connection failed.", { code: "SUPPLYGRID_DB_IDLE_ERROR" });
  });
  const db: Database = drizzle(pool, { schema });
  let closing: Promise<void> | undefined;
  return Object.freeze({
    db,
    ready: createReadinessCheck(pool),
    close: () => (closing ??= pool.end()),
  });
}
