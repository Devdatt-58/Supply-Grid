import { sql } from "drizzle-orm";
import type { TenantTransaction } from "./tenant.js";

export async function readTransfers({ tx, context }: TenantTransaction, view: string, id: string | null, input: object) {
  const { rows } = await tx.execute<{ data: unknown }>(sql`
    SELECT public.f11_read(${context.organizationId}::uuid,${context.sessionId},${view},${id}::uuid,${input}::jsonb) AS data
  `);
  return rows[0]?.data;
}

export async function createTransfer({ tx, context }: TenantTransaction, input: object, key: string, requestId: string) {
  const { rows } = await tx.execute<{ data: unknown }>(sql`
    SELECT public.f11_create(${context.organizationId}::uuid,${context.sessionId},${input}::jsonb,${key},${requestId}) AS data
  `);
  return rows[0]?.data;
}

export async function writeTransfer({ tx, context }: TenantTransaction, action: string, id: string, input: object, key: string, requestId: string) {
  const { rows } = await tx.execute<{ data: unknown }>(sql`
    SELECT public.f11_work(${context.organizationId}::uuid,${context.sessionId},${action},${id}::uuid,${input}::jsonb,${key},${requestId}) AS data
  `);
  return rows[0]?.data;
}

export async function writeTransferGrant({ tx, context }: TenantTransaction, input: object, key: string, requestId: string) {
  const { rows } = await tx.execute<{ data: unknown }>(sql`
    SELECT public.f11_delegate(${context.organizationId}::uuid,${context.sessionId},${input}::jsonb,${key},${requestId}) AS data
  `);
  return rows[0]?.data;
}
