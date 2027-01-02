import { sql } from "drizzle-orm";
import type { Database } from "./client.js";
import type { Execution } from "./jobs.js";
import type { TenantTransaction } from "./tenant.js";

type Executor = Pick<Database, "execute">;

export async function readAnalytics({ context, tx }: TenantTransaction, report: string, filters: object, page: number) {
  return (await tx.execute<{ value: unknown }>(sql`SELECT public.f17_read(${context.organizationId}::uuid,
    ${context.sessionId},${report},${JSON.stringify(filters)}::jsonb,${page}) AS value`)).rows[0]?.value;
}

export async function submitReport({ context, tx }: TenantTransaction, input: object, key: string, request: string) {
  return (await tx.execute<{ value: unknown }>(sql`SELECT public.f17_submit(${context.organizationId}::uuid,
    ${context.sessionId},${JSON.stringify(input)}::jsonb,${key},${request}) AS value`)).rows[0]?.value;
}

export async function reportExportInput(db: Executor, job: Execution) {
  return (await db.execute<{ value: unknown }>(sql`SELECT public.f17_export_input(${job.id}::uuid,${job.token}::uuid) AS value`)).rows[0]?.value;
}

export async function stageReportFile(db: Executor, job: Execution, content: string, metadata: object) {
  return (await db.execute<{ value: unknown }>(sql`SELECT public.f17_stage_file(${job.id}::uuid,${job.token}::uuid,
    ${content},${JSON.stringify(metadata)}::jsonb) AS value`)).rows[0]?.value;
}

export async function finishReportFile(db: Executor, job: Execution, id: string) {
  return (await db.execute<{ applied: boolean }>(sql`SELECT public.f17_finish_file(${job.id}::uuid,${job.token}::uuid,${id}::uuid) AS applied`))
    .rows[0]?.applied===true;
}
