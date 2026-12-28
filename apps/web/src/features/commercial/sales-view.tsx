"use client";

import { useQuery } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { salesCommandSchemas, salesDetailSchema, salesPageSchema, salesStatusSchema, salesTimelineSchema,
  type OrganizationProfile, type SalesCommand, type SalesDetail } from "@supplygrid/contracts";
import { Button } from "@/components/ui/button";
import { TextField } from "@/components/ui/field";
import { EmptyState, ErrorState } from "@/components/ui/status-state";
import { Table, TableCell, TableHead } from "@/components/ui/table";
import { panelClass } from "@/features/organizations/workspace-fields";
import { listWarehouses } from "@/features/warehouses/warehouse-api";
import { commercialError, commercialPoll, commercialQueryKey, commercialRead, navigateCommercial } from "./commercial-api";
import { CommercialLink, CommercialLoad, CommercialPagination, selectClass } from "./commercial-fields";
import { usePurchaseCommand } from "./purchase-command";
import { SalesDraftForm } from "./sales-draft";
import { ReturnDetail, ReturnGrantView, ReturnList, ReturnOrderLookup, ReturnRequest } from "./sales-returns-view";

type Props = { workspace: OrganizationProfile; viewer: string };
export type SalesRoute = { view: "list" | "new" | "returns" | "return-grants" | "return-start" } |
  { view: "detail" | "edit" | "return"; id: string } |
  { view: "command"; id: string; action: SalesCommand } | { view: "return-detail"; id: string };

const commandTitles: Record<SalesCommand, string> = {
  confirm: "Confirm and reserve", pick: "Pick order", pack: "Pack verification", dispatch: "Dispatch order", deliver: "Confirm delivery",
  cancel: "Cancel order", expire: "Expire reservation", recover: "Recover reservation",
};
const titles: Record<Exclude<SalesRoute["view"], "command">, string> = {
  list: "Sales orders", new: "Create sales order", detail: "Sales order", edit: "Edit sales draft", returns: "Sales returns",
  return: "Request customer return", "return-detail": "Customer return", "return-grants": "Sales return approval limits", "return-start": "Find original sales order",
};
export const salesTitle = (route: SalesRoute) => route.view === "command" ? commandTitles[route.action] : titles[route.view];
const statusLabel = (status: string) => status.replaceAll("_", " ");

export function SalesView({ workspace, viewer, route }: Props & { route: SalesRoute }) {
  if (!workspace.permissions.some((permission) => permission === "sales:read" || permission === "sales:fulfill" || permission === "sales:dispatch")) {
    return <ErrorState title="Sales access required" description="Your current role cannot view sales records." />;
  }
  if (route.view === "list") return <SalesList workspace={workspace} viewer={viewer} />;
  if (route.view === "new") return workspace.permissions.includes("sales:create") ? <SalesDraftForm workspace={workspace} viewer={viewer} /> : <Unavailable />;
  if (route.view === "returns") return <ReturnList workspace={workspace} viewer={viewer} />;
  if (route.view === "return-start") return workspace.permissions.includes("sales:create") ? <ReturnOrderLookup workspace={workspace} viewer={viewer} /> : <Unavailable />;
  if (route.view === "return-grants") return workspace.isOwner ? <ReturnGrantView workspace={workspace} viewer={viewer} /> : <Unavailable />;
  if (route.view === "return-detail") return <ReturnDetail workspace={workspace} viewer={viewer} id={route.id} />;
  if ("id" in route) return <SalesRecord key={route.id} workspace={workspace} viewer={viewer} route={route} />;
}

function Unavailable() {
  return <ErrorState title="Sales action unavailable" description="Check the current order state and your warehouse permissions." />;
}

