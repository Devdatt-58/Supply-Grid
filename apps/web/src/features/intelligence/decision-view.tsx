
"use client";

import { useMutation, useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useRef, useState } from "react";
import type { DecisionKind, DecisionView, OrganizationProfile } from "@supplygrid/contracts";
import { Button } from "@/components/ui/button";
import { TextField } from "@/components/ui/field";
import { EmptyState, ErrorState, LoadingState } from "@/components/ui/status-state";
import { Table, TableCell, TableHead } from "@/components/ui/table";
import { listProducts } from "@/features/catalog/product-api";
import { controlClass, panelClass } from "@/features/organizations/workspace-fields";
import { listWarehouses } from "@/features/warehouses/warehouse-api";
import { ApiClientError } from "@/lib/api-client";
import { readDecision, runDecisions, viewDecisions } from "./intelligence-api";

export type DecisionPage = "replenishment" | "suppliers" | "expiry" | "stockout";
type Item = DecisionView["items"][number];

const pageName: Record<DecisionPage, string> = {
  replenishment: "Replenishment planning", suppliers: "Supplier comparison",
  expiry: "Expiry insights", stockout: "Projected stockout",
};
export const kindName: Record<DecisionKind, string> = {
  stockout: "Projected stockout", replenishment: "Replenishment", redistribution: "Warehouse redistribution",
  expiry: "Expiry risk", overstock: "Aged and excess stock", "supplier-comparison": "Supplier comparison",
};
const stateName: Record<DecisionView["state"], string> = {
  unavailable: "No recommendation run yet", current: "Current evidence", stale: "Evidence needs refresh",
  running: "Recalculation in progress", failed: "Latest recalculation failed",
};
const priority = ["", "Critical", "High", "Medium", "Low"];
const describe = (error: unknown) =>
  error instanceof ApiClientError ? error.publicMessage ?? "The request is unavailable." : "The request could not be completed.";

