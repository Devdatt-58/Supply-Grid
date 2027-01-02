"use client";

import { useInfiniteQuery, useMutation, useQuery } from "@tanstack/react-query";
import { analyticsReport, analyticsResult, analyticsTitles, apiSuccessSchema, dashboardResult, jobStatusSchema, metricLabels,
  type AnalyticsReport, type OrganizationProfile } from "@supplygrid/contracts";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { TextField } from "@/components/ui/field";
import { readVariant } from "@/features/catalog/product-api";
import { EmptyState, ErrorState, LoadingState } from "@/components/ui/status-state";
import { Table, TableCell, TableHead } from "@/components/ui/table";
import { workspaceKey } from "@/features/organizations/organization-api";
import { controlClass, panelClass } from "@/features/organizations/workspace-fields";
import { listWarehouses } from "@/features/warehouses/warehouse-api";
import { ApiClientError, requestApi } from "@/lib/api-client";
import { AnalyticsTrend } from "./analytics-trend";

type Result = ReturnType<typeof analyticsResult.parse>;
type Overview = ReturnType<typeof dashboardResult.parse>;
type Filters = { from?: string; to?: string; warehouseId?: string; page?: number };
type Props = { workspace: OrganizationProfile; viewer: string; filters: Filters; report?: AnalyticsReport };
const inventoryCards = ["inventoryValue", "lowStock", "openPurchases", "openSales", "approvals"];
const baseApi = (id: string) => `/api/v1/organizations/${id}` as const;
const errorText = (error: unknown) => error instanceof ApiClientError && error.publicMessage
  ? error.publicMessage : "The selected report could not be loaded.";
const financialMetrics = new Set(["inventoryValue", "usableValue", "unusableValue", "transitValue", "sales", "returns", "netSales",
  "expenditure", "cogs", "margin", "averageValue", "estimatedCash", "realized"]);

function queryText(filters: Filters) {
  const params = new URLSearchParams();
  for (const [name, value] of Object.entries(filters)) if (value) params.set(name, String(value));
  const result = params.toString();
  return result ? `?${result}` : "";
}

function precisionText(value: string | null | undefined, currency?: string) {
  if (value == null) return "N/A";
  return currency ? `${currency} ${value}` : value;
}

function reportAllowed(workspace: OrganizationProfile, report: AnalyticsReport) {
  const has = (permission: OrganizationProfile["permissions"][number]) => workspace.permissions.includes(permission);
  if (report === "inventory") return has("inventory:read") || has("inventory:availability:read");
  if (report === "warehouses" || report === "expiry") return has("inventory:read");
  if (report === "turnover") return has("inventory:read") && has("analytics:financial:read");
  if (report === "sales") return has("sales:read");
  if (report === "procurement") return has("purchase:read");
  if (report === "suppliers") return has("supplier:read") && has("purchase:read") && (has("analytics:procurement:read") || has("analytics:financial:read"));
  if (report === "recommendations") return has("recommendation:read");
  return has("forecast:read");
}