function SalesList({ workspace, viewer }: Props) {
  const [filters, setFilters] = useState({ search: "", status: "", warehouseId: "", from: "", through: "" });
  const [cursors, setCursors] = useState([""]);
  const base = `/${workspace.slug}/sales`;
  const after = cursors.at(-1) ?? "";
  const key = commercialQueryKey(workspace, viewer);
  const warehouses = useQuery({ ...commercialPoll, queryKey: [...key, "sales-warehouses"],
    queryFn: ({ signal }) => listWarehouses(workspace.id, {}, signal) });
  const list = useQuery({ ...commercialPoll, queryKey: [...key, "sales-list", filters, after],
    queryFn: ({ signal }) => commercialRead(workspace.id, "sales-orders", salesPageSchema, signal, { ...filters, after }) });
  const change = (field: keyof typeof filters, value: string) => { setFilters({ ...filters, [field]: value }); setCursors([""]); };
  return <section className={`${panelClass} space-y-4`}>
    <div className="flex flex-wrap justify-between gap-3">
      <nav className="flex flex-wrap items-center gap-4 text-sm" aria-label="Sales sections">
        <CommercialLink href={`${base}/returns`}>Sales returns</CommercialLink>
        {workspace.isOwner && <CommercialLink href={`${base}/returns/approval-limits`}>Return approval limits</CommercialLink>}
      </nav>
      {workspace.permissions.includes("sales:create") && <Button asChild><a href={`${base}/new`}>Create sales order</a></Button>}
    </div>
    <div className="grid items-end gap-3 sm:grid-cols-3">
      <TextField label="Order number" value={filters.search} maxLength={120} onChange={(event) => change("search", event.target.value)} />
      <label className="grid gap-2 text-sm font-medium">Warehouse<select className={selectClass} value={filters.warehouseId} onChange={(event) => change("warehouseId", event.target.value)}>
        <option value="">All accessible warehouses</option>{warehouses.data?.items.map((item) => <option value={item.id} key={item.id}>{item.name}</option>)}
      </select></label>
      <label className="grid gap-2 text-sm font-medium">Status<select className={selectClass} value={filters.status} onChange={(event) => change("status", event.target.value)}>
        <option value="">All statuses</option>{salesStatusSchema.options.map((status) => <option key={status} value={status}>{statusLabel(status)}</option>)}
      </select></label>
      <TextField label="From date (UTC)" type="date" value={filters.from} onChange={(event) => change("from", event.target.value)} />
      <TextField label="Through date (UTC)" type="date" min={filters.from || undefined} value={filters.through} onChange={(event) => change("through", event.target.value)} />
    </div>
    {warehouses.error && <ErrorState title="Warehouse filters unavailable" description={commercialError(warehouses.error)} />}
    <CommercialLoad title="Sales orders" error={list.error} ready={list.isFetchedAfterMount && !!list.data}>
      {list.data?.items.length ? <Table label="Sales orders">
        <thead><tr><TableHead>Order</TableHead><TableHead>Customer</TableHead><TableHead>Warehouse</TableHead><TableHead>Status</TableHead><TableHead>Date</TableHead><TableHead>Total</TableHead></tr></thead>
        <tbody className="divide-y divide-border">{list.data.items.map((order) => <tr key={order.id}>
          <TableCell><CommercialLink href={`${base}/${order.id}`}>{order.number}</CommercialLink></TableCell>
          <TableCell>{order.customerName ?? "—"}</TableCell><TableCell>{order.warehouseName}</TableCell>
          <TableCell className="capitalize">{statusLabel(order.status)}</TableCell><TableCell>{order.createdAt.slice(0, 10)}</TableCell>
          <TableCell>{order.total === undefined ? "—" : `${order.currency} ${order.total}`}</TableCell>
        </tr>)}</tbody>
      </Table> : <EmptyState title="No sales orders found" description="Adjust the filters to see available orders." />}
      <CommercialPagination cursors={cursors} next={list.data?.nextCursor} change={setCursors} />
    </CommercialLoad>
  </section>;
}

function SalesRecord({ workspace, viewer, route }: Props & { route: Extract<SalesRoute, { id: string }> }) {
  const page = `/${workspace.slug}/sales/${route.id}`;
  const query = useQuery({ ...commercialPoll, queryKey: [...commercialQueryKey(workspace, viewer), "sale", route.id],
    queryFn: ({ signal }) => commercialRead(workspace.id, `sales-orders/${route.id}`, salesDetailSchema, signal) });
  const order = query.data;
  return <>
    <nav className="flex gap-4 text-sm" aria-label="Order sections"><CommercialLink href={`/${workspace.slug}/sales`}>All sales orders</CommercialLink>
      {route.view !== "detail" && <CommercialLink href={page}>Order details</CommercialLink>}</nav>
    <CommercialLoad title="Sales order" error={query.error} ready={query.isFetchedAfterMount && !!order}>
      {order && route.view === "detail" && <SalesSummary workspace={workspace} viewer={viewer} order={order} />}
      {order && route.view === "edit" && (order.actions?.includes("edit") ? <SalesDraftForm workspace={workspace} viewer={viewer} order={order} /> : <Unavailable />)}
      {order && route.view === "command" && (order.actions?.includes(route.action)
        ? <OrderCommand key={`${route.action}/${order.version}`} workspace={workspace} order={order} action={route.action} refresh={() => void query.refetch()} /> : <Unavailable />)}
      {order && route.view === "return" && (order.actions?.includes("return") ? <ReturnRequest workspace={workspace} order={order} /> : <Unavailable />)}
    </CommercialLoad>
  </>;
}

