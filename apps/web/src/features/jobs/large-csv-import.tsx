"use client";

import { useMutation } from "@tanstack/react-query";
import Link from "next/link";
import { useState } from "react";
import { csvFields,csvLimits,fileLimits,type CsvMapping,type FileReference,type OrganizationProfile } from "@supplygrid/contracts";
import { Button } from "@/components/ui/button";
import { TextField } from "@/components/ui/field";
import { ErrorState } from "@/components/ui/status-state";
import { fieldLabels,suggestColumnMapping } from "@/features/catalog/catalog-import";
import { productError } from "@/features/catalog/product-api";
import { controlClass,panelClass } from "@/features/organizations/workspace-fields";
import { requestPreview,uploadCatalogFile } from "./jobs-api";

async function firstRecord(file: File) {
  const prefix=await file.slice(0,128*1024).text();
  const headers: string[]=[];
  let value="";
  let quoted=false;
  for (let index=0;index<prefix.length;index++) {
    const char=prefix[index];
    if (char==='"'&&quoted&&prefix[index+1]==='"') { value+='"'; index++; }
    else if (char==='"') quoted=!quoted;
    else if (!quoted&&(char===","||char==="\r"||char==="\n")) {
      headers.push(value.trim()); value="";
      if (char!==",") {
        if (headers.length>csvLimits.columns||headers.some((header)=>!header)) break;
        return headers;
      }
    } else value+=char;
  }
  throw new Error("The CSV needs a valid header and at least one data row.");
}

export function LargeCsvImport({workspace}:{workspace:OrganizationProfile}) {
  const [file,setFile]=useState<File|null>(null);
  const [asset,setAsset]=useState<FileReference|null>(null);
  const [mapping,setMapping]=useState<CsvMapping>({});
  const [key,setKey]=useState("");
  const base=`/${workspace.slug}`;
  const read=useMutation({mutationFn:async (file:File)=>{
    if (!file.size||file.size>fileLimits.importBytes) throw new Error("Choose a nonempty CSV file up to 4 MiB.");
    return firstRecord(file);
  },onSuccess:(headers)=>setMapping(suggestColumnMapping(headers))});
  const preview=useMutation({mutationFn:async ()=>{
    if (!file||!key) throw new Error("Choose a CSV file first.");
    const upload=asset??await uploadCatalogFile(workspace.id,file);
    setAsset(upload);
    return requestPreview(workspace.id,upload.id,mapping,workspace.currency,key);
  }});
  if (!workspace.permissions.includes("product:import")) return <ErrorState title="Import unavailable" description="You do not have import permission in this workspace." />;
  return <div className="space-y-4">
    <form className={`${panelClass} space-y-4`} onSubmit={(event)=>{
      event.preventDefault();
      if (file) { preview.reset(); setKey(crypto.randomUUID()); read.mutate(file); }
    }}>
      <TextField type="file" label="CSV file" accept=".csv,text/csv" required disabled={preview.isPending} onChange={(event)=>{
        setFile(event.target.files?.[0]??null);setAsset(null);read.reset();preview.reset();
      }} description="UTF-8 CSV, up to 4 MiB and 3,000 data records." />
      {read.error&&<p role="alert" className="text-sm text-destructive">{read.error.message}</p>}
      <Button type="submit" disabled={read.isPending||preview.isPending}>Map CSV columns</Button>
    </form>
    {read.data&&<form className={`${panelClass} space-y-4`} onSubmit={(event)=>{
      event.preventDefault();preview.mutate();
    }}>
      <h2 className="text-lg font-semibold">Map CSV columns</h2>
      <p className="text-sm text-muted-foreground">Prices in this file are in {workspace.currency}.</p>
      <div className="grid gap-4 sm:grid-cols-2">{csvFields.map((field)=><label key={field} className="grid gap-2 text-sm font-medium">
        {fieldLabels[field]}<select className={controlClass} disabled={preview.isPending} value={mapping[field]??""}
          required={["name","sku","unitCode"].includes(field)} onChange={(event)=>{
            const position=event.target.value;
            setMapping((current)=>{const updated={...current}; if (position==="") delete updated[field]; else updated[field]=Number(position);return updated;});
            preview.reset();setKey(crypto.randomUUID());
          }}>
          <option value="">Skip column</option>
          {read.data?.map((header,index)=><option key={index} value={index}>{index+1}. {header}</option>)}
        </select>
      </label>)}</div>
      {preview.error&&<p role="alert" className="text-sm text-destructive">{productError(preview.error)}</p>}
      {preview.data?<Button asChild><Link href={`${base}/jobs/${preview.data.id}`} prefetch={false}>View validation progress</Link></Button>:
        <Button type="submit" disabled={preview.isPending}>{preview.isPending?"Submitting…":"Validate and preview"}</Button>}
    </form>}
  </div>;
}