export function AnalyticsView({ workspace, viewer, filters, report, dashboard = false }: Props & { dashboard?: boolean }) {
  const ref = dashboard ? "dashboard" : report;
  const key = [...workspaceKey, viewer, workspace.id, workspace.permissions.join(","), "analytics"];
  const allowed = dashboard || (report !== undefined && reportAllowed(workspace, report));
  const router = useRouter();
  const base = `/${workspace.slug}`;
  const path = dashboard ? `${base}/dashboard` : `${base}/analytics${report ? `/${report}` : ""}`;
  const locations = useInfiniteQuery({ queryKey: [...key, "warehouses"], initialPageParam: "", retry: false,
    queryFn: ({ signal, pageParam }) => listWarehouses(workspace.id, { status: "active", limit: "50", after: pageParam }, signal),
    getNextPageParam: page => page.nextCursor ?? undefined });
  const data = useQuery({ queryKey: [...key, ref, filters], enabled: Boolean(ref) && allowed, retry: false,
    refetchOnMount: "always", refetchInterval: 30_000,
    queryFn: async ({ signal }) => {
      if (dashboard) return (await requestApi(`${baseApi(workspace.id)}/dashboard/overview${queryText(filters)}`,
        apiSuccessSchema(dashboardResult), { signal })).data;
      return (await requestApi(`${baseApi(workspace.id)}/analytics/${report}${queryText(filters)}`,
        apiSuccessSchema(analyticsResult), { signal })).data;
    } });
  const warehouseRows = locations.data?.pages.flatMap(page => page.items) ?? [];
  const warehouseNames = Object.fromEntries(warehouseRows.map(row => [row.id,row.name]));
  const snapshot = data.data?.snapshot;
  const selected = { from: filters.from ?? snapshot?.from, to: filters.to ?? snapshot?.to, warehouseId: filters.warehouseId };
  function update(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const input = new FormData(event.currentTarget);
    router.push(path + queryText({ from: String(input.get("from") || ""), to: String(input.get("to") || ""),
      warehouseId: String(input.get("warehouse") || "") }));
  }
  return <div className="space-y-4">
    {!dashboard && <nav className="flex flex-wrap gap-2" aria-label="Analytics reports">
      {analyticsReport.options.filter(name => reportAllowed(workspace,name)).map(name => <Button key={name}
        variant={name === report ? "default" : "outline"} size="sm" asChild>
        <Link aria-current={name === report ? "page" : undefined} href={`${base}/analytics/${name}${queryText(selected)}`}>{analyticsTitles[name]}</Link>
      </Button>)}
    </nav>}
    {!ref ? <EmptyState title="Choose a report" description="Select a report to view the operational records available to you." /> : !allowed ?
      <ErrorState title="Report unavailable" description="Your current permissions do not include this report." /> : <>
        <form key={queryText(selected)} onSubmit={update} className={`${panelClass} grid items-end gap-3 sm:grid-cols-2 lg:grid-cols-[1fr_1fr_1fr_auto]`}>
          <TextField label="From date" type="date" name="from" defaultValue={selected.from ?? ""} />
          <TextField label="To date" type="date" name="to" defaultValue={selected.to ?? ""} />
          <div className="grid gap-2 text-sm"><label htmlFor="report-warehouse">Warehouse</label>
            <select name="warehouse" id="report-warehouse" className={controlClass} defaultValue={selected.warehouseId ?? ""}>
              <option value="">All warehouses</option>
              {selected.warehouseId && !warehouseRows.some(row => row.id === selected.warehouseId) &&
                <option value={selected.warehouseId}>Selected warehouse</option>}
              {warehouseRows.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}
            </select>
          </div>
          <Button type="submit">Apply filters</Button>
          {locations.hasNextPage && <Button variant="ghost" type="button" onClick={() => void locations.fetchNextPage()}>More warehouses</Button>}
        </form>
        {data.isPending ? <LoadingState label="Loading operational data…" /> : data.isError ? <>
          <ErrorState title="Report unavailable" description={errorText(data.error)} />
          <Button variant="outline" onClick={() => void data.refetch()}>Refresh</Button>
        </> : <>
          <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-muted-foreground">
            <p>Snapshot {new Date(data.data.snapshot.asOf).toLocaleString()} · {data.data.snapshot.timezone}</p>
            <Button variant="ghost" onClick={() => void data.refetch()} disabled={data.isFetching}>Refresh</Button>
          </div>
          {("metrics" in data.data) ? <Dashboard workspace={workspace} viewer={viewer} data={data.data} filters={selected} warehouseNames={warehouseNames} /> :
            <Report workspace={workspace} data={data.data} filters={selected} warehouseNames={warehouseNames} />}
        </>}
      </>}
  </div>;
}

