import { isAbsolute, relative, resolve } from "node:path";
import type { Client } from "pg";

export type Target = "development" | "test";
export type Operation = "migrate" | "seed" | "reset";
export interface Options {
  target: Target;
  dryRun: boolean;
  confirm?: string;
  allowDevelopmentReset: boolean;
}
export const targets = Object.freeze({
  development: Object.freeze({ database: "supplygrid_dev", migrator: "supplygrid_migrator", runtime: "supplygrid_app", helper: "supplygrid_tenant_bootstrap", prefix: "MIGRATION_DB" }),
  test: Object.freeze({ database: "supplygrid_test", migrator: "supplygrid_test_migrator", runtime: "supplygrid_test_runtime", helper: "supplygrid_test_tenant_bootstrap", prefix: "TEST_MIGRATION_DB" }),
});
export const repositoryRoot = resolve(__dirname, "../../../..");
export function marker(target: Target): string { return `supplygrid:F01.08:local:${target}`; }

export function parseOptions(args: readonly string[], operation: Operation): Options {
  const values = new Map<string, string>();
  for (const arg of args) {
    const match = /^--(target|confirm)=(.+)$/.exec(arg);
    const key = match?.[1] ?? (arg === "--dry-run" ? "dry-run" : arg === "--allow-development-reset" ? "allow-development-reset" : "");
    if (!key || values.has(key)) throw new Error("Invalid or duplicate lifecycle argument.");
    values.set(key, match?.[2] ?? "true");
  }
  const target = values.get("target");
  if (target !== "development" && target !== "test") throw new Error("An explicit local target is required.");
  if (operation !== "reset" && values.size !== 1) throw new Error("Unexpected lifecycle argument.");
  const options: Options = { target, dryRun: values.has("dry-run"), allowDevelopmentReset: values.has("allow-development-reset") };
  const confirm = values.get("confirm");
  if (confirm !== undefined) options.confirm = confirm;
  if (operation === "reset") assertReset(options);
  return options;
}

export function assertReset(options: Options): void {
  if (options.target !== "development" && options.target !== "test") throw new Error("Invalid local target.");
  if (!options.dryRun && (options.confirm !== targets[options.target].database ||
    (options.target === "development" && !options.allowDevelopmentReset))) {
    throw new Error("Target-specific reset confirmation is required.");
  }
}

export function lifecycleConfig(target: Target, env: Readonly<Record<string, string | undefined>>, runtime = false) {
  if (target !== "development" && target !== "test") throw new Error("Invalid local target.");
  const expected = targets[target];
  const prefix = runtime ? (target === "test" ? "TEST_DATABASE" : "DATABASE") : expected.prefix;
  const allowed = new Set(["HOST", "PORT", "NAME", "USER", "PASSWORD_FILE"].map((key) => `${prefix}_${key}`));
  for (const key of Object.keys(env)) {
    if (/^(?:PG|DATABASE|MIGRATION_DB|TEST_DATABASE|TEST_MIGRATION_DB)/i.test(key) && !allowed.has(key)) {
      throw new Error("Conflicting database configuration.");
    }
  }
  if (env.NODE_ENV !== target) throw new Error("NODE_ENV must match the explicit local target.");
  const user = runtime ? expected.runtime : expected.migrator;
  if (env[`${prefix}_HOST`] !== "127.0.0.1" || env[`${prefix}_PORT`] !== "5432" ||
    env[`${prefix}_NAME`] !== expected.database || env[`${prefix}_USER`] !== user) {
    throw new Error("Local database configuration does not match the allowlist.");
  }
  const passwordFile = env[`${prefix}_PASSWORD_FILE`];
  if (!passwordFile || !isAbsolute(passwordFile) || /[\x00-\x1f\x7f]/.test(passwordFile) ||
    (process.platform === "win32" && !/^[A-Za-z]:[\\/]/.test(passwordFile))) {
    throw new Error("An absolute local credential path is required.");
  }
  const pathFromRoot = relative(repositoryRoot, resolve(passwordFile));
  if (!pathFromRoot || (!pathFromRoot.startsWith(`..\\`) && !pathFromRoot.startsWith("../") && !isAbsolute(pathFromRoot))) {
    throw new Error("Credentials must be outside the repository.");
  }
  return { host: "127.0.0.1", port: 5432, database: expected.database, user, passwordFile } as const;
}

export async function assertIdentity(client: Pick<Client, "query">, target: Target, runtime = false): Promise<void> {
  const expected = targets[target];
  const result = await client.query<{
    database: string; role: string; session: string; marker: string | null;
    database_owner: string; schema_owner: string; safe_role: boolean; memberships: boolean;
  }>(`SELECT current_database() AS database, current_user AS role, session_user AS session,
    shobj_description(d.oid, 'pg_database') AS marker,
    pg_get_userbyid(d.datdba) AS database_owner,
    (SELECT pg_get_userbyid(nspowner) FROM pg_namespace WHERE nspname = 'public') AS schema_owner,
    (r.rolcanlogin AND NOT (r.rolsuper OR r.rolcreatedb OR r.rolcreaterole OR r.rolreplication OR r.rolbypassrls)) AS safe_role,
    EXISTS(SELECT FROM pg_auth_members a JOIN pg_roles g ON g.oid = a.roleid
      WHERE (a.member = r.oid OR a.roleid = r.oid)
        AND NOT (r.rolname = $1 AND a.member = r.oid AND g.rolname = $2
          AND a.set_option AND NOT (a.inherit_option OR a.admin_option OR g.rolcanlogin OR g.rolsuper
            OR g.rolbypassrls OR g.rolcreaterole OR g.rolcreatedb OR g.rolreplication))) AS memberships
    FROM pg_database d JOIN pg_roles r ON r.rolname = current_user WHERE d.datname = current_database()`,
  [expected.migrator, expected.helper]);
  const row = result.rows[0];
  const role = runtime ? expected.runtime : expected.migrator;
  if (result.rows.length !== 1 || !row || row.database !== expected.database || row.role !== role || row.session !== role ||
    row.marker !== marker(target) || row.database_owner !== expected.migrator || row.schema_owner !== expected.migrator ||
    row.safe_role !== true || row.memberships !== false) throw new Error("Connected local database identity could not be established.");
}
