import { sql } from "drizzle-orm";
import type { Database } from "./client.js";
import type { TenantTransaction } from "./tenant.js";

type Executor = Pick<Database, "execute">;

export async function submitJob({tx,context}: TenantTransaction, type: string, key: string, requestId: string, payload: object) {
  const result = await tx.execute<{ value: unknown }>(sql`SELECT public.f12_job_submit(${context.organizationId}::uuid,
    ${context.sessionId},${type},${key},${requestId},${JSON.stringify(payload)}::jsonb) AS value`);
  return result.rows[0]?.value;
}

export async function readJobs({tx,context}: TenantTransaction, id: string | null, after: string | null, type: string | null) {
  const result = await tx.execute<{ value: unknown }>(sql`SELECT value FROM public.f12_job_status(${context.organizationId}::uuid,
    ${context.sessionId},${id}::uuid,${after}::uuid,${type}) AS value`);
  return result.rows.map((row)=>row.value);
}

export async function replayJob({tx,context}: TenantTransaction, id: string, generation: number, requestId: string) {
  const result = await tx.execute<{value:unknown}>(sql`SELECT public.f12_job_replay(${context.organizationId}::uuid,
    ${context.sessionId},${id}::uuid,${generation},${requestId}) AS value`);
  return result.rows[0]?.value;
}

export type QueuedJob = { id: string; type: string; generation: number; attempt: number; token: string };
export type Execution = { id: string; organizationId: string; actorId: string|null; sessionId: string|null;
  requestId: string; payloadVersion: number; payload: unknown; type: string; attempt: number; token: string };
export type JobFailure = "authority_lost" | "invalid_input" | "resource_unavailable" | "retry_exhausted";

export async function claimJobs(db: Executor, limit: number,types?:readonly string[]) {
  const query = types ? sql`SELECT * FROM public.f13_queue_claim(${sql.param(types)}::text[],${limit})`
    : sql`SELECT * FROM public.f12_job_claim(${limit})`;
  return (await db.execute<QueuedJob>(query)).rows;
}

export async function acknowledgeJob(db: Executor, id: string, token: string, ack: boolean) {
  await db.execute(sql`SELECT public.f12_job_publish(${id}::uuid,${token}::uuid,${ack})`);
}

export async function beginJob(db: Executor, job: {jobId:string; generation:number; attempt:number}) {
  return (await db.execute<{value:Execution|null}>(sql`SELECT public.f12_job_start(${job.jobId}::uuid,
    ${job.generation},${job.attempt}) AS value`)).rows[0]?.value;
}

export async function lockJob(db: Executor, job: Execution) {
  return (await db.execute<{locked:boolean}>(sql`SELECT public.f12_job_lock(${job.id}::uuid,${job.token}::uuid) AS locked`)).rows[0]?.locked === true;
}

export async function recordJobProgress(db: Executor, job: Execution, progress: number) {
  await db.execute(sql`SELECT public.f12_job_progress(${job.id}::uuid,${job.token}::uuid,${progress})`);
}

export async function finishJob(db: Executor, job: Execution, result: object|null, error: JobFailure|null, retry: boolean) {
  const outcome = await db.execute<{applied:boolean}>(sql`SELECT public.f12_job_finish(${job.id}::uuid,${job.token}::uuid,
    ${result===null ? null : JSON.stringify(result)}::jsonb,${error},${retry}) AS applied`);
  return outcome.rows[0]?.applied === true;
}

export async function recoverJobs(db: Executor) {
  return (await db.execute<{count:number}>(sql`SELECT public.f12_job_recover() AS count`)).rows[0]?.count ?? 0;
}

export async function claimOutbox(db: Executor, limit: number) {
  return (await db.execute<{event_id:string;job_id:string;lease_token:string;generation:number;attempt:number}>(
    sql`SELECT * FROM public.f12_outbox_claim(${limit})`)).rows;
}

export async function acknowledgeOutbox(db: Executor,eventId: string,token: string, ack: boolean) {
  return (await db.execute<{applied:boolean}>(sql`SELECT public.f12_outbox_ack(${eventId}::uuid,${token}::uuid,${ack}) AS applied`))
    .rows[0]?.applied === true;
}
