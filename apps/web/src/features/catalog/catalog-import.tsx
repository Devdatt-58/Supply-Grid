"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { csvFields, csvLimits, type CsvMapping } from "@supplygrid/contracts";
import { Button } from "@/components/ui/button";
import { TextField } from "@/components/ui/field";
import { Table, TableCell, TableHead } from "@/components/ui/table";
import { workspaceDataKey } from "@/features/organizations/organization-api";
import { controlClass, panelClass } from "@/features/organizations/workspace-fields";
import { confirmCsv, previewCsv, productError, readCsvHeader } from "./product-api";
import type { ProductWorkspace } from "./product-fields";

export const fieldLabels = {
  name: "Product name", sku: "SKU", unitCode: "Unit code", categoryCode: "Category code", brandCode: "Brand code", description: "Description",
  hsn: "HSN", barcode: "Barcode", packMultiple: "Pack multiple", purchasePrice: "Purchase price", sellingPrice: "Selling price",
  weightMg: "Weight (mg)", batchTracking: "Batch tracking", expiryTracking: "Expiry tracking",
};
const normalizeHeader = (value: string) => value.toLowerCase().replace(/[^a-z0-9]/g, "");

export function suggestColumnMapping(headers: string[]) {
  const mapping: CsvMapping = {};
  const assigned = new Set<number>();
  for (const key of csvFields) {
    const position = headers.findIndex((label, index) => !assigned.has(index) &&
      [normalizeHeader(key), normalizeHeader(fieldLabels[key])].includes(normalizeHeader(label)));
    if (position >= 0) { mapping[key] = position; assigned.add(position); }
  }
  return mapping;
}

