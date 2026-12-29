import { Pool } from "pg";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { loadTestDatabaseConfig, readPasswordFile, validateConnectionConfig, type ConnectionConfig, type DatabaseConfig,
  type TestDatabaseConfig } from "./config.js";
import { assertLifecyclePasswordFile } from "./scripts/connection.js";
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
  return openDatabaseClient(validateConnectionConfig(config, "supplygrid_app"));
}

export function createTestDatabaseClient(config: TestDatabaseConfig, mode: string | undefined): DatabaseClient {
  const validated = loadTestDatabaseConfig({
    NODE_ENV: mode,
    TEST_DATABASE_HOST: config.host,
    TEST_DATABASE_PORT: String(config.port),
    TEST_DATABASE_NAME: config.database,
    TEST_DATABASE_USER: config.user,
    TEST_DATABASE_PASSWORD_FILE: config.passwordFile,
  });
  assertLifecyclePasswordFile(validated.passwordFile);
  return openDatabaseClient(validated);
}

export function createWorkerDatabaseClient(config: ConnectionConfig): DatabaseClient {
  const role = config.user === "supplygrid_test_worker" ? "supplygrid_test_worker" : "supplygrid_worker";
  return openDatabaseClient(validateConnectionConfig(config, role), 4, "supplygrid-worker");
}

function openDatabaseClient(validated: ConnectionConfig, max = 10, applicationName = "supplygrid-api"): DatabaseClient {
  const pool = new Pool({
    host: validated.host,
    port: validated.port,
    database: validated.database,
    user: validated.user,
    password: readPasswordFile(validated.passwordFile),
    max,
    min: 0,
    connectionTimeoutMillis: 5000,
    idleTimeoutMillis: 30000,
    statement_timeout: 10000,
    application_name: applicationName,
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
