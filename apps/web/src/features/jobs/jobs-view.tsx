"use client";

import { useMutation,useQuery,useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useState } from "react";
import { csvIssueSchema,jobStatusSchema,type JobStatus,type OrganizationProfile } from "@supplygrid/contracts";
import { Button } from "@/components/ui/button";
import { EmptyState,ErrorState,LoadingState } from "@/components/ui/status-state";
import { Table,TableCell,TableHead } from "@/components/ui/table";
import { panelClass } from "@/features/organizations/workspace-fields";
import { ApiClientError } from "@/lib/api-client";
import { confirmImport,getFileLink,jobsKey,listJobs,readJob,retryJob } from "./jobs-api";

const labels: Record<JobStatus["type"],string>={"catalog.preview":"Import validation","catalog.import":"Catalog import","catalog.export":"Catalog export"};
const states: Record<JobStatus["state"],string>={pending:"Queued",running:"Processing",succeeded:"Complete",failed:"Failed"};
const active=(job:JobStatus)=>job.state==="pending"||job.state==="running";
const describe=(error:unknown)=>error instanceof ApiClientError ? error.publicMessage??"The service could not be reached." : "This action could not be completed.";

export function JobsView({workspace,viewer,id}:{workspace:OrganizationProfile;viewer:string;id?:string}) {
  if (!workspace.permissions.some((permission)=>permission==="product:import"||permission==="product:export")) {
    return <ErrorState title="Jobs unavailable" description="You do not have file processing access in this workspace." />;
  }
  const key=jobsKey(viewer,workspace.id);
  return id ? <JobDetail workspace={workspace} queryKey={key} id={id} /> : <JobList workspace={workspace} queryKey={key} />;
}

function JobList({workspace,queryKey}:{workspace:OrganizationProfile;queryKey:ReturnType<typeof jobsKey>}) {
  const [cursor,setCursor]=useState<string|null>(null);
  const query=useQuery({queryKey:[...queryKey,"list",cursor],queryFn:({signal})=>listJobs(workspace.id,cursor,signal),
    refetchInterval:(query)=>query.state.data?.items.some(active)?2_500:15_000,retry:false});
  const base=`/${workspace.slug}`;
  if (query.isPending) return <LoadingState label="Loading import and export activity…" />;
  if (query.isError) return <><ErrorState title="Jobs unavailable" description={describe(query.error)} />
    <Button variant="outline" onClick={()=>void query.refetch()}>Refresh jobs</Button></>;
  return <section className={`${panelClass} space-y-4`}>
    {workspace.permissions.includes("product:import") && <Button asChild><Link href={`${base}/jobs/import`} prefetch={false}>Import a large CSV</Link></Button>}
    {query.data.items.length===0 ? <EmptyState title="No jobs yet" description="Import previews and exports appear here after submission." /> :
      <Table label="Import and export activity"><thead><tr><TableHead>Job</TableHead><TableHead>Status</TableHead>
        <TableHead>Progress</TableHead><TableHead>Submitted</TableHead></tr></thead><tbody>
        {query.data.items.map(job=><tr key={job.id} className="border-t">
          <TableCell><Link className="font-medium underline" href={`${base}/jobs/${job.id}`} prefetch={false}>{labels[job.type]}</Link></TableCell>
          <TableCell>{states[job.state]}</TableCell><TableCell>{job.progress}%</TableCell>
          <TableCell>{new Date(job.createdAt).toLocaleString()}</TableCell>
        </tr>)}
      </tbody></Table>}
    <div className="flex flex-wrap gap-2">
      {cursor && <Button variant="outline" onClick={()=>setCursor(null)}>First page</Button>}
      {query.data.nextCursor && <Button variant="outline" onClick={()=>setCursor(query.data.nextCursor)}>Next page</Button>}
    </div>
  </section>;
}

