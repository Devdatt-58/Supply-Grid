"use client";

import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { transferDetailSchema, transferPageSchema, transferReceiptPageSchema, transferStatusSchema, transferTimelineSchema,
  type OrganizationProfile, type TransferDetail } from "@supplygrid/contracts";
import { Button } from "@/components/ui/button";
import { TextField } from "@/components/ui/field";
import { EmptyState, ErrorState } from "@/components/ui/status-state";
import { Table, TableCell, TableHead } from "@/components/ui/table";
import { panelClass } from "@/features/organizations/workspace-fields";
import { listWarehouses } from "@/features/warehouses/warehouse-api";
import { commercialError, commercialPoll, commercialQueryKey, commercialRead } from "./commercial-api";
import { CommercialLink, CommercialLoad, CommercialPagination, selectClass } from "./commercial-fields";
import { TransferRequest } from "./transfer-request";
import { TransferActionForm, TransferGrantView, transferActionTitles, type TransferAction } from "./transfer-workflows";

type Props = { workspace: OrganizationProfile; viewer: string };
export type TransferRoute = { view: "list" | "new" | "grants" } | { view: "detail" | "lots"; id: string } |
  { view: "action"; id: string; action: TransferAction; lossId?: string };
const titles: Record<Exclude<TransferRoute["view"], "action">, string> = {
  list: "Stock transfers", new: "Request transfer", detail: "Stock transfer", lots: "Transit lot progress", grants: "Transfer approval limits",
};
export const transferTitle = (route: TransferRoute) => route.view === "action" ? transferActionTitles[route.action] : titles[route.view];
const base = (workspace: OrganizationProfile) => `/${workspace.slug}/transfers`;
const label = (status: string) => status.replaceAll("_", " ");

const unavailable = <ErrorState title="Transfer action unavailable" description="Check the transfer status and your current warehouse permissions." />;

export function TransferView({ workspace, viewer, route }: Props & { route: TransferRoute }) {
  if (!workspace.permissions.includes("transfer:read")) return <ErrorState title="Transfer access required" description="Your current role cannot view transfers." />;
  if (route.view === "list") return <TransferList workspace={workspace} viewer={viewer} />;
  if (route.view === "new") return workspace.permissions.includes("transfer:create") ? <TransferRequest workspace={workspace} viewer={viewer} /> : unavailable;
  if (route.view === "grants") return workspace.isOwner ? <TransferGrantView workspace={workspace} viewer={viewer} /> : unavailable;
  if ("id" in route) return <TransferRecord key={route.id} workspace={workspace} viewer={viewer} route={route} />;
}