function SalesSummary({ workspace, viewer, order }: Props & { order: SalesDetail }) {
  const base = `/${workspace.slug}/sales/${order.id}`;
  const timeline = useQuery({ ...commercialPoll, queryKey: [...commercialQueryKey(workspace, viewer), "sales-timeline", order.id, order.version],
    queryFn: ({ signal }) => commercialRead(workspace.id, `sales-orders/${order.id}/timeline`, salesTimelineSchema, signal) });
  return <>
    <section className={`${panelClass} space-y-4`}>
      <div className="flex flex-wrap justify-between gap-2"><div><h2 className="text-lg font-semibold">{order.number}</h2><p className="text-sm text-muted-foreground">
        {[order.customerName, order.warehouseName].filter(Boolean).join(" · ")}</p></div><p className="font-medium capitalize">{statusLabel(order.status)}</p></div>
      {order.address && <p className="wrap-anywhere text-sm">Delivery address · {order.address}</p>}
      {order.notes && <p className="wrap-anywhere whitespace-pre-wrap text-sm">{order.notes}</p>}
      {order.reservationExpiresAt && <p className="text-sm text-muted-foreground">Reservation expires {new Date(order.reservationExpiresAt).toLocaleString()}</p>}
      {order.allocations?.some((lot) => !lot.eligible) && ["reserved", "picking", "packed"].includes(order.status) &&
        <ErrorState title="Reservation needs attention" description="At least one allocation has expired or become ineligible. Review recovery before dispatch." />}
      <div className="flex flex-wrap gap-2">{order.actions?.map((action) => <Button key={action} asChild variant="outline">
        <a href={`${base}/${action}`}>{action === "edit" ? "Edit draft" : action === "return" ? "Request return" : commandTitles[action as SalesCommand]}</a>
      </Button>)}</div>
      <Table label="Sales order lines">
        <thead><tr><TableHead>SKU</TableHead><TableHead>Ordered</TableHead><TableHead>Dispatched</TableHead><TableHead>Returned</TableHead>
          {order.status === "draft" && <TableHead>Eligible stock</TableHead>}{order.currency && <TableHead>Unit price</TableHead>}</tr></thead>
        <tbody className="divide-y divide-border">{order.lines.map((item) => <tr key={item.id}>
          <TableCell>{item.sku} · {item.name}</TableCell><TableCell>{item.ordered}</TableCell><TableCell>{item.dispatched}</TableCell><TableCell>{item.returned}</TableCell>
          {order.status === "draft" && <TableCell>{item.available ?? "—"}</TableCell>}{order.currency && <TableCell>{order.currency} {item.unitPrice}</TableCell>}
        </tr>)}</tbody>
      </Table>
      {order.currency && <dl className="grid gap-3 sm:grid-cols-4">{[["Subtotal", order.subtotal], ["Discount", order.discount], ["Tax", order.tax], ["Total", order.total]].map(([label, value]) =>
        <div key={label}><dt className="text-sm text-muted-foreground">{label}</dt><dd>{order.currency} {value}</dd></div>)}</dl>}
    </section>
    {!!order.allocations?.length && <section className={`${panelClass} space-y-3`}><h2 className="font-semibold">Allocated lots</h2>
      <Table label="Allocated lots"><thead><tr><TableHead>SKU</TableHead><TableHead>Lot</TableHead><TableHead>Quantity</TableHead><TableHead>Expiry</TableHead></tr></thead>
        <tbody className="divide-y divide-border">{order.allocations.map((lot) => <tr key={`${lot.reservationId}/${lot.batchId}`}>
          <TableCell>{order.lines.find((item) => item.id === lot.itemId)?.sku}</TableCell><TableCell>{lot.batchCode ?? lot.batchId.slice(0, 8)}</TableCell>
          <TableCell>{lot.quantity}</TableCell><TableCell>{lot.expiresOn ?? "—"}</TableCell>
        </tr>)}</tbody></Table>
    </section>}
    <section className={`${panelClass} space-y-3`}><h2 className="font-semibold">Order timeline</h2>
      <CommercialLoad title="Order timeline" error={timeline.error} ready={timeline.isFetchedAfterMount && !!timeline.data}>
        <ol className="space-y-2 text-sm">{timeline.data?.map((event) => <li key={event.id}><span className="capitalize font-medium">{event.action.replace(/[.-]/g, " ")}</span>
          {" · "}<time dateTime={event.occurredAt}>{new Date(event.occurredAt).toLocaleString()}</time></li>)}</ol>
      </CommercialLoad>
    </section>
    {["dispatched", "delivered"].includes(order.status) && <ReturnList workspace={workspace} viewer={viewer} orderId={order.id} />}
  </>;
}

