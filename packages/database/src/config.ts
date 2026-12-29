import { openSync, readSync, closeSync, fstatSync } from "node:fs";
import { isAbsolute } from "node:path";
import { isIP } from "node:net";
import { TextDecoder } from "node:util";
import { lifecycleConfig } from "./scripts/target-guard.js";

type DatabaseRole = "supplygrid_app" | "supplygrid_migrator" | "supplygrid_test_runtime" | "supplygrid_worker" | "supplygrid_test_worker";
type Environment = Readonly<Record<string, string | undefined>>;

export interface ConnectionConfig {
  readonly host: string;
  readonly port: number;
  readonly database: string;
  readonly user: DatabaseRole;
  readonly passwordFile: string;
}

export type DatabaseConfig = ConnectionConfig & {
  readonly user: "supplygrid_app";
};

export type TestDatabaseConfig = ReturnType<typeof loadTestDatabaseConfig>;

export function loadTestDatabaseConfig(env: Environment) {
  const config = lifecycleConfig("test", env, true);
  if (config.user !== "supplygrid_test_runtime" || config.database !== "supplygrid_test") {
    throw new Error("Invalid test database identity.");
  }
  return Object.freeze({ ...config, user: config.user, database: config.database });
}

// Revalidate at the factory boundary, including JavaScript callers.
export function validateConnectionConfig<R extends DatabaseRole>(
  config: ConnectionConfig,
  role: R,
): ConnectionConfig & { readonly user: R } {
  const host = config?.host;
  if (
    typeof host !== "string" ||
    host.length > 253 ||
    !(isIP(host) || /^(?=.{1,253}$)[a-zA-Z0-9](?:[a-zA-Z0-9.-]*[a-zA-Z0-9])?$/.test(host))
  ) {
    throw new Error("Invalid database host.");
  }
  if (!Number.isInteger(config.port) || config.port < 1 || config.port > 65535) {
    throw new Error("Invalid database port.");
  }
  if (typeof config.database !== "string" || !/^[a-z_][a-z0-9_]{0,62}$/.test(config.database)) {
    throw new Error("Invalid database name.");
  }
  if (config.user !== role) {
    throw new Error("Invalid database role for this operation.");
  }
  const path = config.passwordFile;
  if (
    typeof path !== "string" ||
    !isAbsolute(path) ||
    /[\x00-\x1f\x7f]/.test(path) ||
    (process.platform === "win32" && !/^[a-zA-Z]:[\\/]/.test(path))
  ) {
    throw new Error("Database password file must have an absolute local path.");
  }
  return Object.freeze({ host, port: config.port, database: config.database, user: role, passwordFile: path });
}

function fromEnvironment(env: Environment, prefix: string, role: DatabaseRole): ConnectionConfig {
  const port = env[`${prefix}_PORT`];
  if (typeof port !== "string" || !/^[0-9]{1,5}$/.test(port)) {
    throw new Error("Invalid database port.");
  }
  return validateConnectionConfig({
    host: env[`${prefix}_HOST`] ?? "",
    port: Number(port),
    database: env[`${prefix}_NAME`] ?? "",
    user: env[`${prefix}_USER`] as DatabaseRole,
    passwordFile: env[`${prefix}_PASSWORD_FILE`] ?? "",
  }, role);
}

export function loadDatabaseConfig(env: Environment): DatabaseConfig {
  return validateConnectionConfig(fromEnvironment(env, "DATABASE", "supplygrid_app"), "supplygrid_app");
}

export function loadWorkerDatabaseConfig(env: Environment): ConnectionConfig {
  const test = env.NODE_ENV === "test";
  const config = fromEnvironment(env, "WORKER_DB", test ? "supplygrid_test_worker" : "supplygrid_worker");
  if (test && (config.host !== "127.0.0.1" || config.database !== "supplygrid_test")) {
    throw new Error("Invalid isolated worker database identity.");
  }
  return config;
}

export function loadMigrationConfig(env: Environment): ConnectionConfig {
  return fromEnvironment(env, "MIGRATION_DB", "supplygrid_migrator");
}

// Internal only: deliberately absent from the package export surface.
// Accept UTF-8 without BOM and at most one final LF or CRLF; reject controls.
export function readPasswordFile(path: string): string {
  let descriptor: number | undefined;
  const bytes = Buffer.alloc(4097);
  try {
    descriptor = openSync(path, "r");
    if (!fstatSync(descriptor).isFile()) throw new Error();
    let size = 0;
    while (size < bytes.length) {
      const count = readSync(descriptor, bytes, size, bytes.length - size, null);
      if (count === 0) break;
      size += count;
    }
    if (size === 0 || size > 4096) throw new Error();
    const decoded = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes.subarray(0, size));
    const password = decoded.replace(/\r?\n$/, "");
    if (!password || password.trim() !== password || /[\x00-\x1f\x7f\ufeff]/.test(password)) {
      throw new Error();
    }
    return password;
  } catch {
    throw new Error("Database credential file is unreadable or invalid.");
  } finally {
    bytes.fill(0);
    if (descriptor !== undefined) {
      try {
        closeSync(descriptor);
      } catch {
        throw new Error("Database credential file could not be closed.");
      }
    }
  }
}
