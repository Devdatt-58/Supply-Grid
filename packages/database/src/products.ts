import { sql } from "drizzle-orm";
import type { TenantTransaction } from "./tenant.js";

const json = (value: unknown) => value === null ? null : JSON.stringify(value);

export async function runProductCommand({ tx, context }: TenantTransaction, action: string, id: string | null,
  input: unknown, requestId: string, key: string | null) {
  const { rows } = await tx.execute<{ result: unknown }>(sql`SELECT public.f05_product_command(
    ${context.organizationId}::uuid,${context.sessionId},${action},${id}::uuid,${json(input)}::jsonb,${requestId},${key}) AS result`);
  return rows[0]?.result;
}

export async function getCatalogProduct({ tx, context }: TenantTransaction, kind: string, id: string | null, after: string | null, code: string | null) {
  const { rows } = await tx.execute<{ result: unknown }>(sql`SELECT public.f05_read_product(
    ${context.organizationId}::uuid,${context.sessionId},${kind},${id}::uuid,${after}::uuid,${code}) AS result`);
  return rows[0]?.result;
}

export async function queryCatalogProducts({ tx, context }: TenantTransaction, filters: object, cursor: object | null,
  exporting = false, includeCost = false) {
  const { rows } = await tx.execute<{ result: unknown }>(sql`SELECT public.f05_list_products(
    ${context.organizationId}::uuid,${context.sessionId},${json(filters)}::jsonb,${json(cursor)}::jsonb,${exporting},${includeCost}) AS result`);
  return rows[0]?.result;
}

export async function runCatalogImport({ tx, context }: TenantTransaction, action: "preview" | "confirm" | "status",
  id: string | null, input: unknown, requestId: string) {
  const { rows } = await tx.execute<{ result: unknown }>(sql`SELECT public.f05_import(
    ${context.organizationId}::uuid,${context.sessionId},${action},${id}::uuid,${json(input)}::jsonb,${requestId}) AS result`);
  return rows[0]?.result;
}
