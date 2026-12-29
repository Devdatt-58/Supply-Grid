
import { sql } from "drizzle-orm";
import type { Database } from "./client.js";
import type { Execution } from "./jobs.js";
import type { TenantTransaction } from "./tenant.js";

type Executor = Pick<Database, "execute">;

export async function submitIntelligence({ tx, context }: TenantTransaction, type: string, key: string, requestId: string, input: object) {
  return (await tx.execute<{ value: unknown }>(sql`SELECT public.f14_submit(${context.organizationId}::uuid,
    ${context.sessionId},${type},${key},${requestId},${JSON.stringify(input)}::jsonb) AS value`)).rows[0]?.value;
}

export async function readForecast({ tx, context }: TenantTransaction, warehouse: string, variant: string, horizon: number, runId: string | null) {
  return (await tx.execute<{ value: unknown }>(sql`SELECT public.f14_read(${context.organizationId}::uuid,
    ${context.sessionId},${warehouse}::uuid,${variant}::uuid,${horizon},${runId}::uuid) AS value`)).rows[0]?.value;
}

export async function intelligenceJob(db: Executor, job: Execution,
  operation: "asset" | "stage" | "confirm" | "training", data?: object) {
  const args = sql`${job.id}::uuid,${job.token}::uuid`;
  const query = {
    asset: sql`public.f14_import_asset(${args})`,
    stage: sql`public.f14_stage_demand(${args},${JSON.stringify(data ?? null)}::jsonb)`,
    confirm: sql`public.f14_confirm_demand(${args})`,
    training: sql`public.f14_training(${args})`,
  }[operation];
  return (await db.execute<{ value: unknown }>(sql`SELECT ${query} AS value`)).rows[0]?.value;
}

export async function publishForecast(db: Executor, job: Execution, input: object, result: object) {
  return (await db.execute<{ applied: boolean }>(sql`SELECT public.f14_publish(${job.id}::uuid,${job.token}::uuid,
    ${JSON.stringify(input)}::jsonb,${JSON.stringify(result)}::jsonb) AS applied`)).rows[0]?.applied === true;
}

export async function scheduleForecasts(db: Executor, shard: number) {
  await db.execute(sql`SELECT public.f14_schedule(${shard})`);
}
