import { sql, type SQL } from "drizzle-orm";
import type { TenantTransaction } from "./tenant.js";

const actor = ({ context }: TenantTransaction) => sql`${context.organizationId}::uuid, ${context.sessionId}::text`;
async function result({ tx }: TenantTransaction, query: SQL) {
  return (await tx.execute<{ data: unknown }>(query)).rows[0]?.data;
}

type ListQuery = { status: string; search?: string; after?: string; order: string; limit: number };
export function readWarehouses(scope: TenantTransaction, query: ListQuery, id?: string) {
  return result(scope, sql`SELECT public.f06_read_warehouse(${actor(scope)},${id ?? null}::uuid,
    ${query.status},${query.search ?? null},${query.after ?? null},${query.order},${query.limit}) AS data`);
}

export function writeWarehouse(scope: TenantTransaction, input: {
  command: "create" | "edit" | "archive"; id?: string; version?: number;
  payload?: object; key?: string; requestId: string;
}) {
  return result(scope, sql`SELECT public.f06_write_warehouse(${actor(scope)},${input.command},
    ${input.id ?? null}::uuid,${input.version ?? null}::integer,${input.payload ?? null}::jsonb,
    ${input.key ?? null},${input.requestId}) AS data`);
}

export async function readWarehouseStaff(scope: TenantTransaction, id: string, query: {
  after?: string; search?: string; assigned: boolean; limit: number;
}) {
  const { rows } = await scope.tx.execute<{ data: unknown }>(sql`SELECT data FROM public.f06_staff(
    ${actor(scope)},${id}::uuid,${query.after ?? null}::uuid,${query.search ?? null},${query.assigned},${query.limit}) AS f(data)`);
  return rows.map(({ data }) => data);
}

export function readMemberWarehouses(scope: TenantTransaction, member: string) {
  return result(scope, sql`SELECT public.f06_member_locations(${actor(scope)},${member}::uuid) AS data`);
}

export function replaceMemberWarehouses(scope: TenantTransaction, member: string, locations: readonly string[], revision: string, requestId: string) {
  return result(scope, sql`SELECT public.f06_replace_locations(${actor(scope)},${member}::uuid,
    ${sql.param(locations)}::uuid[],${revision},${requestId}) AS data`);
}

export async function readWarehouseGrantScopes(scope: TenantTransaction, permission: string, locations: readonly string[]) {
  return (await scope.tx.execute<{ role_id: string; all_locations: boolean; warehouse_ids: string[] }>(
    sql`SELECT * FROM public.f06_grant_scope(${actor(scope)},${permission},${sql.param(locations)}::uuid[])`)).rows;
}
