import { sql } from "drizzle-orm";
import type { TenantTransaction } from "./tenant.js";

export type SalesRead = "list" | "customer" | "detail" | "timeline";

export async function readSales({ tx, context }: TenantTransaction, view: SalesRead, id: string | null, filter: object) {
  const { rows } = await tx.execute<{ data: unknown }>(sql`
    SELECT public.f10_sales_read(${context.organizationId}::uuid,${context.sessionId},${view},${id}::uuid,${filter}::jsonb) AS data
  `);
  return rows[0]?.data;
}

export async function writeSalesDraft({ tx, context }: TenantTransaction, id: string | null, input: object, key: string, requestId: string) {
  const { rows } = await tx.execute<{ data: unknown }>(sql`
    SELECT public.f10_sales_draft(${context.organizationId}::uuid,${context.sessionId},${id}::uuid,${input}::jsonb,${key},${requestId}) AS data
  `);
  return rows[0]?.data;
}

export async function writeSalesWork({ tx, context }: TenantTransaction, action: string, id: string, input: object, key: string, requestId: string) {
  const { rows } = await tx.execute<{ data: unknown }>(sql`
    SELECT public.f10_sales_work(${context.organizationId}::uuid,${context.sessionId},${action},${id}::uuid,
      ${input}::jsonb,${key},${requestId}) AS data
  `);
  return rows[0]?.data;
}

export async function readSalesReturns({ tx, context }: TenantTransaction, view: string, id: string | null, input: object) {
  const { rows } = await tx.execute<{ data: unknown }>(sql`
    SELECT public.f10_return_read(${context.organizationId}::uuid,${context.sessionId},${view},${id}::uuid,${input}::jsonb) AS data
  `);
  return rows[0]?.data;
}

export async function writeSalesReturn({ tx, context }: TenantTransaction, action: string, order: string, id: string | null,
  input: object, key: string, requestId: string) {
  const { rows } = await tx.execute<{ data: unknown }>(sql`
    SELECT public.f10_return_write(${context.organizationId}::uuid,${context.sessionId},${action},${order}::uuid,${id}::uuid,
      ${input}::jsonb,${key},${requestId}) AS data
  `);
  return rows[0]?.data;
}

export async function writeSalesReturnGrant({ tx, context }: TenantTransaction, input: object, key: string, requestId: string) {
  const { rows } = await tx.execute<{ data: unknown }>(sql`
    SELECT public.f10_return_delegate(${context.organizationId}::uuid,${context.sessionId},${input}::jsonb,${key},${requestId}) AS data
  `);
  return rows[0]?.data;
}
