import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseEnv } from "node:util";
import { defineConfig } from "drizzle-kit";
import { loadMigrationConfig, readPasswordFile } from "./src/config";

let fileEnvironment: Record<string, string | undefined> = {};
try {
  fileEnvironment = parseEnv(readFileSync(resolve(__dirname, ".env"), "utf8"));
} catch (error: unknown) {
  if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) {
    throw new Error("Migration environment file could not be loaded.");
  }
}
const config = loadMigrationConfig({ ...fileEnvironment, ...process.env });

export default defineConfig({
  dialect: "postgresql",
  schema: resolve(__dirname, "src/schema/index.ts").replaceAll("\\", "/"),
  out: resolve(__dirname, "migrations").replaceAll("\\", "/"),
  migrations: { schema: "drizzle", table: "__drizzle_migrations" },
  dbCredentials: {
    host: config.host,
    port: config.port,
    database: config.database,
    user: config.user,
    password: readPasswordFile(config.passwordFile),
  },
});
