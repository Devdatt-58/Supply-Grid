import {sql} from "drizzle-orm";
import type {Database} from "./client.js";
import type {Execution} from "./jobs.js";
import type {TenantTransaction} from "./tenant.js";

type Executor=Pick<Database,"execute">;
type AssetInput={name:string;bytes:number;sha256:string};

export async function createUpload({tx,context}:TenantTransaction,input:AssetInput) {
  return (await tx.execute<{value:unknown}>(sql`SELECT public.f12_file_create(${context.organizationId}::uuid,${context.sessionId},
    ${input.name},${input.bytes},${input.sha256}) AS value`)).rows[0]?.value;
}

export async function accessFile({tx,context}:TenantTransaction,id:string,action:"put"|"complete"|"download"|"preview") {
  return (await tx.execute<{value:unknown}>(sql`SELECT public.f12_file_access(${context.organizationId}::uuid,${context.sessionId},
    ${id}::uuid,${action}) AS value`)).rows[0]?.value;
}

export async function readJobFile(db:Executor,job:Execution) {
  return (await db.execute<{value:unknown}>(sql`SELECT public.f12_file_job_input(${job.id}::uuid,${job.token}::uuid) AS value`)).rows[0]?.value;
}

export async function prepareFileResult(db:Executor,job:Execution,input:Omit<AssetInput,"name"> & {
  purpose:"catalog-export"|"import-report";canCost:boolean;canSell:boolean;
}) {
  return (await db.execute<{value:unknown}>(sql`SELECT public.f12_file_result(${job.id}::uuid,${job.token}::uuid,${input.purpose},
    ${input.bytes},${input.sha256},${input.canCost},${input.canSell}) AS value`)).rows[0]?.value;
}

export async function readyFileResult(db:Executor,job:Execution,id:string) {
  return (await db.execute<{applied:boolean}>(sql`SELECT public.f12_file_result_ready(${job.id}::uuid,${job.token}::uuid,${id}::uuid) AS applied`))
    .rows[0]?.applied===true;
}

export async function listExpiredFiles(db:Executor,limit:number) {
  return (await db.execute<{id:string;key:string}>(sql`SELECT * FROM public.f12_file_cleanup(${limit})`)).rows;
}

export async function acknowledgeFileDeletion(db:Executor,id:string) {
  await db.execute(sql`SELECT public.f12_file_cleaned(${id}::uuid)`);
}

export async function previewJobRows(db:Executor,job:Execution,rows:object[]) {
  return (await db.execute<{value:unknown}>(sql`SELECT public.f12_catalog_preview(${job.id}::uuid,${job.token}::uuid,
    ${JSON.stringify(rows)}::jsonb) AS value`)).rows[0]?.value;
}

export async function confirmJobRows(db:Executor,job:Execution) {
  return (await db.execute<{value:unknown}>(sql`SELECT public.f12_catalog_confirm(${job.id}::uuid,${job.token}::uuid) AS value`)).rows[0]?.value;
}

export async function queryJobExport(db:Executor,job:Execution,filters:object,includeCost:boolean) {
  return (await db.execute<{value:unknown}>(sql`SELECT public.f12_catalog_export(${job.id}::uuid,${job.token}::uuid,
    ${JSON.stringify(filters)}::jsonb,${includeCost}) AS value`)).rows[0]?.value;
}
