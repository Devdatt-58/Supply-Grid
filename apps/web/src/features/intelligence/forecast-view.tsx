
"use client";

import { useMutation, useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useRef, useState } from "react";
import { fileLimits, organizationIdSchema, type ForecastView, type OrganizationProfile } from "@supplygrid/contracts";
import { useSearchParams } from "next/navigation";
import { Button } from "@/components/ui/button";
import { TextField } from "@/components/ui/field";
import { EmptyState, ErrorState, LoadingState } from "@/components/ui/status-state";
import { Table, TableCell, TableHead } from "@/components/ui/table";
import { listProducts } from "@/features/catalog/product-api";
import { uploadCatalogFile } from "@/features/jobs/jobs-api";
import { controlClass, panelClass } from "@/features/organizations/workspace-fields";
import { listWarehouses } from "@/features/warehouses/warehouse-api";
import { ApiClientError } from "@/lib/api-client";
import { ForecastChart } from "./forecast-chart";
import { previewHistorical, runForecast, viewForecast } from "./intelligence-api";

const states: Record<ForecastView["state"], string> = {
  fresh: "Current", stale: "Stale forecast", running: "Forecast running", failed: "Latest forecast failed",
  insufficient: "Insufficient demand history", unavailable: "No forecast yet",
};
const percent = (value: number | null) => value === null ? "—" : new Intl.NumberFormat(undefined, { style: "percent", maximumFractionDigits: 1 }).format(value);
const format = (value: number | null) => value === null ? "—" : value.toLocaleString(undefined, { maximumFractionDigits: 2 });
const describe = (error: unknown) => error instanceof ApiClientError ? error.publicMessage ?? "This request is unavailable." : "This request could not be completed.";

