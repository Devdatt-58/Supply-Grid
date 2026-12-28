import assert from "node:assert/strict";
import type { Client } from "pg";
import { targets, type Target } from "./target-guard.js";

const tables = ["invitation_budgets", "invitations", "permissions", "role_permissions"];
export const employeeRelations = [...tables, "invitation_budgets_pkey", "invitations_pkey",
  "invitations_token_hash_unique", "invitations_outstanding_email_unique", "invitations_organization_id_idx",
  "permissions_pkey", "role_permissions_organization_id_role_id_permission_key_pk"];

const internal = {
  f04_defaults: "", f04_grants: "uuid, uuid", f04_invitation_view: "invitations",
  f04_owner: "uuid, text, text", f04_require: "uuid, text, text, boolean", f04_seed: "uuid",
  f04_seed_owner: "", f04_owner_changed: "",
};
const exposed = {
  f04_accept: "text, text, text", f04_access: "uuid, text", f04_catalog: "uuid, text, boolean",
  f04_change_member: "uuid, text, uuid, text[], text", f04_delivery: "uuid, text, uuid, text, text",
  f04_employee_audit: "uuid, text, uuid, uuid, integer", f04_invitations: "uuid, text, uuid, text, integer",
  f04_issue: "uuid, text, uuid, text, text, text, text", f04_members: "uuid, text, uuid, uuid, text, text, text, integer",
  f04_revoke: "uuid, text, uuid, text",
};

