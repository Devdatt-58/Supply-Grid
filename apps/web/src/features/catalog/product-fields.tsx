"use client";

import { useQuery } from "@tanstack/react-query";
import { useDeferredValue, useId, useState } from "react";
import type { CatalogKind, OrganizationProfile, ProductDetail, VariantView } from "@supplygrid/contracts";
import { Button } from "@/components/ui/button";
import { TextField } from "@/components/ui/field";
import { controlClass } from "@/features/organizations/workspace-fields";
import { workspaceDataKey } from "@/features/organizations/organization-api";
import { catalogList } from "./catalog-api";

export type ProductWorkspace = { workspace: OrganizationProfile; viewer: string };
type Fields = ProductWorkspace & { errors: Record<string, string> };

export function CatalogPicker({ workspace, viewer, kind, label, name, initialId, initialName, required = false }: ProductWorkspace & {
  kind: CatalogKind; label: string; name: string; initialId?: string | null; initialName?: string | null; required?: boolean;
}) {
  const id = useId();
  const [selected, setSelected] = useState({ id: initialId ?? "", name: initialName ?? "Current selection" });
  const [search, setSearch] = useState("");
  const deferredSearch = useDeferredValue(search);
  const [after, setAfter] = useState("");
  const result = useQuery({ queryKey: [...workspaceDataKey(viewer, workspace.id), "catalog", "selector", kind, deferredSearch, after],
    queryFn: ({ signal }) => catalogList(workspace.id, kind, after, deferredSearch, true, signal), gcTime: 0, retry: false });
  const options = result.data?.items ?? [];
  return <div className="grid min-w-0 gap-2">
    <label className="text-sm font-medium" htmlFor={id}>{label}</label>
    <select className={controlClass} name={name} id={id} value={selected.id} required={required} onChange={(event) => {
      const value = event.target.value;
      setSelected({ id: value, name: options.find((item) => item.id === value)?.name ?? selected.name });
    }}>
      <option value="">{required ? "Choose a unit" : "None"}</option>
      {selected.id && !options.some((item) => item.id === selected.id) && <option value={selected.id}>{selected.name}</option>}
      {options.map((item) => <option value={item.id} key={item.id}>{item.name} ({item.code})</option>)}
    </select>
    <TextField label={`Find ${label.toLowerCase()}`} type="search" value={search} maxLength={120} onChange={(event) => { setSearch(event.target.value); setAfter(""); }} />
    {result.isPending && <span className="text-sm text-muted-foreground" role="status">Loading options…</span>}
    {result.isError && <Button type="button" variant="outline" onClick={() => void result.refetch()}>Retry options</Button>}
    {(after || result.data?.nextCursor) && <div className="flex flex-wrap gap-2">
      {after && <Button type="button" variant="outline" onClick={() => setAfter("")}>First options</Button>}
      {result.data?.nextCursor && <Button type="button" variant="outline" onClick={() => setAfter(result.data?.nextCursor ?? "")}>More options</Button>}
    </div>}
  </div>;
}

export function ProductFields({ product, ...props }: Fields & { product?: ProductDetail["product"] }) {
  const id = useId();
  return <fieldset className="grid min-w-0 gap-4">
    <legend className="mb-3 text-lg font-semibold">Product details</legend>
    <TextField name="name" label="Product name" required maxLength={120} defaultValue={product?.name} error={props.errors.name} />
    <div className="grid gap-4 sm:grid-cols-2">
      <CatalogPicker {...props} name="categoryId" label="Category" kind="categories" initialId={product?.categoryId} initialName={product?.categoryName} />
      <CatalogPicker {...props} name="brandId" label="Brand" kind="brands" initialId={product?.brandId} initialName={product?.brandName} />
    </div>
    <TextField label="HSN" name="hsn" inputMode="numeric" maxLength={8} defaultValue={product?.hsn ?? ""} error={props.errors.hsn} />
    <label className="grid gap-2 text-sm font-medium" htmlFor={id}>Description
      <textarea id={id} className={`${controlClass} min-h-20 py-2`} name="description" maxLength={1000} defaultValue={product?.description} />
    </label>
    <label className="flex items-center gap-2 text-sm"><input name="batchTracking" type="checkbox" defaultChecked={product?.batchTracking} /> Require batch tracking</label>
    <label className="flex items-center gap-2 text-sm"><input name="expiryTracking" type="checkbox" defaultChecked={product?.expiryTracking} /> Require expiry tracking</label>
    {props.errors.expiryTracking && <p className="text-sm text-destructive" role="alert">{props.errors.expiryTracking}</p>}
  </fieldset>;
}

