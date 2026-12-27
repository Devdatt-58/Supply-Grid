import assert from "node:assert/strict";
import type { Client } from "pg";
import { targets, type Target } from "./target-guard.js";

const tables = ["brands", "categories", "units_of_measure"];
export const catalogRelations = [...tables, ...tables.flatMap((table) => [
  `${table}_pkey`, `${table}_tenant_id`, `${table}_tenant_code`,
]), "brands_tenant_name", "categories_sibling_name", "categories_active_children_idx"];

export const catalogMasterRoutines = ["f05_list_masters", "f05_write_master"];

type CatalogKey = [name: string, fields: string, nullsNotDistinct?: true];

export async function reviewCatalogKeys(client: Client, relations: string[], keys: CatalogKey[]) {
  const actual = await client.query(`SELECT k.conname AS name, k.contype::text AS kind,
      (SELECT string_agg(a.attname, ',' ORDER BY fields.position)
       FROM unnest(k.conkey) WITH ORDINALITY fields(number, position)
       JOIN pg_attribute a ON a.attrelid = k.conrelid AND a.attnum = fields.number) AS fields,
      i.indnullsnotdistinct AS nulls_not_distinct,
      k.convalidated AND NOT k.condeferrable AND i.indisunique AND i.indisready AND i.indisvalid AS enforced
    FROM pg_constraint k JOIN pg_class c ON c.oid = k.conrelid JOIN pg_namespace n ON n.oid = c.relnamespace
    JOIN pg_index i ON i.indexrelid = k.conindid
    WHERE n.nspname = 'public' AND c.relname = ANY($1::text[]) AND k.contype IN ('p', 'u')
    ORDER BY k.conname COLLATE "C"`, [relations]);
  const expected = keys.map(([name, fields, nullsNotDistinct]) => ({ name, kind: name.endsWith("_pkey") ? "p" : "u", fields,
    nulls_not_distinct: nullsNotDistinct ?? false, enforced: true }));
  expected.sort((left, right) => left.name < right.name ? -1 : 1);
  assert.deepEqual(actual.rows, expected, "Catalog primary and unique keys must match the reviewed schema");
}

export async function reviewCatalogMasters(client: Client, target: Target) {
  const { helper, runtime } = targets[target];
  await reviewCatalogKeys(client, tables, [
    ...tables.flatMap((table): CatalogKey[] => [[`${table}_pkey`, "id"], [`${table}_tenant_id`, "organization_id,id"],
      [`${table}_tenant_code`, "organization_id,code"]]),
    ["brands_tenant_name", "organization_id,name_key"], ["categories_sibling_name", "organization_id,parent_id,name_key", true],
  ]);
  const predicate = "(organization_id = (NULLIF(current_setting('app.organization_id'::text, true), ''::text))::uuid)";
  const policies = await client.query(`SELECT c.relname AS name, c.relrowsecurity AND c.relforcerowsecurity AS forced,
      p.polname AS policy, p.polcmd = '*' AND p.polpermissive AND p.polroles = ARRAY[$2::regrole::oid] AS helper,
      pg_get_expr(p.polqual, c.oid) AS predicate, pg_get_expr(p.polwithcheck, c.oid) AS check_expression
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace LEFT JOIN pg_policy p ON p.polrelid = c.oid
    WHERE n.nspname = 'public' AND c.relname = ANY($1::text[]) ORDER BY c.relname`, [tables, helper]);
  assert.deepEqual(policies.rows, tables.map((name) => ({
    name, forced: true, policy: "f05_catalog_tenant", helper: true, predicate, check_expression: predicate,
  })));

  const grants = await client.query(`SELECT c.relname AS name, a.privilege_type AS privilege,
      a.grantee = $2::regrole AND NOT a.is_grantable AS helper
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace CROSS JOIN LATERAL aclexplode(c.relacl) a
    WHERE n.nspname = 'public' AND c.relname = ANY($1::text[]) AND a.grantee <> c.relowner ORDER BY name, privilege`, [tables, helper]);
  assert.deepEqual(grants.rows, tables.flatMap((name) => ["INSERT", "SELECT", "UPDATE"].map((privilege) => ({ name, privilege, helper: true }))));
  const columns = await client.query(`SELECT a.attname FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public'
      AND c.relname = ANY($1::text[]) AND a.attacl IS NOT NULL`, [tables]);
  assert.equal(columns.rows.length, 0);

  const routines = await client.query(`SELECT p.proname AS name, oidvectortypes(p.proargtypes) AS args,
      p.prosecdef AND p.proowner = $2::regrole AND proconfig = ARRAY['search_path=pg_catalog, pg_temp'] AS protected,
      has_function_privilege($1, p.oid, 'EXECUTE') AS runtime,
      EXISTS (SELECT FROM aclexplode(coalesce(p.proacl, acldefault('f',p.proowner))) a
        WHERE a.grantee <> p.proowner AND (a.grantee <> $1::regrole OR a.is_grantable)) AS unexpected
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname = ANY($3::text[]) ORDER BY p.proname`, [runtime, helper, catalogMasterRoutines]);
  assert.deepEqual(routines.rows, [
    { name: "f05_list_masters", args: "uuid, text, text, uuid, text, boolean", protected: true, runtime: true, unexpected: false },
    { name: "f05_write_master", args: "uuid, text, text, uuid, integer, jsonb, text", protected: true, runtime: true, unexpected: false },
  ]);

  const references = await client.query(`SELECT conname AS name, replace(pg_get_constraintdef(c.oid), 'public.', '') AS definition
    FROM pg_constraint c JOIN pg_class t ON t.oid = c.conrelid JOIN pg_namespace n ON n.oid = t.relnamespace
    WHERE n.nspname = 'public' AND t.relname = ANY($1::text[]) AND c.contype = 'f' AND c.convalidated ORDER BY conname`, [tables]);
  assert.deepEqual(references.rows, [
    { name: "brands_organization_id_organizations_id_fk", definition: "FOREIGN KEY (organization_id) REFERENCES organizations(id)" },
    { name: "categories_organization_id_organizations_id_fk", definition: "FOREIGN KEY (organization_id) REFERENCES organizations(id)" },
    { name: "categories_tenant_parent_fk", definition: "FOREIGN KEY (organization_id, parent_id) REFERENCES categories(organization_id, id)" },
    { name: "units_of_measure_organization_id_organizations_id_fk", definition: "FOREIGN KEY (organization_id) REFERENCES organizations(id)" },
  ]);
}