export function CatalogImport({ workspace, viewer }: ProductWorkspace) {
  const client = useQueryClient();
  const [file, setFile] = useState<File | null>(null);
  const [currency, setCurrency] = useState(workspace.currency);
  const [mapping, setMapping] = useState<CsvMapping>({});
  const [validation, setValidation] = useState("");
  const header = useMutation({ mutationFn: (input: File) => readCsvHeader(workspace.id, input), onSuccess: ({ headers }) => {
    setMapping(suggestColumnMapping(headers));
  } });
  const preview = useMutation({ mutationFn: ({ source, map, expectedCurrency }: { source: File; map: CsvMapping; expectedCurrency: string }) =>
    previewCsv(workspace.id, source, map, expectedCurrency) });
  const confirm = useMutation({ mutationFn: (id: string) => confirmCsv(workspace.id, id), onSuccess: () =>
    client.invalidateQueries({ queryKey: workspaceDataKey(viewer, workspace.id) }) });
  const pending = header.isPending || preview.isPending || confirm.isPending;

  function upload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!file || file.size > csvLimits.bytes || !file.size) { setValidation("Choose a nonempty CSV file up to 2 MiB."); return; }
    setValidation("");
    setCurrency(workspace.currency);
    header.reset();
    preview.reset();
    confirm.reset();
    header.mutate(file);
  }

  if (confirm.data) return <section className={`${panelClass} space-y-3`}>
    <h2 className="text-lg font-semibold">Import result</h2>
    <p role="status">Imported {confirm.data.imported} {confirm.data.imported === 1 ? "product and 1 default SKU" : `products and ${confirm.data.imported} default SKUs`}.</p>
    <Button asChild><a href={`/${workspace.slug}/products`}>View products</a></Button>
  </section>;

  return <div className="space-y-4">
    <form className={`${panelClass} space-y-4`} onSubmit={upload}>
      <TextField label="CSV file" type="file" accept=".csv,text/csv" required disabled={pending} onChange={(event) => {
        setFile(event.target.files?.[0] ?? null); header.reset(); preview.reset(); confirm.reset(); setValidation("");
      }} description="UTF-8 CSV, up to 2 MiB and 1,000 data records." />
      {validation && <p role="alert" className="text-sm text-destructive">{validation}</p>}
      {header.isError && <p role="alert" className="text-sm text-destructive">{productError(header.error)}</p>}
      <Button type="submit" disabled={pending}>{header.isPending ? "Reading…" : "Map CSV columns"}</Button>
      <Button variant="outline" asChild><a href={`/${workspace.slug}/jobs/import`}>Import a large CSV</a></Button>
    </form>
    {header.data && file && <form className={`${panelClass} space-y-4`} onSubmit={(event) => {
      event.preventDefault(); confirm.reset(); preview.mutate({ source: file, map: mapping, expectedCurrency: currency });
    }}>
      <h2 className="text-lg font-semibold">Map CSV columns</h2>
      <p className="text-sm text-muted-foreground">Prices in this file are in {currency}.</p>
      {currency !== workspace.currency && <p role="status" className="text-sm">
        Workspace currency changed to {workspace.currency}. Map the file again to validate prices in the new currency.
      </p>}
      <div className="grid gap-4 sm:grid-cols-2">
        {csvFields.map((field) => <label key={field} className="grid min-w-0 gap-2 text-sm font-medium">{fieldLabels[field]}
          <select className={controlClass} value={mapping[field] ?? ""} disabled={pending} required={["name", "sku", "unitCode"].includes(field)}
            onChange={(event) => {
              const position = event.target.value;
              setMapping((old) => {
                const updated = { ...old };
                if (position === "") delete updated[field]; else updated[field] = Number(position);
                return updated;
              });
              preview.reset(); confirm.reset();
            }}>
            <option value="">Skip column</option>
            {header.data?.headers.map((name, index) => <option value={index} key={index}>{index + 1}. {name}</option>)}
          </select>
        </label>)}
      </div>
      {preview.isError && <p role="alert" className="text-sm text-destructive">{productError(preview.error)}</p>}
      <Button type="submit" disabled={pending}>{preview.isPending ? "Validating…" : "Validate and preview"}</Button>
    </form>}
    {preview.data && <section className={`${panelClass} space-y-3`}>
      <h2 className="text-lg font-semibold">Import validation</h2>
      <p role="status">{preview.data.records} records checked{preview.data.errors.length ? `, ${preview.data.errors.length} issues found` : ", ready to confirm"}.</p>
      {preview.data.id && preview.data.sample.length < preview.data.records && <p className="text-sm text-muted-foreground">Showing the first {preview.data.sample.length} validated records.</p>}
      {preview.data.errors.length > 0 && <Table label="Validation issues"><thead><tr>
        <TableHead>Record</TableHead><TableHead>Field</TableHead><TableHead>Issue</TableHead>
      </tr></thead><tbody>{preview.data.errors.map((error, index) => <tr key={index} className="border-t">
        <TableCell>{error.record}</TableCell><TableCell>{fieldLabels[error.field as keyof typeof fieldLabels] ?? error.field}</TableCell><TableCell>{error.issue}</TableCell>
      </tr>)}</tbody></Table>}
      {preview.data.sample.length > 0 && <Table label="Validated product sample"><thead><tr>
        <TableHead>Record</TableHead><TableHead>Product</TableHead><TableHead>SKU</TableHead>
      </tr></thead><tbody>{preview.data.sample.map((row) => <tr key={row.record} className="border-t">
        <TableCell>{row.record}</TableCell><TableCell>{row.name}</TableCell><TableCell>{row.sku}</TableCell>
      </tr>)}</tbody></Table>}
      {confirm.isError && <p role="alert" className="text-sm text-destructive">{productError(confirm.error)}</p>}
      {preview.data.id && <Button disabled={pending} onClick={() => { if (preview.data?.id) confirm.mutate(preview.data.id); }}>
        {confirm.isPending ? "Importing…" : `Confirm import of ${preview.data.records} ${preview.data.records === 1 ? "record" : "records"}`}
      </Button>}
    </section>}
  </div>;
}
