import assert from "node:assert/strict";
import type { Client } from "pg";
import { reviewCatalogKeys } from "./catalog-review.js";
import { targets, type Target } from "./target-guard.js";

const tableGrants = {
  catalog_imports: ["DELETE", "INSERT", "SELECT", "UPDATE"], product_barcodes: ["INSERT", "SELECT"],
  product_variants: ["INSERT", "SELECT", "UPDATE"], products: ["INSERT", "SELECT", "UPDATE"],
};
const tables = Object.keys(tableGrants);
export const productRelations = [...tables, ...tables.map((table) => `${table}_pkey`), "catalog_imports_expiry_idx",
  "product_barcodes_owner", "product_variants_product_id", "product_variants_sku", "product_variants_tenant_id",
  "product_variants_unit_idx", "products_active_brand_idx", "products_active_category_idx", "products_creation_key", "products_tenant_id"];
export const productRoutines = ["f05_import", "f05_list_products", "f05_product_command", "f05_read_product"];
const internal = ["f05_create_pair", "f05_gtin", "f05_has", "f05_prepare_import", "f05_product_refs", "f05_protect_currency",
  "f05_protect_master", "f05_put_variant", "f05_variant_view"];

export async function reviewCatalogProducts(client: Client, target: Target) {
  const { helper, runtime } = targets[target];
  await reviewCatalogKeys(client, tables, [
    ["catalog_imports_pkey", "id"], ["product_barcodes_pkey", "organization_id,code"],
    ["product_barcodes_owner", "organization_id,code,variant_id"], ["product_variants_pkey", "id"],
    ["product_variants_product_id", "organization_id,product_id,id"], ["product_variants_sku", "organization_id,sku"],
    ["product_variants_tenant_id", "organization_id,id"], ["products_pkey", "id"], ["products_tenant_id", "organization_id,id"],
    ["products_creation_key", "organization_id,creation_actor,creation_key"],
  ]);
  const predicate = "(organization_id = (NULLIF(current_setting('app.organization_id'::text, true), ''::text))::uuid)";
  const policies = await client.query(`SELECT c.relname AS name, c.relrowsecurity AND c.relforcerowsecurity AND p.polpermissive
    AND p.polroles = ARRAY[$2::regrole::oid] AND p.polcmd = '*' AND p.polname = 'f05_catalog_tenant'
    AND pg_get_expr(p.polqual,c.oid) = $3 AND pg_get_expr(p.polwithcheck,c.oid) = $3 AS safe
    FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace LEFT JOIN pg_policy p ON p.polrelid=c.oid
    WHERE n.nspname='public' AND c.relname=ANY($1::text[]) ORDER BY c.relname`, [tables, helper, predicate]);
  assert.deepEqual(policies.rows, tables.map((name) => ({ name, safe: true })));
  const acl = await client.query(`SELECT c.relname AS name,a.privilege_type AS privilege,
    a.grantee=$2::regrole AND NOT a.is_grantable AS safe FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    CROSS JOIN LATERAL aclexplode(c.relacl) a WHERE n.nspname='public' AND c.relname=ANY($1::text[]) AND a.grantee<>c.relowner
    ORDER BY name,privilege`, [tables, helper]);
  assert.deepEqual(acl.rows, Object.entries(tableGrants).flatMap(([name, grants]) => grants.map((privilege) => ({ name, privilege, safe: true }))));
  const columns = await client.query(`SELECT a.attname FROM pg_attribute a JOIN pg_class c ON c.oid=a.attrelid
    JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relname=ANY($1::text[]) AND a.attacl IS NOT NULL`, [tables]);
  assert.equal(columns.rowCount, 0);
  const routines = await client.query(`SELECT p.proname AS name,p.prosecdef AS definer,has_function_privilege($1,p.oid,'EXECUTE') AS runtime,
    p.proowner=$2::regrole AND proconfig=ARRAY['search_path=pg_catalog, pg_temp'] AND NOT EXISTS (
      SELECT FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
      WHERE a.grantee<>p.proowner AND (a.grantee<>$1::regrole OR a.is_grantable)) AS safe
    FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND left(p.proname,4)='f05_'
      AND p.proname NOT IN ('f05_list_masters','f05_write_master') ORDER BY name`, [runtime, helper]);
  assert.deepEqual(routines.rows, [...productRoutines, ...internal].sort().map((name) => ({ name, safe: true,
    definer: productRoutines.includes(name), runtime: productRoutines.includes(name) })));
  const triggers = await client.query(`SELECT t.tgname AS name,c.relname AS relation,p.proname AS routine,
      t.tgenabled='O' AND t.tgtype=19 AND t.tgqual IS NULL AS enabled,
      ARRAY(SELECT a.attname::text FROM unnest(t.tgattr::smallint[]) columns(number)
        JOIN pg_attribute a ON a.attrelid=c.oid AND a.attnum=columns.number ORDER BY a.attname) AS columns
    FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_proc p ON p.oid=t.tgfoid
    JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND NOT t.tgisinternal AND left(t.tgname,4)='f05_'
    ORDER BY name`);
  assert.deepEqual(triggers.rows, [
    { name: "f05_brands_referenced", relation: "brands", routine: "f05_protect_master", enabled: true, columns: ["archived"] },
    { name: "f05_categories_referenced", relation: "categories", routine: "f05_protect_master", enabled: true, columns: ["archived"] },
    { name: "f05_currency_lock", relation: "organizations", routine: "f05_protect_currency", enabled: true, columns: ["catalog_currency_locked", "currency"] },
    { name: "f05_units_referenced", relation: "units_of_measure", routine: "f05_protect_master", enabled: true, columns: [] },
  ]);
  const references = await client.query(`SELECT conname AS name,replace(pg_get_constraintdef(k.oid),'public.','') AS definition
    FROM pg_constraint k JOIN pg_class c ON c.oid=k.conrelid JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='public' AND c.relname=ANY($1::text[]) AND k.contype='f' AND k.convalidated ORDER BY name`, [tables]);
  assert.deepEqual(references.rows, [
    ["barcodes_tenant_variant_fk", "(organization_id, variant_id) REFERENCES product_variants(organization_id, id)"],
    ["catalog_imports_actor_fk", "(organization_id, actor_id) REFERENCES memberships(organization_id, id)"],
    ["catalog_imports_organization_id_organizations_id_fk", "(organization_id) REFERENCES organizations(id)"],
    ["product_barcodes_organization_id_organizations_id_fk", "(organization_id) REFERENCES organizations(id)"],
    ["product_variants_organization_id_organizations_id_fk", "(organization_id) REFERENCES organizations(id)"],
    ["products_default_variant_fk", "(organization_id, id, default_variant_id) REFERENCES product_variants(organization_id, product_id, id) DEFERRABLE INITIALLY DEFERRED"],
    ["products_organization_id_organizations_id_fk", "(organization_id) REFERENCES organizations(id)"],
    ["products_tenant_brand_fk", "(organization_id, brand_id) REFERENCES brands(organization_id, id)"],
    ["products_tenant_category_fk", "(organization_id, category_id) REFERENCES categories(organization_id, id)"],
    ["products_tenant_creation_actor_fk", "(organization_id, creation_actor) REFERENCES memberships(organization_id, id)"],
    ["variants_current_barcode_fk", "(organization_id, barcode, id) REFERENCES product_barcodes(organization_id, code, variant_id)"],
    ["variants_tenant_product_fk", "(organization_id, product_id) REFERENCES products(organization_id, id)"],
    ["variants_tenant_unit_fk", "(organization_id, unit_id) REFERENCES units_of_measure(organization_id, id)"],
  ].map(([name, definition]) => ({ name, definition: `FOREIGN KEY ${definition}` })));
}