function OrderCommand({ workspace, order, action, refresh }: { workspace: OrganizationProfile; order: SalesDetail; action: SalesCommand; refresh: () => void }) {
  const [invalid, setInvalid] = useState(false);
  const [version] = useState(order.version);
  const reconciling = action === "cancel" || action === "expire" || action === "recover";
  const verifying = action === "pick" || action === "pack" || reconciling && ["picking", "packed"].includes(order.status);
  const lots = order.allocations ?? [];
  const base = `/${workspace.slug}/sales/${order.id}`;
  const command = usePurchaseCommand(workspace.id, `sales-orders/${order.id}/${action}`, "POST", () => navigateCommercial(base));
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const input = { version, ...(reconciling && { reason: form.get("reason") }),
      ...(action === "cancel" && form.has("stockout") && { stockout: true }),
      ...(verifying && { allocations: lots.map((lot, index) => ({ reservationId: lot.reservationId,
        batchId: lot.batchId, batchCode: String(form.get(`batch-${index}`) ?? "").trim().toUpperCase() || null,
        quantity: form.get(`quantity-${index}`),
      })) }),
    };
    const parsed = salesCommandSchemas[action].safeParse(input);
    setInvalid(!parsed.success);
    if (parsed.success) command.mutate(parsed.data);
  }
  return <form onSubmit={submit} className={`${panelClass} space-y-4`}>
    <p className="font-medium">{order.number} · {order.warehouseName}</p>
    {action === "confirm" && <p className="text-sm text-muted-foreground">Confirming reserves all eligible units at this warehouse for 24 hours.</p>}
    {action === "dispatch" && <p className="text-sm text-muted-foreground">Confirm the packed goods left the warehouse. Dispatch consumes the exact allocations.</p>}
    {action === "deliver" && <p className="text-sm text-muted-foreground">Confirm that the customer received the dispatched order.</p>}
    {verifying && <fieldset className="space-y-3"><legend className="font-medium">{reconciling ? "Verify goods returned to warehouse custody" : "Verify each allocated lot"}</legend>
      {lots.map((lot, index) => <div key={`${lot.reservationId}/${lot.batchId}`} className="grid gap-3 rounded-md border border-border p-3 sm:grid-cols-2">
        <p className="text-sm sm:col-span-2">{order.lines.find((item) => item.id === lot.itemId)?.sku} · {lot.batchCode ?? lot.batchId.slice(0, 8)} · Expected {lot.quantity}</p>
        {lot.batchCode !== null && <TextField label={`Observed batch code for lot ${index + 1}`} name={`batch-${index}`} required maxLength={64} />}
        <TextField label={`Observed quantity for lot ${index + 1}`} name={`quantity-${index}`} inputMode="numeric" pattern="[1-9][0-9]*" maxLength={19} required />
      </div>)}
    </fieldset>}
    {reconciling && <TextField name="reason" label="Reason" maxLength={400} required />}
    {action === "cancel" && ["draft", "needs_reservation"].includes(order.status) && <label className="flex items-center gap-2 text-sm">
      <input type="checkbox" name="stockout" /> Customer demand could not be met due to unavailable stock
    </label>}
    {invalid && <ErrorState title="Check your entries" description="Enter the requested reason and observed lot details." />}
    {command.error && <><ErrorState title="Order action did not complete" description={commercialError(command.error)} />
      <Button variant="outline" type="button" onClick={refresh}>Refresh order status</Button></>}
    <div className="flex gap-3"><Button type="submit" disabled={command.isPending}>{command.isPending ? "Submitting…" : commandTitles[action]}</Button>
      <Button variant="ghost" asChild><a href={base}>Back to order</a></Button></div>
  </form>;
}