function TransferList({ workspace, viewer }: Props) {
  const [filters, setFilters] = useState({ sourceWarehouseId: "", destinationWarehouseId: "", status: "", from: "", through: "" });
  const [cursors, setCursors] = useState([""]);
  const after = cursors.at(-1) ?? "";
  const key = commercialQueryKey(workspace, viewer);
  const warehouses = useQuery({ ...commercialPoll, queryKey: [...key, "transfer-warehouses", "all"],
    queryFn: ({ signal }) => listWarehouses(workspace.id, { status: "all" }, signal) });
  const transfers = useQuery({ ...commercialPoll, queryKey: [...key, "transfer-list", filters, after],
    queryFn: ({ signal }) => commercialRead(workspace.id, "transfers", transferPageSchema, signal, { ...filters, after }) });
  const set = (field: keyof typeof filters, value: string) => { setFilters({ ...filters, [field]: value }); setCursors([""]); };
  return <section className={`${panelClass} space-y-4`}>
    <div className="flex flex-wrap items-center justify-end gap-3">
      {workspace.isOwner && <CommercialLink href={`${base(workspace)}/approval-limits`}>Transfer approval limits</CommercialLink>}
      {workspace.permissions.includes("transfer:create") && <Button asChild><a href={`${base(workspace)}/new`}>Request transfer</a></Button>}
    </div>
    <div className="grid items-end gap-3 sm:grid-cols-3">
      {([ ["sourceWarehouseId", "Source warehouse"], ["destinationWarehouseId", "Destination warehouse"] ] as const).map(([field, title]) =>
        <label className="grid gap-2 text-sm font-medium" key={field}>{title}
          <select aria-label={title} className={selectClass} value={filters[field]} onChange={(event) => set(field, event.target.value)}>
            <option value="">All accessible warehouses</option>
            {warehouses.data?.items.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
        </label>)}
      <label className="grid gap-2 text-sm font-medium">Status<select aria-label="Status" className={selectClass} value={filters.status} onChange={(event) => set("status", event.target.value)}>
        <option value="">All statuses</option>{transferStatusSchema.options.map((status) => <option key={status} value={status}>{label(status)}</option>)}
      </select></label>
      <TextField label="From date (UTC)" type="date" value={filters.from} onChange={(event) => set("from", event.target.value)} />
      <TextField label="Through date (UTC)" type="date" min={filters.from || undefined} value={filters.through} onChange={(event) => set("through", event.target.value)} />
    </div>
    {warehouses.error && <ErrorState title="Warehouse filters unavailable" description={commercialError(warehouses.error)} />}
    <CommercialLoad title="Stock transfers" error={transfers.error} ready={transfers.isFetchedAfterMount && !!transfers.data}>
      {transfers.data?.items.length ? <Table label="Stock transfers"><thead><tr><TableHead>Transfer</TableHead><TableHead>Source</TableHead>
        <TableHead>Destination</TableHead><TableHead>Requested base units</TableHead><TableHead>Status</TableHead><TableHead>Date</TableHead></tr></thead>
        <tbody className="divide-y divide-border">{transfers.data.items.map((item) => <tr key={item.id}>
          <TableCell><CommercialLink href={`${base(workspace)}/${item.id}`}>{item.number}</CommercialLink></TableCell>
          <TableCell>{item.sourceWarehouseName}</TableCell><TableCell>{item.destinationWarehouseName}</TableCell><TableCell>{item.requested}</TableCell>
          <TableCell className="capitalize">{label(item.status)}{item.overdue && <span className="block text-sm text-destructive">Overdue</span>}</TableCell>
          <TableCell>{item.createdAt.slice(0, 10)}</TableCell>
        </tr>)}</tbody></Table> : <EmptyState title="No transfers found" description="Adjust the filters or request a transfer." />}
      <CommercialPagination cursors={cursors} next={transfers.data?.nextCursor} change={setCursors} />
    </CommercialLoad>
  </section>;
}

function TransferRecord({ workspace, viewer, route }: Props & { route: Extract<TransferRoute, { id: string }> }) {
  const path = `${base(workspace)}/${route.id}`;
  const transfer = useQuery({ ...commercialPoll, queryKey: [...commercialQueryKey(workspace, viewer), "transfer", route.id],
    queryFn: ({ signal }) => commercialRead(workspace.id, `transfers/${route.id}`, transferDetailSchema, signal) });
  const t = transfer.data;
  const permitted = route.view === "action" && t && (route.action === "confirm-loss" || route.action === "reject-loss"
    ? t.losses.some((item) => item.id === route.lossId && item.canDecide && (route.action === "reject-loss" ||
      t.lots.some((lot) => lot.id === item.lotId && BigInt(lot.outstanding)>=BigInt(item.quantity)))) : t.actions.includes(route.action));
  return <>
    <nav aria-label="Transfer sections" className="flex flex-wrap gap-4 text-sm"><CommercialLink href={base(workspace)}>All transfers</CommercialLink>
      {route.view !== "detail" && <CommercialLink href={path}>Transfer details</CommercialLink>}</nav>
    <CommercialLoad title="Stock transfer" error={transfer.error} ready={transfer.isFetchedAfterMount && Boolean(t)}>
      {t && route.view === "detail" && <TransferDetailView workspace={workspace} viewer={viewer} transfer={t} />}
      {t && route.view === "lots" && <TransitLots transfer={t} />}
      {t && route.view === "action" && (permitted ? <TransferActionForm workspace={workspace} transfer={t} action={route.action} lossId={route.lossId}
        key={`${route.action}/${route.lossId ?? ""}/${t.version}`} refresh={() => void transfer.refetch()} /> : unavailable)}
    </CommercialLoad>
  </>;
}

function TransferDetailView({ workspace, viewer, transfer }: Props & { transfer: TransferDetail }) {
  const path = `${base(workspace)}/${transfer.id}`;
  const timeline = useQuery({ ...commercialPoll, queryKey: [...commercialQueryKey(workspace, viewer), "transfer-timeline", transfer.id, transfer.version],
    queryFn: ({ signal }) => commercialRead(workspace.id, `transfers/${transfer.id}/timeline`, transferTimelineSchema, signal) });
  return <>
    <section className={`${panelClass} space-y-4`}>
      <div className="flex justify-between gap-3"><div><h2 className="text-lg font-semibold">{transfer.number}</h2>
        <p className="text-sm text-muted-foreground">{transfer.sourceWarehouseName} to {transfer.destinationWarehouseName}</p></div>
      <p className="font-medium capitalize">{label(transfer.status)}</p></div>
      <p className="wrap-anywhere text-sm">{transfer.reason}</p>
      {transfer.dispatchReference && <p className="text-sm">Dispatch reference · {transfer.dispatchReference}</p>}
      {transfer.dueAt && <p className={transfer.overdue ? "text-sm text-destructive" : "text-sm text-muted-foreground"}>
        Receipt due {new Date(transfer.dueAt).toLocaleString()}{transfer.overdue && " · Overdue"}</p>}
      <div className="flex flex-wrap gap-2">{transfer.actions.map((action) => <Button key={action} variant="outline" asChild>
        <a href={`${path}/${action}`}>{transferActionTitles[action as TransferAction]}</a></Button>)}</div>
      {transfer.allocations.some((item) => !item.eligible) && <ErrorState title="Source reservation needs recovery" description="A source lot is ineligible or the reservation window has elapsed." />}
      <Table label="Transfer quantities"><thead><tr><TableHead>SKU</TableHead><TableHead>Requested</TableHead><TableHead>Dispatched</TableHead>
        <TableHead>Received</TableHead><TableHead>Quarantined</TableHead><TableHead>Lost</TableHead><TableHead>In transit</TableHead></tr></thead>
        <tbody className="divide-y divide-border">{transfer.items.map((item) => <tr key={item.id}>
          <TableCell>{item.sku} · {item.name}</TableCell><TableCell>{item.requested}</TableCell><TableCell>{item.dispatched}</TableCell>
          <TableCell>{item.received}</TableCell><TableCell>{item.quarantined}</TableCell><TableCell>{item.lost}</TableCell><TableCell>{item.outstanding}</TableCell>
        </tr>)}</tbody></Table>
      {!!transfer.lots.length && <CommercialLink href={`${path}/lots`}>Transit lot progress</CommercialLink>}
    </section>
    {!!transfer.losses.length && <section className={`${panelClass} space-y-3`}><h2 className="font-semibold">Loss reconciliation</h2>
      <ul className="divide-y divide-border">{transfer.losses.map((item) => <li key={item.id} className="space-y-2 py-3">
        <p className="font-medium">{item.reference} · {item.quantity} base units · {item.status}</p>
        {item.reason && <p className="wrap-anywhere text-sm">{item.reason}</p>}
        {item.evidence && <p className="wrap-anywhere text-sm text-muted-foreground">{item.evidence}</p>}
        {item.canDecide && <div className="flex flex-wrap gap-2">
          {transfer.lots.some((lot) => lot.id === item.lotId && BigInt(lot.outstanding)>=BigInt(item.quantity)) &&
            <Button variant="outline" asChild><a href={`${path}/confirm-loss/${item.id}`}>Confirm transit loss</a></Button>}
          <Button variant="outline" asChild><a href={`${path}/reject-loss/${item.id}`}>Reject loss report</a></Button>
        </div>}
      </li>)}</ul></section>}
    {transfer.dispatchedAt && <TransferReceipts workspace={workspace} viewer={viewer} transfer={transfer} />}
    <section className={`${panelClass} space-y-3`}><h2 className="font-semibold">Transfer timeline</h2>
      <CommercialLoad title="Transfer timeline" error={timeline.error} ready={timeline.isFetchedAfterMount && !!timeline.data}>
        <ol className="space-y-2 text-sm">{timeline.data?.map((event) => <li key={event.id}><span className="capitalize font-medium">{event.action.replaceAll("-", " ")}</span>
          {" · "}<time dateTime={event.occurredAt}>{new Date(event.occurredAt).toLocaleString()}</time></li>)}</ol>
      </CommercialLoad>
    </section>
  </>;
}

function TransitLots({ transfer }: { transfer: TransferDetail }) {
  const costs = transfer.lots.some((lot) => lot.unitCost !== undefined);
  return <section className={`${panelClass} space-y-3`}><h2 className="font-semibold">{transfer.number} · Transit lot progress</h2>
    <p className="text-sm text-muted-foreground">In-transit units become warehouse stock when received into custody.</p>
    {transfer.lots.length ? <Table label="Transit lots"><thead><tr><TableHead>SKU</TableHead><TableHead>Lot</TableHead><TableHead>Expiry</TableHead>
      <TableHead>Dispatched</TableHead><TableHead>Received</TableHead><TableHead>Lost</TableHead><TableHead>Outstanding</TableHead>{costs && <TableHead>Unit cost</TableHead>}</tr></thead>
      <tbody className="divide-y divide-border">{transfer.lots.map((lot) => <tr key={lot.id}>
        <TableCell>{transfer.items.find((item) => item.id === lot.itemId)?.sku}</TableCell><TableCell>{lot.batchCode ?? lot.sourceBatchId.slice(0, 8)}</TableCell>
        <TableCell>{lot.expiresOn ?? "—"}</TableCell><TableCell>{lot.quantity}</TableCell><TableCell>{(BigInt(lot.accepted)+BigInt(lot.quarantined)).toString()}</TableCell>
        <TableCell>{lot.lost}</TableCell><TableCell>{lot.outstanding}</TableCell>{costs && <TableCell>{lot.unitCost == null ? "—" : `${lot.currency} ${lot.unitCost}`}</TableCell>}
      </tr>)}</tbody></Table> : <EmptyState title="No dispatched lots" description="Lot progress is available after dispatch." />}
  </section>;
}

function TransferReceipts({ workspace, viewer, transfer }: Props & { transfer: TransferDetail }) {
  const [cursors, setCursors] = useState([""]);
  const after = cursors.at(-1) ?? "";
  const receipts = useQuery({ ...commercialPoll, queryKey: [...commercialQueryKey(workspace, viewer), "transfer-receipts", transfer.id, transfer.version, after],
    queryFn: ({ signal }) => commercialRead(workspace.id, `transfers/${transfer.id}/receipts`, transferReceiptPageSchema, signal, { after }) });
  return <section className={`${panelClass} space-y-3`}><h2 className="font-semibold">Destination receipts</h2>
    <CommercialLoad title="Destination receipts" error={receipts.error} ready={receipts.isFetchedAfterMount && !!receipts.data}>
      {receipts.data?.items.length ? <Table label="Destination receipts"><thead><tr><TableHead>Reference</TableHead><TableHead>Received</TableHead>
        <TableHead>Accepted</TableHead><TableHead>Quarantined</TableHead></tr></thead>
        <tbody className="divide-y divide-border">{receipts.data.items.map((receipt) => <tr key={receipt.id}>
          <TableCell>{receipt.reference}</TableCell><TableCell>{new Date(receipt.receivedAt).toLocaleString()}</TableCell>
          <TableCell>{receipt.items.reduce((sum, item) => sum+BigInt(item.accepted), BigInt(0)).toString()}</TableCell>
          <TableCell>{receipt.items.reduce((sum, item) => sum+BigInt(item.quarantined), BigInt(0)).toString()}</TableCell>
        </tr>)}</tbody></Table> : <EmptyState title="No destination receipts" description="Actual destination receipts appear here." />}
      <CommercialPagination cursors={cursors} next={receipts.data?.nextCursor} change={setCursors} />
    </CommercialLoad>
  </section>;
}
