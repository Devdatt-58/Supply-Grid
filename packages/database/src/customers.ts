import { sql } from "drizzle-orm";
import type { TenantTransaction } from "./tenant.js";

export type CustomerCommand = "create" | "edit" | "archive" | "add-address" | "edit-address" | "archive-address";

export async function readCustomer({ tx, context }: TenantTransaction, id: string | null, filter: object) {
  const { rows } = await tx.execute<{ data: unknown }>(sql`
    SELECT public.f10_customer_read(${context.organizationId}::uuid,${context.sessionId},${id}::uuid,${filter}::jsonb) AS data
  `);
  return rows[0]?.data;
}

export async function writeCustomer({ tx, context }: TenantTransaction, command: CustomerCommand,
  id: string | null, address: string | null, input: object, requestId: string) {
  const { rows } = await tx.execute<{ data: unknown }>(sql`
    SELECT public.f10_customer_write(${context.organizationId}::uuid,${context.sessionId},${command},
      ${id}::uuid,${address}::uuid,${input}::jsonb,${requestId}) AS data
  `);
  return rows[0]?.data;
}
