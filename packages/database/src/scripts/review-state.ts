// Read-only acceptance checks shared by the owner packet and integration suite.
import assert from "node:assert/strict";
import type { Client } from "pg";
import { assertIdentity, targets, type Target } from "./target-guard.js";
import { assertMigrationPrivileges } from "./migration-safety.js";
import { withLocalClient } from "./connection.js";
import { assertReviewedMigration, type MigrationPlan } from "./reviewed-files.js";
import { eventEntrypoints,eventRelations,jobEntrypoints,jobRelations,outboxEntrypoints,outboxRelations,
  maintenanceEntrypoints,reviewEvents,reviewJobs,reviewMaintenance,reviewOutbox } from "./jobs-review.js";
import { actorEntrypoints,fileEntrypoints,fileRelations,reviewActorBoundaries,reviewFiles } from "./files-review.js";
import { decisionEntrypoints, decisionRelations, reviewDecisions } from "./decision-review.js";
import { actionCenterEntrypoints, actionCenterRelations, reviewActionCenter } from "./action-center-review.js";
import { analyticsEntrypoints, reportEntrypoints, reviewAnalytics } from "./analytics-review.js";
import { forecastEntrypoints, forecastRelations, reviewIntelligence } from "./intelligence-review.js";
import { notificationEntrypoints,notificationRelations,reviewNotifications } from "./notifications-review.js";
import { employeeRelations, reviewEmployeeCatalog } from "./employee-catalog.js";
import { catalogMasterRoutines, catalogRelations, reviewCatalogMasters } from "./catalog-review.js";
import { productRoutines, productRelations, reviewCatalogProducts } from "./product-review.js";
import { reviewWarehouses, warehouseEntrypoints, warehouseRelations } from "./warehouse-review.js";
import { inventoryEntrypoints, inventoryRelations, inventoryTestRelations, reviewInventory } from "./inventory-review.js";
import {
  customerEntrypoints, customerRelations, fulfillmentEntrypoints, fulfillmentTriggerRoutines, reviewCustomers,
  procurementEntrypoints, procurementRelations, procurementTriggerRoutines, reviewProcurement, reviewSuppliers,
  returnEntrypoints, returnRelations, returnTriggerRoutines, reviewReturns, reviewSales, salesEntrypoints, salesRelations,
  reviewTransfers, transferEntrypoints, transferRelations, transferTriggerRoutines,
  supplierEntrypoints, supplierRelations, supplierTriggerRoutines,
} from "./commercial-review.js";

export { assertReviewedMigration, reviewedHash, reviewedTimestamp } from "./reviewed-files.js";

const authRelations = [
  "accounts", "accounts_pkey", "accounts_userId_idx",
  "sessions", "sessions_pkey", "sessions_token_unique", "sessions_userId_idx",
  "users", "users_email_unique", "users_pkey",
  "verifications", "verifications_identifier_idx", "verifications_pkey",
];

const tenantTables = ["audit_logs", "idempotency_keys", "membership_roles", "memberships", "organizations", "roles"];
const tenantRelations = [...tenantTables,
  "audit_logs_pkey", "audit_logs_organization_time_idx", "idempotency_keys_actor_id_operation_key_pk",
  "membership_roles_organization_id_membership_id_role_id_pk", "membership_roles_organization_member_key_unique",
  "membership_roles_single_owner", "memberships_pkey", "memberships_organization_user_unique",
  "memberships_organization_id_unique", "memberships_organization_id_status_unique", "memberships_active_user_idx",
  "organizations_pkey", "organizations_slug_unique", "roles_pkey", "roles_organization_key_unique", "roles_organization_id_key_unique",
];