function Dashboard({ workspace, viewer, data, filters, warehouseNames }: { workspace: OrganizationProfile; viewer: string; data: Overview; filters: Filters; warehouseNames: Record<string,string> }) {
  const base = `/${workspace.slug}`;
  const sales = data.reports.sales?.rows.filter(row => row.key.startsWith("1/")) ?? [];
  const forecast = data.reports["forecast-accuracy"]?.rows.filter(row => row.values.forecastExpected !== undefined) ?? [];
  const series = forecast[0];
  const variant = useQuery({
    queryKey: [workspaceKey, viewer, workspace.id, workspace.permissions.join(","), "forecast-sku", series?.resourceId],
    enabled: Boolean(series?.resourceId) && workspace.permissions.includes("product:read"),
    queryFn: ({ signal }) => readVariant(workspace.id, series.resourceId!, signal),
    select: item => item.sku,
    retry: false,
    refetchOnMount: "always",
  });
  const location = series?.warehouseId && warehouseNames[series.warehouseId];
  const forecastTitle = series ? ["Demand forecast", variant.data ?? "One SKU", location ?? "One warehouse"].join(" · ") : "Demand forecast";
  const risks = data.reports.expiry?.rows.slice(0,5) ?? [];
  const cards = inventoryCards.filter(metric => metric in data.metrics && (metric !== "inventoryValue" || workspace.permissions.includes("analytics:financial:read")));
  const drilldown = { inventoryValue: "inventory", lowStock: "inventory", openPurchases: "procurement", openSales: "sales", approvals: "procurement" } as const;
  return <div className="space-y-4">
    {cards.length > 0 && <section aria-label="Key performance indicators" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      {cards.map(metric => <Link className={`${panelClass} hover:border-primary`} key={metric}
        href={`${base}/analytics/${drilldown[metric as keyof typeof drilldown]}${queryText(filters)}`}>
        <p className="text-sm text-muted-foreground">{metricLabels[metric]}</p>
        <strong className="mt-2 block wrap-anywhere text-2xl">{precisionText(data.metrics[metric],financialMetrics.has(metric) ? data.snapshot.currency : undefined)}</strong>
      </Link>)}
    </section>}
    <div className="grid gap-4 lg:grid-cols-2">
      {data.reports.sales && workspace.permissions.includes("analytics:financial:read") && <AnalyticsTrend title="Net sales trend" rows={sales}
        metric="netSales" unit={data.snapshot.currency} href={`${base}/analytics/sales${queryText(filters)}`}
        warehouseNames={warehouseNames} preview={data.reports.sales.hasMore} />}
      {data.reports["forecast-accuracy"] && <AnalyticsTrend title={forecastTitle} rows={forecast} metric="forecastExpected" unit="base units"
        href={`${base}/analytics/forecast-accuracy${queryText(filters)}`} preview={data.reports["forecast-accuracy"].hasMore} />}
      {data.reports.recommendations && <section className={`${panelClass} space-y-3`}>
        <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="text-lg font-semibold">Action Center</h2>
          <Link className="text-sm underline" href={`${base}/action-center`}>Review recommendations</Link></div>
        {data.reports.recommendations.rows.length ? <ul className="divide-y divide-border">
          {data.reports.recommendations.rows.slice(0,4).map(row => <li className="py-2" key={row.key}>
            <Link className="font-medium underline" href={`${base}/action-center/${row.resourceId}`}>{row.label}</Link>
            <p className="text-sm text-muted-foreground">{row.values.state}</p></li>)}
        </ul> : <p className="text-sm text-muted-foreground">No recommendation activity in this period.</p>}
      </section>}
      {data.reports.warehouses && <AnalyticsTrend title="Warehouse utilization" rows={data.reports.warehouses.rows} metric="utilization" unit="%"
        href={`${base}/analytics/warehouses${queryText(filters)}`} bars preview={data.reports.warehouses.hasMore} />}
      {data.reports.expiry && <section className={`${panelClass} space-y-3`}>
        <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="text-lg font-semibold">Inventory risk</h2>
          <Link className="text-sm underline" href={`${base}/analytics/expiry${queryText(filters)}`}>View expiry report</Link></div>
        {risks.length ? <ul className="divide-y divide-border">{risks.map(row => <li className="py-2 text-sm" key={row.key}>
          <span className="font-medium">{row.label}</span> · {row.values.expiry} · {row.values.physical} base units
        </li>)}</ul> : <p className="text-sm text-muted-foreground">No physical lots within the expiry window.</p>}
      </section>}
      <section className={`${panelClass} space-y-3`}><h2 className="text-lg font-semibold">Recent activity</h2>
        {data.activity.length ? <ul className="divide-y divide-border">{data.activity.map(item => <li className="py-2 text-sm" key={item.id}>
          <span className="font-medium">{item.label}</span> · {new Date(item.at).toLocaleString()}
        </li>)}</ul> : <p className="text-sm text-muted-foreground">No authorized activity in this period.</p>}
      </section>
    </div>
  </div>;
}

