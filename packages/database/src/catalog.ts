import { sql } from "drizzle-orm";
import type { TenantTransaction } from "./tenant.js";

type MasterKind = "units" | "categories" | "brands";

export async function listCatalogMasters({ tx, context }: TenantTransaction, kind: MasterKind,
  query: { after?: string; search?: string; activeOnly: boolean }) {
  const result = await tx.execute<{ item: unknown }>(sql`
    SELECT item FROM public.f05_list_masters(${context.organizationId}::uuid, ${context.sessionId},
      ${kind}, ${query.after ?? null}::uuid, ${query.search ?? null}, ${query.activeOnly}) AS item
  `);
  return result.rows.map(({ item }) => item);
}

export async function writeCatalogMaster({ tx, context }: TenantTransaction, kind: MasterKind,
  input: object, requestId: string, edit?: { id: string; version: number }) {
  const { rows } = await tx.execute<{ id: string }>(sql`
    SELECT public.f05_write_master(${context.organizationId}::uuid, ${context.sessionId}, ${kind},
      ${edit?.id ?? null}::uuid, ${edit?.version ?? null}::integer, ${JSON.stringify(input)}::jsonb, ${requestId}) AS id
  `);
  if (!rows[0]) throw new Error("Catalog write returned no identifier.");
  return rows[0];
}