export async function reviewEmployeeCatalog(client: Client, target: Target, hasProducts = false, hasWarehouses = false, hasInventory = false) {
  const { runtime, helper } = targets[target];
  const policies = await client.query(`SELECT c.relname AS name, c.relrowsecurity AND c.relforcerowsecurity AS forced,
    p.polname AS policy, p.polcmd = '*' AND p.polpermissive AS all_commands, p.polroles = ARRAY[$2::regrole::oid] AS helper,
    pg_get_expr(p.polqual, c.oid) = 'true' AND pg_get_expr(p.polwithcheck, c.oid) = 'true' AS scoped
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace LEFT JOIN pg_policy p ON p.polrelid = c.oid
    WHERE n.nspname = 'public' AND c.relname = ANY($1::text[]) ORDER BY c.relname`, [tables, helper]);
  assert.deepEqual(policies.rows, tables.map((name) => ({ name, forced: true, policy: "f04_helper", all_commands: true, helper: true, scoped: true })));

  const grants = await client.query(`SELECT c.relname AS name, a.privilege_type AS privilege,
    a.grantee = $2::regrole AND NOT a.is_grantable AS helper
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace CROSS JOIN LATERAL aclexplode(c.relacl) a
    WHERE n.nspname = 'public' AND c.relname = ANY($1::text[]) AND a.grantee <> c.relowner
    ORDER BY name, privilege`, [tables, helper]);
  assert.deepEqual(grants.rows, tables.flatMap((name) => [
    "INSERT", "SELECT", ...(["invitations", "invitation_budgets"].includes(name) ? ["UPDATE"] : []),
  ].map((privilege) => ({ name, privilege, helper: true }))));
  const columns = await client.query(`SELECT a.attname FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public'
      AND c.relname = ANY($1::text[]) AND a.attacl IS NOT NULL`, [tables]);
  assert.equal(columns.rows.length, 0);
  const tenantGrants = await client.query(`SELECT t.relname AS relation, a.privilege_type AS privilege,
    a.grantee = $2::regrole AS helper, a.grantee = $3::regrole AS runtime, a.is_grantable AS grantable
    FROM pg_class t JOIN pg_namespace n ON n.oid = t.relnamespace CROSS JOIN LATERAL aclexplode(t.relacl) a
    WHERE n.nspname = 'public' AND t.relname = ANY($1::text[]) AND a.grantee <> t.relowner
    ORDER BY relation, privilege, helper`, [["audit_logs", "membership_roles", "memberships", "organizations", "roles"], helper, runtime]);
  const expectedTenantGrants = {
    audit_logs: ["INSERT", "SELECT"], membership_roles: ["DELETE", "INSERT", "SELECT"],
    memberships: ["INSERT", "SELECT"], organizations: ["INSERT", "SELECT"], roles: ["INSERT", "SELECT"],
  };
  assert.deepEqual(tenantGrants.rows, Object.entries(expectedTenantGrants).flatMap(([relation, privileges]) =>
    privileges.flatMap((privilege) => [
      ...(relation !== "audit_logs" && privilege === "SELECT" ? [{ relation, privilege, helper: false, runtime: true, grantable: false }] : []),
      { relation, privilege, helper: true, runtime: false, grantable: false },
    ])));

  const protectedColumns = await client.query(`SELECT t.relname AS relation, c.attname AS column_name, a.privilege_type AS privilege,
    a.grantee = $2::regrole AND NOT a.is_grantable AS helper
    FROM pg_class t JOIN pg_namespace n ON n.oid = t.relnamespace JOIN pg_attribute c ON c.attrelid = t.oid
    CROSS JOIN LATERAL aclexplode(c.attacl) a
    WHERE n.nspname = 'public' AND t.relname = ANY($1::text[]) ORDER BY relation, column_name, privilege`,
  [["accounts", "audit_logs", "auth_rate_limits", "membership_roles", "memberships", "organizations", "roles",
    "idempotency_keys", "sessions", "users", "verifications"], helper]);
  const expectedUpdates = {
    idempotency_keys: ["created_at", "expires_at", "organization_id", "request_hash"],
    membership_roles: ["membership_id"],
    memberships: ["status", "updated_at"],
    organizations: ["archived_at", ...(hasProducts ? ["catalog_completed_at", "catalog_currency_locked"] : []),
      "currency", "employees_completed_at", "name", ...(hasInventory ? ["opening_stock_completed_at"] : []),
      "owner_membership_id", "status", "timezone", "updated_at",
      ...(hasWarehouses ? ["warehouse_completed_at"] : [])],
  };
  assert.deepEqual(protectedColumns.rows, [
    ...Object.entries(expectedUpdates).flatMap(([relation, columns]) =>
      columns.map((column_name) => ({ relation, column_name, privilege: "UPDATE", helper: true }))),
    ...["expires_at", "id"].map((column_name) => ({ relation: "sessions", column_name, privilege: "SELECT", helper: true })),
    ...(hasInventory ? [{ relation: "sessions", column_name: "updated_at", privilege: "UPDATE", helper: true }] : []),
    { relation: "sessions", column_name: "user_id", privilege: "SELECT", helper: true },
    ...["email", "email_verified", "id", "name"].map((column_name) => ({ relation: "users", column_name, privilege: "SELECT", helper: true })),
    { relation: "users", column_name: "updated_at", privilege: "UPDATE", helper: true },
  ]);

  const routines = await client.query(`SELECT p.proname AS name, replace(oidvectortypes(p.proargtypes), 'public.', '') AS args,
    p.prosecdef AS definer, p.proowner = $2::regrole AS owner, proconfig = ARRAY['search_path=pg_catalog, pg_temp'] AS path,
    has_function_privilege($1, p.oid, 'EXECUTE') AS runtime,
    EXISTS (SELECT FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
      WHERE a.grantee <> p.proowner AND (a.grantee <> $1::regrole OR a.is_grantable)) AS unexpected
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND left(p.proname, 4) = 'f04_' ORDER BY p.proname`, [runtime, helper]);
  assert.deepEqual(routines.rows, Object.entries({ ...internal, ...exposed }).sort(([a], [b]) => a.localeCompare(b, "en"))
    .map(([name, args]) => ({
      name, args, definer: Object.hasOwn(exposed, name) || ["f04_seed_owner", "f04_owner_changed"].includes(name),
      owner: true, path: true, runtime: Object.hasOwn(exposed, name), unexpected: false,
    })));

  const triggers = await client.query(`SELECT t.tgname AS name, c.relname AS relation, p.proname AS procedure, t.tgenabled AS enabled,
    t.tgtype::integer AS event, t.tgqual IS NOT NULL AS conditional
    FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid JOIN pg_proc p ON p.oid = t.tgfoid
    JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND NOT t.tgisinternal AND left(t.tgname,4) = 'f04_'
    ORDER BY t.tgname`);
  assert.deepEqual(triggers.rows, [
    { name: "f04_revoke_on_owner_change", relation: "organizations", procedure: "f04_owner_changed", enabled: "O", event: 17, conditional: true },
    { name: "f04_seed_owner_roles", relation: "roles", procedure: "f04_seed_owner", enabled: "O", event: 5, conditional: true },
  ]);
  const references = await client.query<{ name: string; definition: string }>(`SELECT conname AS name,
    replace(pg_get_constraintdef(c.oid), 'public.', '') AS definition FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid JOIN pg_namespace n ON n.oid = t.relnamespace
    WHERE n.nspname = 'public' AND t.relname = ANY($1::text[]) AND c.contype = 'f' AND c.convalidated
    ORDER BY conname`, [tables]);
  assert.deepEqual(references.rows, [
    { name: "invitation_budgets_organization_id_organizations_id_fk", definition: "FOREIGN KEY (organization_id) REFERENCES organizations(id)" },
    { name: "invitations_inviter_fk", definition: "FOREIGN KEY (organization_id, inviter_id) REFERENCES memberships(organization_id, id)" },
    { name: "invitations_organization_id_organizations_id_fk", definition: "FOREIGN KEY (organization_id) REFERENCES organizations(id)" },
    { name: "invitations_role_fk", definition: "FOREIGN KEY (organization_id, role_id, role_key) REFERENCES roles(organization_id, id, key)" },
    { name: "role_permissions_permission_key_permissions_key_fk", definition: "FOREIGN KEY (permission_key) REFERENCES permissions(key)" },
    { name: "role_permissions_role_fk", definition: "FOREIGN KEY (organization_id, role_id, role_key) REFERENCES roles(organization_id, id, key)" },
  ]);
}
