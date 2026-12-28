"use client";

import { useMutation, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { openingStockCsvFields, openingStockCsvLimits, openingStockSchema } from "@supplygrid/contracts";
import { Button } from "@/components/ui/button";
import { TextField } from "@/components/ui/field";
import { Table, TableCell, TableHead } from "@/components/ui/table";
import { listProducts } from "@/features/catalog/product-api";
import { panelClass } from "@/features/organizations/workspace-fields";
import { inventoryCsvHeaders, inventoryCsvPreview, inventoryKey } from "./inventory-api";
import { exact, field, InventoryFeedback, StockSelect, useInventoryCommand, WarehouseField, type InventoryProps } from "./inventory-fields";

export function OpeningStockForm(props: InventoryProps) {
  const [csv, setCsv] = useState(false);
  return <>
    <nav className="flex flex-wrap gap-2" aria-label="Opening stock method">
      <Button type="button" variant={csv ? "outline" : "default"} aria-pressed={!csv} onClick={() => setCsv(false)}>Enter opening stock</Button>
      <Button type="button" variant={csv ? "default" : "outline"} aria-pressed={csv} onClick={() => setCsv(true)}>Import CSV</Button>
    </nav>
    {csv ? <OpeningCsv {...props} /> : <OpeningEntry {...props} />}
  </>;
}

function OpeningEntry(props: InventoryProps) {
  const { workspace, viewer } = props;
  const [warehouseId, warehouse] = useState("");
  const [skuSearch, search] = useState("");
  const [invalid, setInvalid] = useState<Error>();
  const receive = useInventoryCommand(props);
  const options = useQuery({
    queryKey: [...inventoryKey(viewer, workspace.id), "opening-skus", skuSearch], retry: false, refetchOnMount: "always",
    queryFn: ({ signal }) => listProducts(workspace.id, { status: "active", direction: "asc", sort: "sku", search: skuSearch.trim() }, "", signal),
  });
  const submit = (form: FormData) => {
    setInvalid(undefined);
    const cost = field(form, "unitCost");
    const result = openingStockSchema.safeParse({
      confirmed: form.has("confirmed"), source: field(form, "source"), reason: field(form, "reason"),
      line: { warehouseId, variantId: field(form, "variant"), basis: field(form, "basis"),
        accepted: field(form, "accepted"), quarantined: field(form, "quarantined") || "0",
        batchCode: field(form, "batchCode") || undefined, expiresOn: field(form, "expiresOn") || undefined,
        manufacturedOn: field(form, "manufacturedOn") || undefined, unitCost: cost || undefined,
        currency: cost ? workspace.currency : undefined },
    });
    if (!result.success) { setInvalid(new Error("Select a warehouse and SKU and check the quantities, metadata and confirmation.")); return; }
    receive.mutate({ action: "opening-stock", input: result.data });
  };
  return <form className={`${panelClass} space-y-4`} onSubmit={(event) => {
    event.preventDefault(); submit(new FormData(event.currentTarget));
  }}>
    <div className="grid gap-4 sm:grid-cols-2">
      <WarehouseField {...props} value={warehouseId} onChange={warehouse} required />
      <TextField label="Find an active SKU" value={skuSearch} maxLength={120} onChange={(event) => search(event.currentTarget.value)} />
      <StockSelect label="SKU" name="variant" required><option value="">Choose SKU</option>
        {options.isFetchedAfterMount && !options.isError && options.data?.items.map((item) =>
          <option key={item.id} value={item.id}>{item.sku} · {item.name} ({item.unitName})</option>)}
      </StockSelect>
      <StockSelect label="Quantity basis" name="basis"><option value="unit">Catalog unit</option>
        <option value="pack">Pack</option><option value="base">Canonical base unit</option>
      </StockSelect>
      <TextField label="Accepted quantity" name="accepted" inputMode="decimal" required maxLength={29} />
      <TextField label="Quarantined quantity" name="quarantined" inputMode="decimal" defaultValue="0" maxLength={29} />
      <TextField label="Batch code" name="batchCode" maxLength={64} />
      <TextField label="Manufacturing date" name="manufacturedOn" type="date" />
      <TextField label="Expiry date" name="expiresOn" type="date" />
      <TextField label={`Unit cost per catalog unit (${workspace.currency})`} name="unitCost" inputMode="decimal" maxLength={19} />
      <TextField label="Opening stock source" name="source" required maxLength={120} />
      <TextField label="Reason" name="reason" required maxLength={400} />
    </div>
    <label className="flex items-start gap-2 text-sm"><input type="checkbox" name="confirmed" required />
      I verified the physical stock and batch details.</label>
    <Button disabled={receive.isPending || options.isError} type="submit">{receive.isPending ? "Recording…" : "Confirm opening stock"}</Button>
    <InventoryFeedback error={invalid ?? receive.error ?? options.error} success={receive.isSuccess ? "Opening stock recorded." : undefined} />
  </form>;
}

const csvLabels = {
  sku: "SKU", basis: "Quantity basis", accepted: "Accepted quantity", quarantined: "Quarantined quantity",
  batchCode: "Batch code", manufacturedOn: "Manufacturing date", expiresOn: "Expiry date", unitCost: "Unit cost",
};

function OpeningCsv(props: InventoryProps) {
  const { workspace } = props;
  const [warehouseId, warehouse] = useState("");
  const [file, setFile] = useState<File>();
  const inspect = useMutation({ mutationFn: (value: File) => inventoryCsvHeaders(workspace.id, value) });
  const preview = useMutation({ mutationFn: ({ upload, fields }: { upload: File; fields: Record<string, string> }) =>
    inventoryCsvPreview(workspace.id, upload, fields) });
  const confirm = useInventoryCommand(props);
  const [checked, setChecked] = useState(false);
  const [invalid, setInvalid] = useState<Error>();
  const onFile = (next?: File) => {
    preview.reset(); confirm.reset(); inspect.reset(); setChecked(false); setFile(undefined); setInvalid(undefined);
    if (!next) return;
    if (!next.size || next.size > openingStockCsvLimits.bytes) { setInvalid(new Error("Choose a CSV file up to 256 KiB.")); return; }
    setFile(next); inspect.mutate(next);
  };
  const map = (form: FormData) => {
    if (!file || !inspect.data) return;
    const selection = Object.fromEntries(openingStockCsvFields.flatMap((key) => {
      const column = field(form, key);
      return column === "" ? [] : [[key, Number(column)]];
    }));
    setChecked(false); confirm.reset();
    preview.mutate({ upload: file, fields: { mapping: JSON.stringify(selection), warehouseId,
      source: field(form, "source"), reason: field(form, "reason"), currency: workspace.currency } });
  };
  return <section className={`${panelClass} space-y-4`} aria-label="Opening stock CSV">
    <TextField label="Opening stock CSV file" type="file" accept=".csv,text/csv" disabled={inspect.isPending || preview.isPending || confirm.isPending}
      description="Up to 250 rows. Quantity basis must be base, unit or pack."
      onChange={(event) => onFile(event.currentTarget.files?.[0])} />
    {inspect.data && <form className="space-y-4" onSubmit={(event) => { event.preventDefault(); map(new FormData(event.currentTarget)); }}>
      <div className="grid gap-4 sm:grid-cols-2">
        <WarehouseField {...props} required value={warehouseId} onChange={(value) => { warehouse(value); preview.reset(); }} />
        <TextField label="Opening stock source" name="source" required maxLength={120} />
        <TextField label="Reason" name="reason" required maxLength={400} />
        {openingStockCsvFields.map((key) => <StockSelect key={key} label={`Map ${csvLabels[key]}`} name={key}
          required={key === "sku" || key === "basis" || key === "accepted"}>
          <option value="">Choose column</option>
          {inspect.data!.headers.map((label, index) => <option key={index} value={index}>{label}</option>)}
        </StockSelect>)}
      </div>
      <Button type="submit" variant="outline" disabled={preview.isPending || confirm.isPending}>Preview opening stock</Button>
    </form>}
    {preview.data && !confirm.isSuccess && <div className="space-y-3">
      <h2 className="font-semibold">Review opening stock preview</h2>
      <p className="text-sm text-muted-foreground">{preview.data.count} rows · expires {new Date(preview.data.expiresAt).toLocaleTimeString()}</p>
      <Table label="Opening stock preview">
        <thead><tr><TableHead>SKU</TableHead><TableHead>Batch</TableHead><TableHead>Accepted in base units</TableHead><TableHead>Quarantined in base units</TableHead></tr></thead>
        <tbody>{preview.data.items.map((row) => <tr key={`${row.sku}:${row.batchCode ?? ""}`}>
          <TableCell>{row.sku}</TableCell><TableCell>{row.batchCode ?? "—"}</TableCell>
          <TableCell>{exact(row.accepted)}</TableCell><TableCell>{exact(row.quarantined)}</TableCell>
        </tr>)}</tbody>
      </Table>
      <label className="flex gap-2 text-sm"><input type="checkbox" checked={checked} onChange={(event) => setChecked(event.currentTarget.checked)} />
        I verified the mapped quantities and batch details.</label>
      <Button disabled={!checked || confirm.isPending} onClick={() => preview.data && confirm.mutate({
        action: `opening-stock/imports/${preview.data.id}/confirm`, input: { confirmed: true },
      })}>{confirm.isPending ? "Importing…" : "Confirm stock import"}</Button>
    </div>}
    <InventoryFeedback error={invalid ?? inspect.error ?? preview.error ?? confirm.error}
      success={confirm.isSuccess ? `Opening stock imported for ${confirm.data.count} rows.` : undefined} />
  </section>;
}