function JobDetail({workspace,queryKey,id}:{workspace:OrganizationProfile;queryKey:ReturnType<typeof jobsKey>;id:string}) {
  const client=useQueryClient();
  const [next,setNext]=useState<string|null>(null);
  const query=useQuery({queryKey:[...queryKey,id],queryFn:({signal})=>readJob(workspace.id,id,signal),
    refetchInterval:(query)=>query.state.data&&active(query.state.data)?2_000:false,retry:false,refetchOnMount:"always"});
  const confirm=useMutation({mutationFn:()=>confirmImport(workspace.id,id),onSuccess:(job)=>{
    setNext(job.id); void client.invalidateQueries({queryKey});
  }});
  const retry=useMutation({mutationFn:(generation:number)=>retryJob(workspace.id,id,generation),
    onSuccess:()=>client.invalidateQueries({queryKey})});
  const download=useMutation({mutationFn:(fileId:string)=>getFileLink(workspace.id,fileId)});
  const base=`/${workspace.slug}`;
  if (query.isPending) return <LoadingState label="Checking job progress…" />;
  if (query.isError) return <><ErrorState title="Job unavailable" description={describe(query.error)} />
    <Button variant="outline" onClick={()=>void query.refetch()}>Refresh job</Button></>;
  const job=jobStatusSchema.parse(query.data);
  const result=job.result;
  const issues=csvIssueSchema.array().safeParse(result?.errors);
  const sample=Array.isArray(result?.sample) ? result.sample.filter((row):row is {record:number;name:string;sku:string}=>Boolean(row &&
    typeof row.record==="number"&&typeof row.name==="string"&&typeof row.sku==="string")) : [];
  return <section className={`${panelClass} space-y-4`}>
    <h2 className="text-lg font-semibold">{labels[job.type]}</h2>
    <p role="status">{states[job.state]} · {job.progress}%</p>
    <progress aria-label="Job progress" max={100} value={job.progress} className="w-full accent-primary" />
    {job.error && <ErrorState title="Processing failed" description={job.error==="authority_lost" ? "Your file processing access changed." :
      job.error==="invalid_input" ? "Check the source file, selections or import preview before resubmitting." : "The service could not complete this job."} />}
    {job.state==="failed"&&job.error!=="invalid_input"&&job.generation<10&&
      <Button disabled={retry.isPending} onClick={()=>retry.mutate(job.generation)}>Retry job</Button>}
    {typeof result?.records==="number" && <p>{result.records} records processed{typeof result.errorCount==="number"?` · ${result.errorCount} issues`:""}</p>}
    {typeof result?.imported==="number" && <p>{result.imported} {result.imported===1?"product":"products"} imported</p>}
    {issues.success && <Table label="Validation issues"><thead><tr><TableHead>Record</TableHead><TableHead>Field</TableHead>
      <TableHead>Issue</TableHead></tr></thead><tbody>{issues.data.map((issue,index)=><tr key={index} className="border-t">
        <TableCell>{issue.record}</TableCell><TableCell>{issue.field}</TableCell><TableCell>{issue.issue}</TableCell>
      </tr>)}</tbody></Table>}
    {sample.length>0&&<Table label="Validated product sample"><thead><tr><TableHead>Record</TableHead><TableHead>Product</TableHead>
      <TableHead>SKU</TableHead></tr></thead><tbody>{sample.map(row=><tr key={row.record} className="border-t">
        <TableCell>{row.record}</TableCell><TableCell>{row.name}</TableCell><TableCell>{row.sku}</TableCell>
      </tr>)}</tbody></Table>}
    {next ? <Button asChild><Link href={`${base}/jobs/${next}`} prefetch={false}>View import progress</Link></Button> :
      job.type==="catalog.preview"&&result?.ready===true&&<Button disabled={confirm.isPending} onClick={()=>confirm.mutate()}>Confirm validated import</Button>}
    {typeof result?.fileId==="string"&&<Button variant="outline" disabled={download.isPending} onClick={()=>download.mutate(result.fileId as string)}>
      Request download link</Button>}
    {download.data && <div className="space-y-2"><a className="font-medium underline" href={download.data.url} rel="noreferrer">Download private CSV</a>
      <p className="text-sm text-muted-foreground">The link expires at {new Date(download.data.expiresAt).toLocaleTimeString()}.</p></div>}
    {(retry.error||download.error||confirm.error)&&<ErrorState title="Job action unavailable" description={describe(retry.error??download.error??confirm.error)} />}
    <div><Button variant="ghost" asChild><Link href={`${base}/jobs`} prefetch={false}>Back to jobs</Link></Button></div>
  </section>;
}