function Report({ workspace, data, filters, warehouseNames }: { workspace: OrganizationProfile; data: Result; filters: Filters; warehouseNames: Record<string,string> }) {
  const base = `/${workspace.slug}`;
  const path = `${base}/analytics/${data.report}`;
  const columns = [...new Set(data.rows.flatMap(row => Object.keys(row.values)))];
  const totals = Object.entries(data.totals).filter(([,value]) => value !== null);
  const drilldown = (row: Result["rows"][number]) => {
    if (!row.resourceId) return null;
    if (data.report === "recommendations") return `${base}/action-center/${row.resourceId}`;
    if (data.report === "warehouses" || data.report === "turnover") return `${base}/warehouses/${row.resourceId}`;
    if ((data.report === "inventory" || data.report === "expiry") && row.warehouseId) return `${base}/inventory/sku/${row.resourceId}/${row.warehouseId}`;
    if (data.report === "forecast-accuracy" || data.report === "stockouts") return `${base}/forecasting/${row.resourceId}${queryText({ ...filters, warehouseId: row.warehouseId ?? undefined })}`;
    if (data.report === "suppliers" && row.key.startsWith("1/")) return `${base}/suppliers/${row.resourceId}`;
    return null;
  };
  return <div className="space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-3"><h2 className="text-lg font-semibold">{analyticsTitles[data.report]}</h2>
      <ReportExport key={`${data.report}/${queryText(filters)}`} workspace={workspace} data={data} />
    </div>
    {["inventory","warehouses","expiry"].includes(data.report) && <p className="text-sm text-muted-foreground">This report shows current stock as of the snapshot.</p>}
    {data.report === "forecast-accuracy" && <p className="text-sm text-muted-foreground">Holdout metrics compare predictions to available historical observations.</p>}
    {data.report === "recommendations" && <p className="text-sm text-muted-foreground">Accepted units come from linked business records. Measured financial benefit is unavailable.</p>}
    {totals.length > 0 && <dl className={`${panelClass} grid grid-cols-2 gap-4 md:grid-cols-4`}>
      {totals.map(([metric,value]) => <div key={metric}><dt className="text-sm text-muted-foreground">{metricLabels[metric] ?? metric}</dt>
        <dd className="font-semibold">{precisionText(value,financialMetrics.has(metric) ? data.snapshot.currency : undefined)}</dd></div>)}
    </dl>}
    {data.rows.length ? <Table label={`${analyticsTitles[data.report]} results`}>
      <thead><tr><TableHead>Record</TableHead><TableHead>Warehouse</TableHead>{columns.map(column => <TableHead key={column}>{metricLabels[column] ?? column}</TableHead>)}</tr></thead>
      <tbody>{data.rows.map(row => { const target = drilldown(row); return <tr className="border-t border-border" key={row.key}>
        <TableCell>{target ? <Link className="underline" href={target}>{row.label}</Link> : row.label}</TableCell>
        <TableCell>{row.warehouseId ? warehouseNames[row.warehouseId] ?? "Selected warehouse" : "All selected warehouses"}</TableCell>
        {columns.map(column => <TableCell key={column}>{precisionText(row.values[column],financialMetrics.has(column) ? data.snapshot.currency : undefined)}</TableCell>)}
      </tr>; })}</tbody>
    </Table> : <EmptyState title="No report rows" description="There is no matching source evidence for this selection." />}
    <nav className="flex flex-wrap gap-2" aria-label="Report pages">
      {data.page > 1 && <Button variant="outline" asChild><Link href={path+queryText({ ...filters,page:data.page-1 })}>Previous page</Link></Button>}
      {data.hasMore && data.page < 200 && <Button variant="outline" asChild><Link href={path+queryText({ ...filters,page:data.page+1 })}>Next page</Link></Button>}
    </nav>
  </div>;
}

function ReportExport({ workspace, data }: { workspace: OrganizationProfile; data: Result }) {
  const key = useRef("");
  const submit = useMutation({ mutationFn: async () => {
    key.current ||= crypto.randomUUID();
    const { from, to, warehouseId } = data.snapshot;
    return (await requestApi(`${baseApi(workspace.id)}/reports/exports`,apiSuccessSchema(jobStatusSchema),{
      method:"POST",headers:{"Content-Type":"application/json","Idempotency-Key":key.current},
      body:JSON.stringify({report:data.report,filters:{from,to,warehouseId:warehouseId ?? undefined}}),
    })).data;
  } });
  return <div className="flex flex-wrap items-center gap-2">
    {!submit.data && <Button type="button" variant="outline" disabled={submit.isPending} onClick={() => submit.mutate()}>
      {submit.isPending ? "Requesting export…" : "Export CSV"}</Button>}
    {submit.data && <Button variant="outline" asChild><Link href={`/${workspace.slug}/jobs/${submit.data.id}`}>View export progress</Link></Button>}
    {submit.isError && <p role="alert" className="text-sm">{errorText(submit.error)}</p>}
  </div>;
}
