import {sql} from "drizzle-orm";
import type {Database} from "./client.js";
import type {Execution} from "./jobs.js";

type Executor=Pick<Database,"execute">;

export async function scheduleMaintenance(db:Executor,shard:number) {
  return (await db.execute<{count:number}>(sql`SELECT public.f12_schedule(${shard}) AS count`)).rows[0]?.count??0;
}

export async function executeMaintenance(db:Executor,job:Execution) {
  return (await db.execute<{result:Record<string,unknown>}>(sql`SELECT public.f12_maintenance_run(${job.id}::uuid,${job.token}::uuid) AS result`))
    .rows[0]?.result;
}