export function VariantFields({ currency, variant, ...props }: Fields & { currency: string; variant?: VariantView }) {
  const id = useId();
  return <fieldset className="grid min-w-0 gap-4">
    <legend className="mb-3 text-lg font-semibold">Sellable SKU</legend>
    <div className="grid gap-4 sm:grid-cols-2">
      <TextField label="SKU" name="sku" required={!variant} readOnly={!!variant} maxLength={64} defaultValue={variant?.sku} error={props.errors.sku} />
      <TextField label="Barcode" name="barcode" maxLength={64} defaultValue={variant?.barcode ?? ""} error={props.errors.barcode} />
      <CatalogPicker {...props} kind="units" name="unitId" label="Unit of measure" required initialId={variant?.unitId} initialName={variant?.unitName} />
      <div className="grid content-start gap-4">
        <TextField label="Pack multiple" name="packMultiple" inputMode="numeric" required defaultValue={variant?.packMultiple ?? "1"} error={props.errors.packMultiple} />
        <TextField label="Weight (mg)" name="weightMg" inputMode="numeric" maxLength={19} defaultValue={variant?.weightMg ?? ""} error={props.errors.weightMg} />
      </div>
      <TextField label={`Purchase price (${currency})`} name="purchasePrice" inputMode="decimal" defaultValue={variant?.purchasePrice ?? ""} error={props.errors.purchasePrice} />
      <TextField label={`Selling price (${currency})`} name="sellingPrice" inputMode="decimal" defaultValue={variant?.sellingPrice ?? ""} error={props.errors.sellingPrice} />
    </div>
    <label className="grid gap-2 text-sm font-medium" htmlFor={id}>Variant attributes
      <span className="text-sm font-normal text-muted-foreground">Use one name and value per line, separated by =.</span>
      <textarea id={id} className={`${controlClass} min-h-20 py-2`} name="attributes" maxLength={2000}
        defaultValue={Object.entries(variant?.attributes ?? {}).map(([name, value]) => `${name}=${value}`).join("\n")} />
    </label>
    {props.errors.attributes && <p className="text-sm text-destructive" role="alert">{props.errors.attributes}</p>}
  </fieldset>;
}

const cell = (values: FormData, name: string) => String(values.get(name) ?? "").trim();

export function metadataInput(values: FormData) {
  return { name: cell(values, "name"), description: cell(values, "description"), categoryId: cell(values, "categoryId") || null,
    brandId: cell(values, "brandId") || null, hsn: cell(values, "hsn") || null,
    batchTracking: values.has("batchTracking"), expiryTracking: values.has("expiryTracking") };
}

export function variantInput(values: FormData, currency: string) {
  const purchasePrice = cell(values, "purchasePrice") || null;
  const sellingPrice = cell(values, "sellingPrice") || null;
  const attributes: Record<string, string> = Object.create(null) as Record<string, string>;
  for (const line of cell(values, "attributes").split("\n")) {
    if (!line.trim()) continue;
    const split = line.indexOf("=");
    const key = line.slice(0, split).trim();
    if (split < 1 || !key || Object.hasOwn(attributes, key)) return null;
    attributes[key] = line.slice(split + 1).trim();
  }
  return { barcode: cell(values, "barcode") || null, unitId: cell(values, "unitId"), packMultiple: cell(values, "packMultiple"),
    weightMg: cell(values, "weightMg") || null, attributes, purchasePrice, sellingPrice, currency: purchasePrice || sellingPrice ? currency : null };
}
