import type { Client } from "pg";
import { targets, type Target } from "./target-guard.js";

// Reject unsafe defaults BEFORE Drizzle's nontransactional metadata creation.
// Schema-local defaults ADD to global grants, so inspect both scopes. Refuse
// incompatible grants instead of silently changing an administrator's policy.
export async function assertMigrationPrivileges(client: Pick<Client, "query">, target: Target): Promise<void> {
  const result = await client.query<{ safe: boolean }>(`SELECT NOT (
    EXISTS (SELECT FROM pg_default_acl d
      CROSS JOIN LATERAL aclexplode(d.defaclacl) a
      WHERE d.defaclrole = current_user::regrole AND d.defaclobjtype IN ('r','S','n')
        AND (d.defaclnamespace = 0 OR d.defaclnamespace IN
          (SELECT oid FROM pg_namespace WHERE nspname IN ('public','drizzle')))
        AND a.grantee <> d.defaclrole)
    OR EXISTS (SELECT FROM pg_namespace n
      CROSS JOIN LATERAL aclexplode(COALESCE(n.nspacl, acldefault('n',n.nspowner))) a
      WHERE n.nspname = 'drizzle' AND a.grantee <> n.nspowner)
    OR EXISTS (SELECT FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      CROSS JOIN LATERAL aclexplode(COALESCE(c.relacl,
        acldefault(CASE WHEN c.relkind = 'S' THEN 'S'::"char" ELSE 'r'::"char" END,c.relowner))) a
      WHERE (n.nspname = 'drizzle' OR (n.nspname = 'public' AND c.relname = 'foundation_metadata'))
        AND a.grantee <> c.relowner)
    OR EXISTS (SELECT FROM pg_roles WHERE rolname = $1
      AND (rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls))
    OR NOT EXISTS (SELECT FROM pg_roles WHERE rolname = $1)
    OR EXISTS (SELECT FROM pg_auth_members m JOIN pg_roles r ON r.oid IN (m.member,m.roleid)
      WHERE r.rolname = $1)
  ) AS safe`, [targets[target].runtime]);
  if (result.rows.length !== 1 || result.rows[0]?.safe !== true) {
    throw new Error("Unsafe migration privileges or defaults; owner review required.");
  }
}
