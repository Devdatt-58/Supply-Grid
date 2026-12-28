import { sql } from "drizzle-orm";
import type { TenantTransaction } from "./tenant.js";

export async function readSuppliers({ tx, context }: TenantTransaction, action: string, id: string | null, input: object) {
  const { rows } = await tx.execute<{ data: unknown }>(sql`
    SELECT public.f08_read(${context.organizationId}::uuid,${context.sessionId},${action},${id}::uuid,${input}::jsonb) AS data
  `);
  return rows[0]?.data;
}

export async function writeSupplier({ tx, context }: TenantTransaction, action: string, id: string | null, input: object, requestId: string) {
  const { rows } = await tx.execute<{ data: unknown }>(sql`
    SELECT public.f08_write(${context.organizationId}::uuid,${context.sessionId},${action},${id}::uuid,${input}::jsonb,${requestId}) AS data
  `);
  return rows[0]?.data;
}

export async function readPurchasing({ tx, context }: TenantTransaction, view: string, id: string | null, input: object) {
  const { rows } = await tx.execute<{ data: unknown }>(sql`
    SELECT public.f09_read(${context.organizationId}::uuid,${context.sessionId},${view},${id}::uuid,${input}::jsonb) AS data
  `);
  return rows[0]?.data;
}

export async function writePurchasing({ tx, context }: TenantTransaction, action: string, id: string | null, input: object, key: string, requestId: string) {
  const { rows } = await tx.execute<{ data: unknown }>(sql`
    SELECT public.f09_write(${context.organizationId}::uuid,${context.sessionId},${action},${id}::uuid,${input}::jsonb,${key},${requestId}) AS data
  `);
  return rows[0]?.data;
}
