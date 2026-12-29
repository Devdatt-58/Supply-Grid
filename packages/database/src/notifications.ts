import {sql} from "drizzle-orm";
import type {Database} from "./client.js";
import type {Execution} from "./jobs.js";
import type {TenantTransaction} from "./tenant.js";

type Executor=Pick<Database,"execute">;
export async function notificationInbox({tx,context}:TenantTransaction,view:string,item:string|null,state:string,type:string|null) {
  return (await tx.execute<{value:unknown}>(sql`SELECT public.f13_inbox(${context.organizationId}::uuid,${context.sessionId},
    ${view},${item}::uuid,${state},${type}) AS value`)).rows[0]?.value;
}
export async function notificationPreferences({tx,context}:TenantTransaction,input?:{type:string;channel:string;enabled:boolean}) {
  return (await tx.execute<{value:unknown}>(sql`SELECT public.f13_preferences(${context.organizationId}::uuid,${context.sessionId},
    ${input?.type??null},${input?.channel??null},${input?.enabled??null}) AS value`)).rows[0]?.value;
}
export async function consumeNotice(db:Executor,job:Execution) {
  await db.execute(sql`SELECT public.f13_consume(${job.id}::uuid,${job.token}::uuid)`);
}
export async function scanNotices(db:Executor,job:Execution) {
  return (await db.execute<{n:number}>(sql`SELECT public.f13_scan(${job.id}::uuid,${job.token}::uuid) AS n`)).rows[0]?.n??0;
}
export async function prepareNoticeMail(db:Executor,job:Execution) {
  return (await db.execute<{value:{id:string;email:string;type:string}|null}>(
    sql`SELECT public.f13_mail_prepare(${job.id}::uuid,${job.token}::uuid) AS value`)).rows[0]?.value;
}
export async function finishNoticeMail(db:Executor,job:Execution,state:"accepted"|"suppressed"|"failed") {
  await db.execute(sql`SELECT public.f13_mail_finish(${job.id}::uuid,${job.token}::uuid,${state})`);
}

export async function realtimeState({tx,context}:TenantTransaction) {
  return (await tx.execute<{value:{warehouses:string[];hints:Record<string,string|null>}}>(
    sql`SELECT public.f13_socket_state(${context.organizationId}::uuid,${context.sessionId}) AS value`)).rows[0]?.value;
}