export async function reviewState(client: Client, target: Target, fresh: boolean, stage: (name: string) => void = () => {},
  plan: MigrationPlan = "foundation"): Promise<void> {
  stage("reviewed migration files");
  if (plan === "spike" && target !== "test") throw new Error("F02.01 requires the test target.");
  const hasReports = plan === "application";
  const hasAnalytics = hasReports || plan === "f17-analytics";
  const hasActionCenter = hasAnalytics || plan === "f16";
  const hasDecisions = hasActionCenter || plan === "f15";
  const hasForecast = hasDecisions || plan === "f14";
  const hasFairness = hasForecast || plan === "f13";
  const hasNotifications = hasFairness || plan === "notifications";
  const hasActorBoundary = hasNotifications || plan === "async";
  const hasFiles = hasActorBoundary || plan === "files";
  const hasMaintenance = hasFiles || plan === "maintenance";
  const hasEvents = hasMaintenance || plan === "events";
  const hasOutbox = hasEvents || plan === "outbox";
  const hasJobs = hasOutbox || plan === "jobs";
  const hasTransfers = hasJobs || plan === "transfers";
  const hasReturns = hasTransfers || plan === "returns";
  const hasFulfillment = hasReturns || plan === "fulfillment";
  const hasSales = hasFulfillment || plan === "sales";
  const hasCustomers = hasSales || plan === "customers";
  const hasProcurement = hasCustomers || plan === "procurement";
  const hasSuppliers = hasProcurement || plan === "suppliers";
  const hasInventory = hasSuppliers || plan === "inventory";
  const hasWarehouses = hasInventory || plan === "warehouses";
  const hasProducts = hasWarehouses || plan === "products";
  const hasCatalog = hasProducts || plan === "masters";
  const hasEmployees = hasCatalog || plan === "employees";
  const actorRevalidates = hasEmployees || plan === "tenancy" || plan === "tenancy-session";
  const hasTenants = actorRevalidates || plan === "tenancy-base" || plan === "tenancy-audit";
  const application = hasTenants || plan === "auth";
  const hasAuth = plan !== "foundation";
  const expectedHistory = assertReviewedMigration(plan);
  stage("connected identity");
  await assertIdentity(client, target);
  stage("migration default privileges");
  await assertMigrationPrivileges(client, target);
  stage("runtime privileges");
  const runtime = targets[target].runtime;
  const rights = await client.query(`SELECT
    has_database_privilege($1,current_database(),'CONNECT') AS connect,
    has_database_privilege($1,current_database(),'CREATE,TEMP') AS administration,
    has_schema_privilege($1,'public','USAGE') AS usage,
    has_schema_privilege($1,'public','CREATE') AS ddl`, [runtime]);
  assert.deepEqual(rights.rows, [{ connect: true, administration: false, usage: true, ddl: false }]);
  stage("PUBLIC privileges");
  const publicGrants = await client.query(`SELECT a.privilege_type FROM pg_database d
    CROSS JOIN LATERAL aclexplode(COALESCE(d.datacl,acldefault('d',d.datdba))) a
    WHERE d.datname=current_database() AND a.grantee=0
    UNION ALL SELECT a.privilege_type FROM pg_namespace n
    CROSS JOIN LATERAL aclexplode(COALESCE(n.nspacl,acldefault('n',n.nspowner))) a
    WHERE n.nspname IN ('public','drizzle') AND a.grantee=0`);
  assert.equal(publicGrants.rows.length, 0);
  stage("schema inventory and ownership");
  const schemas = await client.query<{ name: string; owner: string }>(`SELECT nspname AS name,
    pg_get_userbyid(nspowner) AS owner FROM pg_namespace
    WHERE nspname !~ '^pg_' AND nspname <> 'information_schema' ORDER BY nspname`);
  assert.deepEqual(schemas.rows.map((row) => row.name), fresh ? ["public"] : ["drizzle", "public"]);
  assert.ok(schemas.rows.every((row) => row.owner === targets[target].migrator));
  stage("relation inventory and ownership");
  const relations = await client.query<{ name: string; owner: string }>(`SELECT n.nspname||'.'||c.relname AS name,
    pg_get_userbyid(c.relowner) AS owner FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname !~ '^pg_' AND n.nspname <> 'information_schema' ORDER BY name`);
  assert.deepEqual(relations.rows.map((row) => row.name), fresh ? [] : [
    "drizzle.__drizzle_migrations", "drizzle.__drizzle_migrations_id_seq", "drizzle.__drizzle_migrations_pkey",
    "public.foundation_metadata", "public.foundation_metadata_pkey",
    ...(hasAuth ? authRelations.map((name) => `public.${name}`) : []),
    ...(application ? ["public.auth_rate_limits", "public.auth_rate_limits_key_unique", "public.auth_rate_limits_pkey"] : []),
    ...(hasTenants ? tenantRelations.map((name) => `public.${name}`) : []),
    ...(hasEmployees ? employeeRelations.map((name) => `public.${name}`) : []),
    ...(hasCatalog ? catalogRelations.map((name) => `public.${name}`) : []),
    ...(hasProducts ? productRelations.map((name) => `public.${name}`) : []),
    ...(hasWarehouses ? warehouseRelations.map((name) => `public.${name}`) : []),
    ...(hasInventory ? [...inventoryRelations, ...(target === "test" ? inventoryTestRelations : [])].map((name) => `public.${name}`) : []),
    ...(hasSuppliers ? supplierRelations.map((name) => `public.${name}`) : []),
    ...(hasProcurement ? procurementRelations.map((name) => `public.${name}`) : []),
    ...(hasCustomers ? customerRelations.map((name) => `public.${name}`) : []),
    ...(hasSales ? salesRelations.map((name) => `public.${name}`) : []),
    ...(hasFulfillment ? ["public.stock_reservation_active_sales_item"] : []),
    ...(hasReturns ? returnRelations.map((name) => `public.${name}`) : []),
    ...(hasTransfers ? ["public.stock_reservation_active_transfer_item", ...transferRelations.map((name) => `public.${name}`)] : []),
    ...(hasJobs ? jobRelations.map((name) => `public.${name}`) : []),
    ...(hasOutbox ? outboxRelations.map((name) => `public.${name}`) : []),
    ...(hasEvents ? eventRelations.map((name) => `public.${name}`) : []),
    ...(hasFiles ? fileRelations.map((name) => `public.${name}`) : []),
    ...(hasNotifications ? notificationRelations.map((name) => `public.${name}`) : []),
    ...(hasForecast ? forecastRelations.map((name) => `public.${name}`) : []),
    ...(hasDecisions ? decisionRelations.map((name) => `public.${name}`) : []),
    ...(hasActionCenter ? actionCenterRelations.map((name) => `public.${name}`) : []),
  ].sort());
  assert.ok(relations.rows.every((row) => row.owner === targets[target].migrator));
  if (fresh) return; // No relation means no foundation table or migration history.
  stage("history hash and timestamp");
  const history = await client.query<{ hash: string; created_at: string }>("SELECT hash,created_at FROM drizzle.__drizzle_migrations ORDER BY id");
  assert.deepEqual(history.rows, expectedHistory);
  stage("column definitions");
  const columns = await client.query(`SELECT column_name,data_type,is_nullable,column_default FROM information_schema.columns
    WHERE table_schema='public' AND table_name='foundation_metadata' ORDER BY ordinal_position`);
  assert.deepEqual(columns.rows, [
    { column_name: "key", data_type: "text", is_nullable: "NO", column_default: null },
    { column_name: "value", data_type: "text", is_nullable: "NO", column_default: null },
    { column_name: "created_at", data_type: "timestamp with time zone", is_nullable: "NO", column_default: "now()" },
  ]);
  stage("primary key and CHECK constraint");
  const constraints = await client.query<{ contype: string; definition: string }>(`SELECT contype,pg_get_constraintdef(oid) AS definition
    FROM pg_constraint WHERE conrelid='public.foundation_metadata'::regclass AND contype IN ('p','c') ORDER BY contype`);
  assert.deepEqual(constraints.rows, [
    { contype: "c", definition: 'CHECK ((length(key) > 0))' },
    { contype: "p", definition: 'PRIMARY KEY (key)' },
  ]);
  stage("runtime metadata and table restrictions");
  const metadata = await client.query(`SELECT has_schema_privilege($1,'drizzle','USAGE,CREATE') AS metadata,
    has_table_privilege($1,'public.foundation_metadata','SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') AS data`, [runtime]);
  assert.deepEqual(metadata.rows, [{ metadata: false, data: false }]);
  if (hasAuth) {
    stage("auth constraints and indexes");
    const authTables = ["accounts", "sessions", "users", "verifications", ...(application ? ["auth_rate_limits"] : [])];
    const authConstraints = await client.query<{ definition: string }>(`SELECT relname||':'||pg_get_constraintdef(p.oid) AS definition
      FROM pg_constraint p JOIN pg_class c ON c.oid=p.conrelid JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname='public' AND relname = ANY($1::text[])`, [authTables]);
    const notNull = {
      accounts: ["account_id", "created_at", "id", "provider_id", "updated_at", "user_id"],
      sessions: ["created_at", "expires_at", "id", "token", "updated_at", "user_id"],
      users: ["created_at", "email", "email_verified", "id", "name", "updated_at"],
      verifications: ["created_at", "expires_at", "id", "identifier", "updated_at", "value"],
    };
    assert.deepEqual(authConstraints.rows.map(({ definition }) => definition).sort(), [
      "accounts:FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE",
      "accounts:PRIMARY KEY (id)",
      "sessions:FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE",
      "sessions:PRIMARY KEY (id)", "sessions:UNIQUE (token)",
      "users:PRIMARY KEY (id)", "users:UNIQUE (email)", "verifications:PRIMARY KEY (id)",
      ...Object.entries(notNull).flatMap(([table, columns]) => columns.map((name) => `${table}:NOT NULL ${name}`)),
      ...(application ? ["auth_rate_limits:PRIMARY KEY (id)", "auth_rate_limits:UNIQUE (key)",
        ...["id", "key", "count", "last_request"].map((column) => `auth_rate_limits:NOT NULL ${column}`)] : []),
    ].sort());
    const indexes = await client.query<{ name: string; column_name: string }>(`SELECT ci.relname AS name, a.attname AS column_name
      FROM pg_index i JOIN pg_class ci ON ci.oid=i.indexrelid JOIN pg_class ct ON ct.oid=i.indrelid
      JOIN pg_namespace n ON n.oid=ct.relnamespace JOIN pg_attribute a ON a.attrelid=ct.oid AND a.attnum=i.indkey[0]
      JOIN pg_am am ON am.oid=ci.relam
      WHERE n.nspname='public' AND ct.relname IN ('accounts','sessions','users','verifications')
        AND NOT i.indisunique AND i.indisvalid AND i.indnatts=1 AND i.indpred IS NULL AND am.amname='btree'`);
    assert.deepEqual(indexes.rows.sort((a, b) => a.name.localeCompare(b.name)), [
      { name: "accounts_userId_idx", column_name: "user_id" },
      { name: "sessions_userId_idx", column_name: "user_id" },
      { name: "verifications_identifier_idx", column_name: "identifier" },
    ]);
    stage("auth table privileges");
    const grants = await client.query<{ name: string; privilege: string }>(`SELECT c.relname AS name, a.privilege_type AS privilege
      FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
      CROSS JOIN LATERAL aclexplode(c.relacl) a
      WHERE n.nspname='public' AND c.relname = ANY($2::text[])
        AND a.grantee <> c.relowner AND a.grantee = $1::regrole AND NOT a.is_grantable
      ORDER BY name, privilege`, [runtime, authTables]);
    const readsAndInserts = ["INSERT", "SELECT"];
    const mutable = [...readsAndInserts, "UPDATE"];
    const fullDml = ["DELETE", ...mutable];
    const expectedGrants = application
      ? { accounts: mutable, auth_rate_limits: mutable, sessions: fullDml, users: mutable, verifications: fullDml }
      : { accounts: readsAndInserts, sessions: fullDml, users: readsAndInserts };
    assert.deepEqual(grants.rows, Object.entries(expectedGrants)
      .flatMap(([name, privileges]) => privileges.map((privilege) => ({ name, privilege }))));
    const unexpected = await client.query(`SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
      CROSS JOIN LATERAL aclexplode(c.relacl) a
      WHERE n.nspname='public' AND c.relname = ANY($2::text[])
        AND a.grantee <> c.relowner AND (a.grantee <> $1::regrole OR a.is_grantable)`, [runtime, authTables]);
    assert.equal(unexpected.rows.length, 0);
  }
  if (hasTenants) {
    stage("tenant table RLS and routine privileges");
    const helper = targets[target].helper;
    const tenantRole = await client.query(`SELECT
      NOT (h.rolcanlogin OR h.rolinherit OR h.rolsuper OR h.rolbypassrls OR h.rolcreatedb
        OR h.rolcreaterole OR h.rolreplication) AS restricted,
      EXISTS (SELECT FROM pg_auth_members a WHERE a.roleid = h.oid AND a.member = $2::regrole
        AND a.set_option AND NOT (a.inherit_option OR a.admin_option)) AS migration_set_only,
      EXISTS (SELECT FROM pg_auth_members a WHERE a.member = h.oid
        OR (a.roleid = h.oid AND a.member <> $2::regrole)) AS unexpected_membership
      FROM pg_roles h WHERE h.rolname = $1`, [helper, targets[target].migrator]);
    assert.deepEqual(tenantRole.rows, [{ restricted: true, migration_set_only: true, unexpected_membership: false }]);
    const tables = await client.query(`SELECT relname AS name, relrowsecurity AND relforcerowsecurity AS forced
      FROM pg_class JOIN pg_namespace n ON n.oid = relnamespace
      WHERE nspname = 'public' AND relname = ANY($1::text[]) ORDER BY relname`, [tenantTables]);
    assert.deepEqual(tables.rows, tenantTables.map((name) => ({ name, forced: true })));
    const policies = await client.query<{
      table_name: string; name: string; command: string; permissive: boolean; roles: string[];
      predicate: string | null; check_expression: string | null;
    }>(`SELECT c.relname AS table_name, polname AS name, polcmd AS command, polpermissive AS permissive,
        ARRAY(SELECT pg_get_userbyid(role_oid)::text FROM unnest(polroles) AS role_oid ORDER BY role_oid) AS roles,
        pg_get_expr(polqual, polrelid) AS predicate, pg_get_expr(polwithcheck, polrelid) AS check_expression
      FROM pg_policy p JOIN pg_class c ON c.oid = polrelid JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relname = ANY($1::text[]) ORDER BY c.relname, polname`, [tenantTables]);
    const policyShape: { table_name: string; name: string; command: string; roles: string[]; permissive: boolean }[] = tenantTables.flatMap((name) => [
      { table_name: name, name: "f03_bootstrap", command: "*", roles: [helper], permissive: true },
      ...(["audit_logs", "idempotency_keys"].includes(name) ? [] :
        [{ table_name: name, name: "f03_tenant_read", command: "r", roles: [runtime], permissive: true }]),
    ]);
    if (plan === "tenancy-base") policyShape.push(
      { table_name: "organizations", name: "f03_owner_settings", command: "w", roles: [runtime], permissive: true },
      { table_name: "audit_logs", name: "f03_audit_insert", command: "a", roles: [runtime], permissive: true },
    );
    if (hasJobs) policyShape.push({ table_name: "audit_logs", name: "f12_job_audit", command: "a",
      roles: [targets[target].migrator], permissive: true });
    policyShape.sort((a, b) => `${a.table_name}/${a.name}`.localeCompare(`${b.table_name}/${b.name}`, "en"));
    assert.deepEqual(policies.rows.map(({ table_name, name, command, roles, permissive }) =>
      ({ table_name, name, command, roles, permissive })), policyShape);
    for (const policy of policies.rows) {
      if (policy.name === "f03_bootstrap") {
        assert.equal(policy.predicate, "true");
        assert.equal(policy.check_expression, "true");
      } else if (policy.name === "f03_tenant_read") {
        const column = policy.table_name === "organizations" ? "id" : "organization_id";
        assert.equal(policy.predicate?.replace("public.f03_member", "f03_member"),
          `((${column} = (NULLIF(current_setting('app.organization_id'::text, true), ''::text))::uuid) AND ` +
          `(f03_member(${column}, NULLIF(current_setting('app.tenant_session'::text, true), ''::text)) IS NOT NULL))`);
        assert.equal(policy.check_expression, null);
      } else if (policy.name === "f12_job_audit") {
        assert.equal(policy.predicate, null);
        assert.equal(policy.check_expression, "((organization_id = (NULLIF(current_setting('app.organization_id'::text, true), ''::text))::uuid) AND (action = 'job.replay'::text) AND (resource_type = 'job'::text))");
      }
    }
    const routines = await client.query(`SELECT proname AS name, prosecdef AS definer,
      pg_get_userbyid(proowner) = CASE WHEN proname = 'f03_immutable_slug' THEN $3 ELSE $2 END AS owner,
      proconfig = ARRAY['search_path=pg_catalog, pg_temp'] AS trusted_path,
      has_function_privilege($1, p.oid, 'EXECUTE') AS runtime,
      CASE WHEN proname = 'f03_actor' THEN provolatile = 'v' END AS actor_revalidates,
      EXISTS (SELECT FROM aclexplode(COALESCE(proacl, acldefault('f', proowner))) a
        WHERE a.grantee <> proowner AND (a.grantee <> $1::regrole OR a.is_grantable)) AS unexpected_execute
      FROM pg_proc p JOIN pg_namespace n ON n.oid = pronamespace
      WHERE nspname = 'public' AND proname LIKE 'f03\\_%' ORDER BY proname`, [runtime, helper, targets[target].migrator]);
    const routineNames = ["f03_actor", "f03_archive", "f03_create", "f03_eligible_members",
      "f03_immutable_slug", "f03_list", "f03_lock", "f03_member", "f03_transfer"];
    if (plan !== "tenancy-base") routineNames.push("f03_update_settings");
    assert.deepEqual(routines.rows, routineNames.map((name) => ({
      name, definer: name !== "f03_immutable_slug", owner: true, trusted_path: true,
      runtime: !["f03_immutable_slug", "f03_actor"].includes(name), unexpected_execute: false,
      actor_revalidates: name === "f03_actor" ? actorRevalidates : null,
    })));
    const unexpectedDefiners = await client.query(`SELECT n.nspname, p.proname
      FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname IN ('public', 'drizzle') AND p.prosecdef
        AND NOT (n.nspname = 'public' AND (left(p.proname, 4) = 'f03_'
          OR ($1::boolean AND left(p.proname, 4) = 'f04_') OR p.proname = ANY($2::text[])))`,
    [hasEmployees, [...(hasCatalog ? catalogMasterRoutines : []), ...(hasProducts ? productRoutines : []),
      ...(hasWarehouses ? warehouseEntrypoints : []), ...(hasInventory ? inventoryEntrypoints : []),
      ...(hasSuppliers ? [...supplierEntrypoints, ...supplierTriggerRoutines] : []),
      ...(hasProcurement ? [...procurementEntrypoints, ...procurementTriggerRoutines] : []),
      ...(hasCustomers ? customerEntrypoints : []), ...(hasSales ? salesEntrypoints : []),
      ...(hasFulfillment ? [...fulfillmentEntrypoints, ...fulfillmentTriggerRoutines] : []),
      ...(hasReturns ? [...returnEntrypoints, ...returnTriggerRoutines] : []),
      ...(hasTransfers ? [...transferEntrypoints, ...transferTriggerRoutines] : []), ...(hasJobs ? jobEntrypoints : []),
      ...(hasOutbox ? outboxEntrypoints : []),...(hasEvents ? eventEntrypoints : []),
      ...(hasMaintenance ? maintenanceEntrypoints : []),...(hasFiles ? fileEntrypoints : []),
      ...(hasActorBoundary ? actorEntrypoints : []),...(hasNotifications ? notificationEntrypoints : []),
      ...(hasFairness ? ["f13_queue_claim"] : []),...(hasForecast ? forecastEntrypoints : []),...(hasDecisions ? decisionEntrypoints : []),
      ...(hasActionCenter ? actionCenterEntrypoints : []),...(hasAnalytics ? analyticsEntrypoints : []),...(hasReports ? reportEntrypoints : [])]]);
    assert.deepEqual(unexpectedDefiners.rows, [], "Unexpected security-definer routine");
    const privileges = await client.query(`SELECT
      has_schema_privilege($2, 'public', 'CREATE') AS helper_ddl,
      pg_has_role($1, $2, 'MEMBER') AS runtime_member,
      has_table_privilege($1, 'public.idempotency_keys', 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE') AS idempotency,
      has_table_privilege($1, 'public.audit_logs', 'SELECT,UPDATE,DELETE,TRUNCATE') AS audit_mutation,
      has_table_privilege($1, 'public.audit_logs', 'INSERT') AS audit_insert,
      has_any_column_privilege($1, 'public.organizations', 'UPDATE') AS organization_update`, [runtime, helper]);
    assert.deepEqual(privileges.rows, [{
      helper_ddl: false, runtime_member: false, idempotency: false, audit_mutation: false,
      audit_insert: plan === "tenancy-base", organization_update: plan === "tenancy-base",
    }]);
  }
  if (hasEmployees) {
    stage("employee permissions, invitations, routines and RLS");
    await reviewEmployeeCatalog(client, target, hasProducts, hasWarehouses, hasInventory);
  }
  if (hasCatalog) {
    stage("catalog master permissions, routines and RLS");
    await reviewCatalogMasters(client, target);
  }
  if (hasProducts) {
    stage("product and import RLS, privileges, triggers and references");
    await reviewCatalogProducts(client, target);
  }
  if (hasWarehouses) {
    stage("warehouse constraints, indexes, grants, policies, triggers and routines");
    await reviewWarehouses(client, target, hasInventory, hasProcurement, hasFulfillment, hasReturns, hasTransfers);
  }
  if (hasInventory) {
    stage("inventory constraints, indexes, grants, policies, triggers and routines");
    await reviewInventory(client, target, hasProcurement, hasFulfillment, hasTransfers, hasOutbox);
  }
  if (hasSuppliers) {
    stage("supplier policies, grants and routines");
    await reviewSuppliers(client, target);
  }
  if (hasProcurement) {
    stage("procurement policies, grants and routines");
    await reviewProcurement(client, target);
  }
  if (hasCustomers) {
    stage("customer policies, grants and routines");
    await reviewCustomers(client, target);
  }
  if (hasSales) {
    stage("sales order policies, grants and routines");
    await reviewSales(client, target, hasFulfillment, hasReturns);
  }
  if (hasReturns) {
    stage("sales return and demand policies, grants and routines");
    await reviewReturns(client, target);
  }
  if (hasTransfers) {
    stage("transfer policies, grants and routines");
    await reviewTransfers(client, target);
  }
  if (hasJobs) {
    stage("durable job policies, grants and routines");
    await reviewJobs(client, target);
  }
  if (hasOutbox) {
    stage("outbox lease ownership and worker privileges");
    await reviewOutbox(client,target);
  }
  if (hasEvents) {
    stage("event fanout, deduplication and privilege boundaries");
    await reviewEvents(client,target);
  }
  if (hasMaintenance) {
    stage("scheduled maintenance function privileges");
    await reviewMaintenance(client,target);
  }
  if (hasFiles) {
    stage("private file constraints and privileges");
    await reviewFiles(client,target,hasReports);
  }
  if (hasActorBoundary) {
    stage("live actor helper boundary");
    await reviewActorBoundaries(client,target);
  }
  if (hasNotifications) {
    stage("notification persistence, audience and delivery privileges");
    await reviewNotifications(client,target,hasFairness);
  }
  if (hasForecast) {
    stage("forecast policies, data ownership and routine privileges");
    await reviewIntelligence(client, target);
  }
  if (hasDecisions) {
    stage("decision policies, history and routine privileges");
    await reviewDecisions(client, target, hasActionCenter);
  }
  if (hasActionCenter) {
    stage("recommendation review persistence and routine privileges");
    await reviewActionCenter(client, target);
  }
  if (hasAnalytics) {
    stage("analytics and report routine privileges");
    await reviewAnalytics(client,target,hasReports);
  }
}

