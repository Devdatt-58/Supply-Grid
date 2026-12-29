import { apiSuccessSchema, fileReferenceSchema, jobListSchema, jobStatusSchema, privateDownloadSchema,
  type CsvMapping, type ExportJob } from "@supplygrid/contracts";
import { requestApi } from "@/lib/api-client";

const root = (organization:string): `/api/v1/organizations/${string}`=>`/api/v1/organizations/${organization}`;
export const jobsKey=(viewer:string,organization:string)=>["jobs",viewer,organization] as const;

export async function listJobs(org:string,after:string|null, signal:AbortSignal) {
  return (await requestApi(`${root(org)}/jobs${after ? `?after=${encodeURIComponent(after)}` : ""}`,
    apiSuccessSchema(jobListSchema),{signal})).data;
}

export async function readJob(org:string,id:string,signal:AbortSignal) {
  return (await requestApi(`${root(org)}/jobs/${id}`,apiSuccessSchema(jobStatusSchema),{signal})).data;
}

export async function uploadCatalogFile(org:string,file:File) {
  const digest=new Uint8Array(await crypto.subtle.digest("SHA-256",await file.arrayBuffer()));
  const sha256=Array.from(digest,byte=>byte.toString(16).padStart(2,"0")).join("");
  const {data:asset}=await requestApi(`${root(org)}/files/uploads`,apiSuccessSchema(fileReferenceSchema),{
    method:"POST",headers:{"Content-Type":"application/json"},
    body:JSON.stringify({name:file.name,purpose:"catalog-import",contentType:"text/csv",bytes:file.size,sha256}),
  });
  const body=new FormData();
  body.set("file",file);
  return (await requestApi(`${root(org)}/files/${asset.id}/complete`,apiSuccessSchema(fileReferenceSchema),{
    method:"POST",body,timeoutMs:20_000,
  })).data;
}

async function submit(org:string,path:string,body:object,key?:string) {
  return (await requestApi(`${root(org)}/${path}`,apiSuccessSchema(jobStatusSchema),{
    method:"POST",headers:{"Content-Type":"application/json",...(key ? {"Idempotency-Key":key} : {})},body:JSON.stringify(body),
  })).data;
}

export const requestExport = (org:string,input:ExportJob,key:string)=>submit(org,"exports/jobs",input,key);
export const requestPreview = (org:string,fileId:string,mapping:CsvMapping,currency:string,key:string)=>
  submit(org,"imports/preview-jobs",{fileId,mapping,currency},key);
export const confirmImport = (org:string,id:string)=>submit(org,"imports/confirmation-jobs",{previewJobId:id});
export const retryJob = (org:string,id:string,generation:number)=>submit(org,`jobs/${id}/replay`,{generation});

export async function getFileLink(org:string,id:string) {
  return (await requestApi(`${root(org)}/files/${id}/download`,apiSuccessSchema(privateDownloadSchema))).data;
}
