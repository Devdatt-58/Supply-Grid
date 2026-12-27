import { sql, type SQL } from "drizzle-orm";
import type { Database } from "./client.js";
import type { TenantTransaction } from "./tenant.js";

function actor(scope: TenantTransaction) {
  return sql`${scope.context.organizationId}::uuid, ${scope.context.sessionId}::text`;
}

async function rows(database: Pick<Database, "execute">, query: SQL) {
  return (await database.execute<{ data: unknown }>(query)).rows.map(({ data }) => data);
}

export async function readPermissionGrants(scope: TenantTransaction) {
  return (await scope.tx.execute<{ role_id: string; role_key: string; permission_key: string }>(
    sql`SELECT * FROM public.f04_access(${actor(scope)})`)).rows;
}

type Page = { after?: string; limit: number };

export function readEmployees(scope: TenantTransaction, query: Page & {
  target?: string; search?: string; role?: string; status?: string;
}) {
  return rows(scope.tx, sql`SELECT data FROM public.f04_members(${actor(scope)}, ${query.target ?? null}::uuid,
    ${query.after ?? null}::uuid, ${query.search ?? null}, ${query.role ?? null}, ${query.status ?? null}, ${query.limit}) AS f(data)`);
}

export function readInvitations(scope: TenantTransaction, query: Page & { status?: string }) {
  return rows(scope.tx, sql`SELECT data FROM public.f04_invitations(${actor(scope)}, ${query.after ?? null}::uuid,
    ${query.status ?? null}, ${query.limit}) AS f(data)`);
}

export function readEmployeeAudit(scope: TenantTransaction, query: Page & { member?: string }) {
  return rows(scope.tx, sql`SELECT data FROM public.f04_employee_audit(${actor(scope)}, ${query.member ?? null}::uuid,
    ${query.after ?? null}::uuid, ${query.limit}) AS f(data)`);
}

export function readRoleCatalog(scope: TenantTransaction, permissions: boolean) {
  return rows(scope.tx, sql`SELECT data FROM public.f04_catalog(${actor(scope)}, ${permissions}) AS f(data)`);
}

export async function issueInvitation(scope: TenantTransaction, input: {
  invitationId?: string; email?: string; role?: string; hash: string; requestId: string;
}) {
  const [data] = await rows(scope.tx, sql`SELECT public.f04_issue(${actor(scope)}, ${input.invitationId ?? null}::uuid,
    ${input.email ?? null}, ${input.role ?? null}, ${input.hash}, ${input.requestId}) AS data`);
  return data;
}

export async function recordInvitationDelivery(scope: TenantTransaction, id: string, hash: string, delivery: string) {
  await scope.tx.execute(sql`SELECT public.f04_delivery(${actor(scope)}, ${id}::uuid, ${hash}, ${delivery})`);
}

export async function revokeInvitation(scope: TenantTransaction, id: string, requestId: string) {
  await scope.tx.execute(sql`SELECT public.f04_revoke(${actor(scope)}, ${id}::uuid, ${requestId})`);
}

export async function acceptInvitation(database: Database, sessionId: string, hash: string, requestId: string) {
  const [data] = await rows(database, sql`SELECT public.f04_accept(${sessionId}, ${hash}, ${requestId}) AS data`);
  return data;
}

export async function changeEmployee(scope: TenantTransaction, id: string, roles: string[] | null, requestId: string) {
  await scope.tx.execute(sql`SELECT public.f04_change_member(${actor(scope)}, ${id}::uuid,
    ${sql.param(roles)}::text[], ${requestId})`);
}