if (require.main === module) {
  let stage = "configuration, protected loader and connection identity";
  void (async () => {
    const [target, state, ...extra] = process.argv.slice(2);
    if ((target !== "test" && target !== "development") || !["fresh", "foundation", "auth", "tenancy", "employees", "products", "warehouses", "inventory", "suppliers", "procurement", "transfers", "migrated"].includes(state ?? "") || extra.length) {
      throw new Error("Explicit target and expected state required");
    }
    await withLocalClient(target, process.env, async (client) => {
      stage = "read-only transaction and lifecycle lock";
      await client.query("BEGIN READ ONLY");
      try {
        assert.equal((await client.query("SELECT pg_try_advisory_xact_lock(71010808) AS locked")).rows[0]?.locked, true);
        await reviewState(client, target, state === "fresh", (name) => { stage = name; },
          state === "migrated" ? "application" : state === "transfers" || state === "procurement" || state === "suppliers" || state === "inventory" || state === "warehouses" || state === "products" ||
            state === "employees" || state === "tenancy" || state === "auth" ? state : "foundation");
      } finally { await client.query("ROLLBACK"); }
    });
    console.log(`PASS: ${target} ${state} reviewed migration/catalog gate; no persistent changes.`);
  })().catch((error: unknown) => {
    const code = error instanceof Error && "code" in error &&
      ["ENOENT", "EACCES", "EPERM", "ECONNREFUSED", "42501", "ERR_ASSERTION"].includes(String(error.code)) ? String(error.code) : "withheld";
    console.error(`FAIL: reviewed migration/catalog gate at ${stage}; code=${code}. No repair attempted; sensitive diagnostics withheld.`);
    process.exitCode = 1;
  });
}
