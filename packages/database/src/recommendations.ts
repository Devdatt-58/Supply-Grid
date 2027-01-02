import { sql } from "drizzle-orm";
import type { TenantTransaction } from "./tenant.js";

export async function readActionCenter({ tx, context }: TenantTransaction, filter: object, summary: boolean) {
  return (await tx.execute<{ value: unknown }>(sql`SELECT public.f16_center(${context.organizationId}::uuid,
    ${context.sessionId},${JSON.stringify(filter)}::jsonb,${summary}) AS value`)).rows[0]?.value;
}

export async function readRecommendation({ tx, context }: TenantTransaction, id: string, outcome: boolean) {
  return (await tx.execute<{ value: unknown }>(sql`SELECT public.f16_detail(${context.organizationId}::uuid,
    ${context.sessionId},${id}::uuid,${outcome}) AS value`)).rows[0]?.value;
}

export async function reviewRecommendation({ tx, context }: TenantTransaction, id: string, action: string, input: object, requestId: string) {
  return (await tx.execute<{ value: unknown }>(sql`SELECT public.f16_command(${context.organizationId}::uuid,
    ${context.sessionId},${id}::uuid,${action},${JSON.stringify(input)}::jsonb,${requestId}) AS value`)).rows[0]?.value;
}