function field(label: string) {
  const text = label.replace(/([a-z])([A-Z0-9])/g, "$1 $2").replaceAll("-", " ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function EvidenceValue({ value }: { value: unknown }) {
  if (value == null) return <span>—</span>;
  if (typeof value === "boolean") return <span>{value ? "Yes" : "No"}</span>;
  if (typeof value === "string" || typeof value === "number") return <span className="break-words">
    {typeof value === "number" ? value.toLocaleString(undefined, { maximumFractionDigits: 2 }) : value}
  </span>;
  if (Array.isArray(value)) return value.length ? <ul className="space-y-2">{value.map((entry, index) =>
    <li key={index} className="rounded-md border border-border p-2"><EvidenceValue value={entry} /></li>)}</ul> : <span>—</span>;
  if (typeof value === "object") return <EvidenceFields fields={value as Record<string, unknown>} />;
  return null;
}

function EvidenceFields({ fields }: { fields: Record<string, unknown> }) {
  return <dl className="space-y-2 text-sm">{Object.entries(fields).map(([key, value]) =>
    <div key={key} className="grid gap-1 sm:grid-cols-[minmax(8rem,1fr)_minmax(0,2fr)]">
      <dt className="font-medium text-muted-foreground">{field(key)}</dt><dd className="min-w-0"><EvidenceValue value={value} /></dd>
    </div>)}</dl>;
}

function SupplierComparison({ item }: { item: Item }) {
  const data = item.financial?.suppliers;
  if (!Array.isArray(data)) return null;
  return <Table label="Supplier comparison">
    <thead><tr>{["Supplier","Quote","Lead days","On-time %","Quality %","Score","Eligibility"].map(label => <TableHead key={label}>{label}</TableHead>)}</tr></thead>
    <tbody>{data.map((supplier: Record<string, unknown>) => <tr className="border-t" key={String(supplier.id)}>
      <TableCell>{String(supplier.name)}</TableCell>
      <TableCell>{String(item.financial?.currency)} {String(supplier.unitPrice)}</TableCell>
      <TableCell><EvidenceValue value={supplier.quotedLeadDays} /></TableCell>
      <TableCell><EvidenceValue value={supplier.onTimeRate} /></TableCell>
      <TableCell><EvidenceValue value={supplier.acceptedQualityRate} /></TableCell>
      <TableCell><EvidenceValue value={supplier.score} /></TableCell>
      <TableCell>{Array.isArray(supplier.excluded) && supplier.excluded.length ? supplier.excluded.join(" · ") : "Eligible"}</TableCell>
    </tr>)}</tbody>
  </Table>;
}

export function Recommendation({ item }: { item: Item }) {
  return <article className={`${panelClass} space-y-4`}>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="text-lg font-semibold">{kindName[item.kind]}</h2>
      <span className="rounded-md border px-2 py-1 text-xs">{priority[item.priority]} · {field(item.state)}</span>
    </div>
    <p className="text-sm">{item.explanation}</p>
    {item.kind === "supplier-comparison" && <SupplierComparison item={item} />}
    <details className="rounded-lg border border-border p-3">
      <summary className="cursor-pointer font-medium">Review evidence</summary>
      <div className="mt-3 space-y-3">
        <EvidenceFields fields={item.evidence} />
        <EvidenceFields fields={{ proposedAction: item.action, estimatedImpact: item.impact,
          ...(item.financial ?? {}), sourceWarehouse: item.sourceWarehouseId, sourceForecast: item.forecastId,
          expiresAt: new Date(item.expiresAt).toLocaleString(), assumptions: item.assumptions }} />
      </div>
    </details>
  </article>;
}

function resultsFor(page: DecisionPage, items: Item[]) {
  if (page === "suppliers") return items.filter(item => item.kind === "supplier-comparison");
  if (page === "expiry") return items.filter(item => item.kind === "expiry" || item.kind === "overstock");
  if (page === "stockout") return items.filter(item => item.kind === "stockout");
  return items.filter(item => item.kind === "stockout" || item.kind === "replenishment" || item.kind === "redistribution");
}

export function DecisionViewPanel({ workspace, viewer, page }: { workspace: OrganizationProfile; viewer: string; page: DecisionPage }) {
  const [warehouse, setWarehouse] = useState("");
  const [variant, setVariant] = useState("");
  const [search, setSearch] = useState("");
  const [history, setHistory] = useState(false);
  const key = useRef("");
  const base = `/${workspace.slug}`;
  const allowed = workspace.permissions.includes("recommendation:read");
  const suppliers = workspace.permissions.includes("supplier:read") && workspace.permissions.includes("purchase:cost:read");
  const queryKey = ["decisions", viewer, workspace.id] as const;
  const warehouses = useQuery({ queryKey: [...queryKey, "warehouses"], enabled: allowed,
    queryFn: ({ signal }) => listWarehouses(workspace.id, { status: "active" }, signal), retry: false });
  const products = useQuery({ queryKey: [...queryKey, "variants", search], enabled: allowed,
    queryFn: ({ signal }) => listProducts(workspace.id, { search: search.trim() || undefined, status: "active", sort: "sku", direction: "asc" }, "", signal), retry: false });
  const input = { warehouseId: warehouse || (warehouses.data?.items.length === 1 ? warehouses.data.items[0].id : ""), variantId: variant };
  const selected = Boolean(input.warehouseId && input.variantId);
  const view = useQuery({ queryKey: [...queryKey, input, history], enabled: allowed && selected,
    queryFn: ({ signal }) => viewDecisions(workspace.id, input, history, signal), retry: false,
    refetchInterval: query => query.state.data?.state === "running" ? 2000 : 15000 });
  const run = useMutation({ mutationFn: () => runDecisions(workspace.id, input, key.current),
    onSuccess: () => { key.current = ""; void view.refetch(); } });
  if (!allowed || (page === "suppliers" && !suppliers)) return <ErrorState title={`${pageName[page]} unavailable`}
    description="Your current permissions do not include this view." />;
  const items = resultsFor(page, view.data?.items ?? []);
  const summary = view.data?.summary;
  return <div className="space-y-4">
    <nav className="flex flex-wrap gap-2" aria-label="Decision views">
      <Button variant={page === "replenishment" ? "default" : "outline"} asChild><Link href={`${base}/forecasting/replenishment`}>Replenishment</Link></Button>
      <Button variant={page === "stockout" ? "default" : "outline"} asChild><Link href={`${base}/forecasting/stockout-evidence`}>Stockout evidence</Link></Button>
      <Button variant={page === "expiry" ? "default" : "outline"} asChild><Link href={`${base}/inventory/expiry-insights`}>Expiry insights</Link></Button>
      {suppliers && <Button variant={page === "suppliers" ? "default" : "outline"} asChild><Link href={`${base}/suppliers/compare`}>Supplier comparison</Link></Button>}
    </nav>
    <section className={`${panelClass} grid gap-3 md:grid-cols-3`} aria-label="Decision filters">
      <div className="grid gap-2 text-sm font-medium">
        <label htmlFor="decision-warehouse">Warehouse</label>
        <select id="decision-warehouse" className={controlClass} value={input.warehouseId} onChange={event => {
          setWarehouse(event.target.value); run.reset(); key.current = "";
        }}>
          <option value="">Choose warehouse</option>
          {warehouses.data?.items.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select>
      </div>
      <TextField label="Find SKU" maxLength={120} value={search} onChange={event => setSearch(event.target.value)} />
      <div className="grid gap-2 text-sm font-medium">
        <label htmlFor="decision-variant">SKU</label>
        <select id="decision-variant" className={controlClass} value={variant} onChange={event => {
          setVariant(event.target.value); run.reset(); key.current = "";
        }}>
          <option value="">Choose SKU</option>
          {variant && !products.data?.items.some(item => item.id === variant) && <option value={variant}>Selected SKU</option>}
          {products.data?.items.map(item => <option key={item.id} value={item.id}>{item.sku} · {item.name}</option>)}
        </select>
      </div>
    </section>
    {(products.isError || warehouses.isError) && <ErrorState title="Filters unavailable" description={describe(products.error ?? warehouses.error)} />}
    {!selected ? <EmptyState title="Choose a warehouse and SKU" description="Select both filters to see decision evidence." /> :
      view.isPending ? <LoadingState label="Loading decision evidence…" /> :
      view.isError ? <ErrorState title="Decision evidence unavailable" description={describe(view.error)} /> : <>
        <section className={`${panelClass} space-y-3`}>
          <h2 className="text-lg font-semibold" role="status">{stateName[view.data.state]}</h2>
          {view.data.computedAt && <p className="text-sm text-muted-foreground">Calculated {new Date(view.data.computedAt).toLocaleString()}</p>}
          {summary && <EvidenceFields fields={{ eligibleAvailableUnits: summary.available, forecastCoverageDays: summary.coverageDays,
            firstProjectedShortage: summary.firstShortage, forecastState: summary.state, note: summary.issue }} />}
          <div className="flex flex-wrap items-center gap-3">
            <Button disabled={run.isPending || view.data.state === "running"} onClick={() => {
              key.current ||= crypto.randomUUID(); run.mutate();
            }}>Recompute recommendations</Button>
            {(run.data?.id ?? view.data.jobId) && <Button variant="outline" asChild><Link
              href={`${base}/jobs/${run.data?.id ?? view.data.jobId}`}>View job progress</Link></Button>}
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={history}
              onChange={event => setHistory(event.target.checked)} /> Show superseded evidence</label>
          </div>
          {run.error && <ErrorState title="Recompute unavailable" description={describe(run.error)} />}
        </section>
        {items.length ? items.map(item => <Recommendation item={item} key={item.id} />) :
          <EmptyState title="No matching recommendations" description="No records match the selected view and filters." />}
      </>}
  </div>;
}

export function DecisionEvidence({ workspace, viewer, evidence }: {
  workspace: OrganizationProfile; viewer: string; evidence: { id: string; warehouseId: string };
}) {
  const detail = useQuery({ queryKey: ["decision-evidence", viewer, workspace.id, evidence],
    queryFn: ({ signal }) => readDecision(workspace.id, evidence, signal),
    retry: false, refetchOnMount: "always", refetchInterval: 15000,
  });
  if (detail.isPending) return <LoadingState label="Loading recommendation evidence…" />;
  if (detail.isError) return <ErrorState title="Evidence unavailable" description={describe(detail.error)} />;
  const [item] = detail.data.items;
  return item ? <div className="space-y-3"><Recommendation item={item} />
    <Button variant="outline" asChild><Link href={`/${workspace.slug}/action-center/${item.id}`}>Open in Action Center</Link></Button>
  </div> : <EmptyState title="Evidence unavailable" description="This record could not be found." />;
}