export function ForecastView({ workspace, viewer, route }: { workspace: OrganizationProfile; viewer: string; route?: string }) {
  const searchParams = useSearchParams();
  const [warehouseId, setWarehouse] = useState(() => organizationIdSchema.safeParse(searchParams.get("warehouseId")).data ?? "");
  const [variantId, setVariant] = useState(route && !["import","accuracy","runs"].includes(route) ? route : "");
  const [search, setSearch] = useState("");
  const [horizon, setHorizon] = useState<7 | 14 | 30>(30);
  const [file, setFile] = useState<File | null>(null);
  const [source, setSource] = useState("");
  const [synthetic, setSynthetic] = useState(false);
  const importKey = useRef("");
  const runKey = useRef("");
  const allowed = workspace.permissions.includes("forecast:read");
  const importing = route === "import";
  const base = `/${workspace.slug}`;
  const key = ["forecast", viewer, workspace.id] as const;
  const warehouses = useQuery({ queryKey: [...key, "warehouses"], enabled: allowed,
    queryFn: ({ signal }) => listWarehouses(workspace.id, { status: "active" }, signal), retry: false });
  const products = useQuery({ queryKey: [...key, "variants", search], enabled: allowed && !importing,
    queryFn: ({ signal }) => listProducts(workspace.id, { search: search.trim() || undefined, status: "active", direction: "asc", sort: "sku" }, "", signal), retry: false });
  const location = warehouseId || (warehouses.data?.items.length === 1 ? warehouses.data.items[0].id : "");
  const input = { warehouseId: location, variantId, horizon };
  const forecast = useQuery({ queryKey: [...key, input], enabled: allowed && Boolean(location && variantId) && !importing,
    queryFn: ({ signal }) => viewForecast(workspace.id, input, signal), retry: false,
    refetchInterval: query => query.state.data?.state === "running" ? 2000 : 15000 });
  const run = useMutation({ mutationFn: () => runForecast(workspace.id, input, runKey.current),
    onSuccess: () => { runKey.current = ""; void forecast.refetch(); } });
  const upload = useMutation({ mutationFn: async () => {
    if (!file || file.size < 1 || file.size > fileLimits.importBytes) throw new Error("Choose a CSV up to 4 MiB.");
    const asset = await uploadCatalogFile(workspace.id, file);
    return previewHistorical(workspace.id, { fileId: asset.id, warehouseId: location, source, synthetic }, importKey.current);
  } });
  if (!allowed || (importing && !workspace.permissions.includes("product:import"))) {
    return <ErrorState title="Forecasting unavailable" description="You do not have access to this forecasting view." />;
  }
  return <div className="space-y-4">
    <nav aria-label="Forecasting views" className="flex flex-wrap gap-2">
      <Button variant={route ? "outline" : "default"} asChild><Link href={`${base}/forecasting`}>Demand forecast</Link></Button>
      <Button variant={route === "accuracy" ? "default" : "outline"} asChild><Link href={`${base}/forecasting/accuracy`}>Forecast accuracy</Link></Button>
      {workspace.permissions.includes("product:import") && <Button variant={importing ? "default" : "outline"} asChild>
        <Link href={`${base}/forecasting/import`}>Import demand history</Link></Button>}
      {workspace.permissions.includes("recommendation:read") && <Button variant="outline" asChild>
        <Link href={`${base}/forecasting/replenishment`}>Replenishment planning</Link></Button>}
    </nav>
    <section aria-label="Forecast filters" className={`${panelClass} grid gap-3 md:grid-cols-3`}>
      <div className="grid gap-2 text-sm font-medium">
        <label htmlFor="forecast-warehouse">Warehouse</label>
        <select id="forecast-warehouse" className={controlClass} value={location} onChange={event => { setWarehouse(event.target.value); runKey.current = ""; }}>
          <option value="">Choose warehouse</option>
          {location && !warehouses.data?.items.some(item => item.id === location) && <option value={location}>Selected warehouse</option>}
          {warehouses.data?.items.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select>
      </div>
      {!importing && <>
        <TextField label="Find SKU" value={search} maxLength={120} onChange={event => setSearch(event.target.value)} />
        <div className="grid gap-2 text-sm font-medium">
          <label htmlFor="forecast-variant">SKU</label>
          <select id="forecast-variant" className={controlClass} value={variantId} onChange={event => { setVariant(event.target.value); runKey.current = ""; }}>
            <option value="">Choose SKU</option>
            {variantId && !products.data?.items.some(item => item.id === variantId) && <option value={variantId}>Selected SKU</option>}
            {products.data?.items.map(item => <option key={item.id} value={item.id}>{item.sku} · {item.name}</option>)}
          </select>
        </div>
        <div className="grid gap-2 text-sm font-medium">
          <label htmlFor="forecast-horizon">Forecast horizon</label>
          <select id="forecast-horizon" className={controlClass} value={horizon} onChange={event => { setHorizon(Number(event.target.value) as 7 | 14 | 30); runKey.current = ""; }}>
            {[7,14,30].map(days => <option key={days} value={days}>{days} days</option>)}
          </select>
        </div>
      </>}
    </section>
    {(warehouses.isError || products.isError) && <ErrorState title="Filters unavailable" description={describe(warehouses.error ?? products.error)} />}
    {importing ? <form className={`${panelClass} space-y-4`} onSubmit={event => {
      event.preventDefault(); importKey.current = crypto.randomUUID(); upload.mutate();
    }}>
      <TextField label="CSV file" type="file" accept=".csv,text/csv" required onChange={event => { setFile(event.target.files?.[0] ?? null); upload.reset(); }}
        description="Use sku, date and quantity columns. Enter YYYY-MM-DD and integer base-unit quantities. Limit 3,000 rows." />
      <TextField label="Source" value={source} required maxLength={120} onChange={event => setSource(event.target.value)} />
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={synthetic} onChange={event => setSynthetic(event.target.checked)} /> Synthetic data</label>
      {upload.error && <ErrorState title="Preview unavailable" description={describe(upload.error)} />}
      {upload.data ? <Button asChild><Link href={`${base}/jobs/${upload.data.id}`}>Review validation</Link></Button> :
        <Button type="submit" disabled={!file || !location || upload.isPending}>Validate and preview</Button>}
    </form> : <>
      {!location || !variantId ? <EmptyState title="Choose a warehouse and SKU" description="Select both filters to view demand history and forecasts." /> :
        forecast.isPending ? <LoadingState label="Loading demand and forecast…" /> :
          forecast.isError ? <ErrorState title="Forecast unavailable" description={describe(forecast.error)} /> :
            <ForecastDetails view={forecast.data} metricsOnly={route === "accuracy"} />}
      {location && variantId && !forecast.isError && <div className="flex flex-wrap items-center gap-3">
        <Button disabled={run.isPending || forecast.data?.state === "running"} onClick={() => {
          runKey.current ||= crypto.randomUUID(); run.mutate();
        }}>Recompute forecast</Button>
        {(run.data?.id ?? forecast.data?.jobId) && <Button variant="outline" asChild>
          <Link href={`${base}/jobs/${run.data?.id ?? forecast.data?.jobId}`}>View job progress</Link></Button>}
      </div>}
      {run.error && <ErrorState title="Recompute unavailable" description={describe(run.error)} />}
    </>}
  </div>;
}

function ForecastDetails({ view, metricsOnly }: { view: ForecastView; metricsOnly: boolean }) {
  return <>
    <section className={`${panelClass} space-y-3`}>
      <h2 className="text-lg font-semibold" role="status">{states[view.state]}</h2>
      {view.run && <p className="text-sm text-muted-foreground">
        {view.run.model ? "Last successful run" : "Last evaluation"} {new Date(view.run.completedAt).toLocaleString()} · Training through {view.run.trainingEnd}
        {view.run.model && ` · ${view.run.model}`}
      </p>}
      {view.run?.quality && <p className="text-sm">
        {percent(view.run.quality.coverage)} training coverage · {view.run.quality.missing} missing · {view.run.quality.censored} stockout-censored · {view.run.quality.synthetic} synthetic
      </p>}
      {view.state === "insufficient" && <p className="text-sm">Provide more eligible demand observations for the selected warehouse and SKU.</p>}
      {!metricsOnly && <ForecastChart history={view.history} points={view.points} />}
      {view.points.some(point => point.lower !== null) && <p className="text-xs text-muted-foreground">
        Bounds use the 90th percentile of historical absolute errors at the same lead time. Coverage is uncalibrated.
      </p>}
    </section>
    {view.evaluations.length > 0 && <section className={`${panelClass} space-y-3`}>
      <h2 className="text-lg font-semibold">Model comparison</h2>
      <Table label="Chronological holdout metrics"><thead><tr>{["Model","MAE","WAPE","Signed bias","Coverage"].map(label =>
        <TableHead key={label}>{label}</TableHead>)}</tr></thead><tbody>
        {view.evaluations.map(row => <tr key={row.model} className="border-t">
          <TableCell>{row.model}{row.model === view.run?.model ? " · Selected" : ""}</TableCell>
          <TableCell>{format(row.holdout.mae)}</TableCell><TableCell>{percent(row.holdout.wape)}</TableCell>
          <TableCell>{format(row.holdout.signedBias)}</TableCell><TableCell>{percent(row.holdout.coverage)}</TableCell>
        </tr>)}
      </tbody></Table>
    </section>}
    {!metricsOnly && view.history.length > 0 && <section className={`${panelClass} space-y-3`}>
      <h2 className="text-lg font-semibold">Latest demand observations</h2>
      <Table label="Daily demand history"><thead><tr>{["Business date","Demand","Ordered","Fulfilled","Unmet","Returned","Source"].map(label =>
        <TableHead key={label}>{label}</TableHead>)}</tr></thead><tbody>
        {view.history.slice(-14).reverse().map(row => <tr key={row.date} className="border-t">
          <TableCell>{row.date}</TableCell><TableCell>{row.demand ?? "—"}</TableCell><TableCell>{row.ordered}</TableCell>
          <TableCell>{row.fulfilled}</TableCell><TableCell>{row.knownUnmet}</TableCell><TableCell>{row.returned}</TableCell>
          <TableCell>{row.censored ? "Stockout-censored" : row.source}</TableCell>
        </tr>)}
      </tbody></Table>
    </section>}
  </>;
}
