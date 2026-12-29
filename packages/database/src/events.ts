import {sql} from "drizzle-orm";
import type {Database} from "./client.js";
import type {Execution} from "./jobs.js";

type Executor = Pick<Database,"execute">;

export async function readJobEvent(db:Executor,job:Execution) {
  return (await db.execute<{event:unknown}>(sql`SELECT public.f12_event_read(${job.id}::uuid,${job.token}::uuid) AS event`))
    .rows[0]?.event;
}

export async function dispatchJobEvent(db:Executor,job:Execution) {
  await db.execute(sql`SELECT public.f12_event_fanout(${job.id}::uuid,${job.token}::uuid)`);
}

export async function observeJobEvent(db:Executor,job:Execution) {
  await db.execute(sql`SELECT public.f12_event_observe(${job.id}::uuid,${job.token}::uuid)`);
}
