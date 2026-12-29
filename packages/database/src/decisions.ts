
import { sql } from "drizzle-orm";
import type { Database } from "./client.js";
import type { Execution } from "./jobs.js";
import type { TenantTransaction } from "./tenant.js";

type Executor = Pick<Database, "execute">;

export async function readDecisions({ tx, context }: TenantTransaction, warehouse: string, variant: string | null, id: string | null, history: boolean) {
  return (await tx.execute<{ value: unknown }>(sql`SELECT public.f15_read(${context.organizationId}::uuid,
    ${context.sessionId},${warehouse}::uuid,${variant}::uuid,${id}::uuid,${history}) AS value`)).rows[0]?.value;
}

export async function saveDecisionPolicy({ tx, context }: TenantTransaction, warehouse: string, variant: string, policy: object) {
  return (await tx.execute<{ value: { revision: number } }>(sql`SELECT public.f15_policy(${context.organizationId}::uuid,
    ${context.sessionId},${warehouse}::uuid,${variant}::uuid,${JSON.stringify(policy)}::jsonb) AS value`)).rows[0]?.value;
}

export async function decisionInput(db: Executor, job: Execution) {
  return (await db.execute<{ value: unknown }>(sql`SELECT public.f15_job_input(${job.id}::uuid,${job.token}::uuid) AS value`)).rows[0]?.value;
}

export async function publishDecisions(db: Executor, job: Execution, input: object, result: object) {
  return (await db.execute<{ applied: boolean }>(sql`SELECT public.f15_publish(${job.id}::uuid,${job.token}::uuid,
    ${JSON.stringify(input)}::jsonb,${JSON.stringify(result)}::jsonb) AS applied`)).rows[0]?.applied === true;
}

export async function scheduleDecisions(db: Executor, shard: number) {
  await db.execute(sql`SELECT public.f15_schedule(${shard})`);
}
