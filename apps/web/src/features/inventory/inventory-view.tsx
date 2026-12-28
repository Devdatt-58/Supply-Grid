"use client";

import { useQuery } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import type {
  InventoryAdjustment, InventoryBatch, InventoryMovement, InventoryReconciliation, InventoryStock,
} from "@supplygrid/contracts";
import { Button } from "@/components/ui/button";
import { TextField } from "@/components/ui/field";
import { EmptyState, ErrorState, LoadingState } from "@/components/ui/status-state";
import { Table, TableCell, TableHead } from "@/components/ui/table";
import { panelClass } from "@/features/organizations/workspace-fields";
import { fetchInventory, inventoryError, inventoryKey, type InventoryViewName } from "./inventory-api";
import { exact, labels, localTime, useInventoryFilters, WarehouseField, type InventoryProps } from "./inventory-fields";
import { OpeningStockForm } from "./opening-stock";
import { AdjustmentDecision, InventoryAuthority, InventoryPolicyForm, StockAdjustmentForm } from "./stock-adjustment";

export const inventoryTitles = {
  balances: "Inventory", "low-stock": "Low stock", batches: "Batches & lots", expiring: "Expiry monitoring",
  movements: "Stock movements", reservations: "Reservations", adjustments: "Stock adjustments",
  reconciliation: "Stock reconciliation", opening: "Record opening stock", authority: "Stock approval authority", detail: "SKU stock detail",
} as const;
export type InventoryRoute = {
  view: keyof typeof inventoryTitles;
  variantId?: string;
  warehouseId?: string;
  batchId?: string;
};
const tabs: { view: InventoryViewName; path: string }[] = [
  { view: "balances", path: "" }, { view: "batches", path: "/batches" }, { view: "movements", path: "/movements" },
  { view: "reservations", path: "/reservations" }, { view: "adjustments", path: "/adjustments" },
  { view: "expiring", path: "/expiry" }, { view: "low-stock", path: "/low-stock" }, { view: "reconciliation", path: "/reconciliation" },
];

export function InventorySurface({ route, ...props }: InventoryProps & { route: InventoryRoute }) {
  const { workspace } = props;
  const full = workspace.permissions.includes("inventory:read");
  const available = workspace.permissions.includes("inventory:availability:read");
  const canControl = workspace.permissions.includes("inventory:adjust");
  const base = `/${workspace.slug}/inventory`;
  if (!full && !available) return <ErrorState title="Inventory unavailable" description="This area requires inventory access." />;
  if ((route.view === "opening" || route.view === "authority") && !canControl) {
    return <ErrorState title="Inventory action unavailable" description="This action requires inventory administration." />;
  }
  if (!full && route.view !== "balances" && route.view !== "low-stock" && route.view !== "detail") {
    return <ErrorState title="Inventory history unavailable" description="This view requires inventory history access." />;
  }
  return <>
    <nav aria-label="Inventory views" className="flex flex-wrap gap-2">
      {tabs.filter((tab) => full || ["balances", "low-stock"].includes(tab.view)).map((tab) => <Button
        key={tab.view} size="sm" variant={route.view === tab.view ? "secondary" : "ghost"} asChild>
        <a aria-current={route.view === tab.view ? "page" : undefined} href={`${base}${tab.path}`}>{inventoryTitles[tab.view]}</a>
      </Button>)}
      {canControl && <>
        <Button size="sm" variant="outline" asChild><a href={`${base}/opening-stock`}>Record opening stock</a></Button>
        <Button size="sm" variant="outline" asChild><a href={`${base}/approval-authority`}>Approval authority</a></Button>
      </>}
    </nav>
    {route.view === "opening" ? <OpeningStockForm {...props} /> : route.view === "authority" ? <InventoryAuthority {...props} />
      : route.view === "detail" ? <StockDetail {...props} route={route} />
        : <InventoryTable key={`${route.view}:${route.warehouseId ?? ""}:${route.batchId ?? ""}`} {...props} route={route} view={route.view} />}
  </>;
}

function Cells({ values }: { values: readonly ReactNode[] }) {
  return <>{values.map((value, index) => <TableCell key={index}>{value}</TableCell>)}</>;
}

function StockRows({ rows, base, full }: { rows: InventoryStock[]; base: string; full: boolean }) {
  return <Table label="Stock balances">
    <thead className="bg-muted"><tr>
      {["Product / SKU", "Warehouse", ...(full ? ["Physical", "Reserved", "Unusable"] : []), "Available", "Eligible to allocate"].map((title) =>
        <TableHead key={title}>{title}</TableHead>)}
    </tr></thead>
    <tbody className="divide-y divide-border">{rows.map((row) => <tr key={row.id}>
      <TableCell><a className="font-medium text-primary underline" href={`${base}/sku/${row.variantId}/${row.warehouseId}`}>{row.productName}</a>
        <span className="block text-xs text-muted-foreground">{row.sku} · {labels[row.dimension]}</span>
      </TableCell><TableCell>{row.warehouseName}</TableCell>
      <Cells values={[...(full ? [exact(row.physical), exact(row.reserved), exact(row.unusable)] : []), exact(row.available), exact(row.eligible)]} />
    </tr>)}</tbody>
  </Table>;
}

function BatchRows({ rows, base }: { rows: InventoryBatch[]; base: string }) {
  return <Table label="Batch and expiry stock"><thead className="bg-muted"><tr>
    {["Batch", "SKU", "Manufactured", "Expiry", "Physical", "Reserved", "Unusable", "Eligible"].map((title) => <TableHead key={title}>{title}</TableHead>)}
  </tr></thead><tbody className="divide-y divide-border">{rows.map((row) => <tr key={row.id}>
    <TableCell><a className="text-primary underline" href={`${base}/batches/${row.id}`}>{row.batchCode ?? "Internal lot"}</a>
      {row.onHold && <span className="block text-xs text-destructive">Dispatch hold</span>}
    </TableCell>
    <Cells values={[row.sku, row.manufacturedOn ?? "—", row.expiresOn ?? "—", exact(row.physical), exact(row.reserved),
      exact(row.unusable), exact(row.eligible)]} />
  </tr>)}</tbody></Table>;
}

function MovementRows({ rows }: { rows: InventoryMovement[] }) {
  return <Table label="Stock movement history"><thead className="bg-muted"><tr>
    {["Movement", "Time", "Physical Δ", "Reserved Δ", "Unusable Δ", "Reference and reason"].map((title) => <TableHead key={title}>{title}</TableHead>)}
  </tr></thead><tbody className="divide-y divide-border">{rows.map((row) => <tr key={row.id}>
    <Cells values={[row.kind.replaceAll("_", " ").toLowerCase(), localTime(row.occurredAt), exact(row.physicalDelta), exact(row.reservedDelta),
      exact(row.unusableDelta), <div key="reference" className="min-w-48">{row.reason}<span className="block wrap-anywhere text-xs text-muted-foreground">
        {row.referenceType.replaceAll("_", " ")} · {row.referenceId}
      </span></div>]} />
  </tr>)}</tbody></Table>;
}

function ReconciliationRows({ rows }: { rows: InventoryReconciliation[] }) {
  const state = (valid: boolean) => valid ? "Matched" : <strong className="text-destructive">Mismatch</strong>;
  return <Table label="Inventory reconciliation"><thead className="bg-muted"><tr>
    {["SKU", "Lot totals", "Ledger totals", "Reservation totals"].map((title) => <TableHead key={title}>{title}</TableHead>)}
  </tr></thead><tbody className="divide-y divide-border">{rows.map((row) => <tr key={row.id}>
    <Cells values={[row.sku, state(row.lotsMatch), state(row.ledgerMatches), state(row.reservationsMatch)]} />
  </tr>)}</tbody></Table>;
}

function AdjustmentRows({ rows, ...props }: InventoryProps & { rows: InventoryAdjustment[] }) {
  const [selected, select] = useState("");
  const current = rows.find((row) => row.id === selected && row.status === "requested");
  const allowed = props.workspace.permissions.includes("inventory:adjust:approve");
  return <>
    <Table label="Stock adjustment requests"><thead className="bg-muted"><tr>
      {["Action", "Quantity", "Reason", "Status", "Review"].map((title) => <TableHead key={title}>{title}</TableHead>)}
    </tr></thead><tbody className="divide-y divide-border">{rows.map((row) => <tr key={row.id}>
      <Cells values={[row.kind.replaceAll("-", " "), exact(row.quantity), row.reason,
        <span key="status" className="capitalize">{row.status}</span>, allowed && (row.canApprove || row.canReject) ?
          <Button key="review" variant="outline" size="sm" onClick={() => select(row.id)}>Review</Button> :
          row.decisionReason ?? "—"]} />
    </tr>)}</tbody></Table>
    {current && <AdjustmentDecision key={current.id} adjustment={current} {...props} />}
  </>;
}

function InventoryTable({ route, view, ...props }: InventoryProps & { route: InventoryRoute; view: InventoryViewName }) {
  const { workspace, viewer } = props;
  const filter = useInventoryFilters(route.warehouseId);
  const filters = {
    warehouseId: route.warehouseId ?? filter.warehouseId, search: filter.search.trim(),
    after: filter.cursors.at(-1) ?? "", variantId: route.variantId ?? "", batchId: route.batchId ?? "",
  };
  const full = workspace.permissions.includes("inventory:read");
  const base = `/${workspace.slug}/inventory`;
  const query = useQuery({
    queryKey: [...inventoryKey(viewer, workspace.id), view, filters], retry: false, refetchOnMount: "always", refetchInterval: 15_000,
    queryFn: ({ signal }) => fetchInventory(workspace.id, view, filters, signal),
  });
  const data = query.isFetchedAfterMount && !query.isError ? query.data : undefined;
  const next = data?.nextCursor;
  const lot = view === "batches" && route.batchId ? (data?.items as InventoryBatch[] | undefined)?.[0] : undefined;
  const rows = data?.items;
  let content: ReactNode;
  if (query.isError) {
    content = <><ErrorState title="Inventory unavailable" description={inventoryError(query.error)} />
      <Button type="button" variant="outline" onClick={() => void query.refetch()}>Try again</Button></>;
  } else if (!rows) {
    content = <LoadingState label="Checking current stock…" />;
  } else if (rows.length === 0) {
    content = <EmptyState title={view === "reservations" ? "Reservations are unavailable" : "No matching stock records"}
      description={view === "reservations" ? "Reservations will appear when sales and transfers can own them." :
        "Adjust the filters or check the selected warehouse."} />;
  } else {
    switch (view) {
      case "balances": case "low-stock": content = <StockRows rows={rows as InventoryStock[]} base={base} full={full} />; break;
      case "batches": case "expiring": content = <BatchRows rows={rows as InventoryBatch[]} base={base} />; break;
      case "movements": content = <MovementRows rows={rows as InventoryMovement[]} />; break;
      case "adjustments": content = <AdjustmentRows {...props} rows={rows as InventoryAdjustment[]} />; break;
      case "reconciliation": content = <ReconciliationRows rows={rows as InventoryReconciliation[]} />; break;
      case "reservations": content = <Table label="Reservations"><thead><tr>
        {["Reservation", "Remaining", "Status", "Expiry"].map((heading) => <TableHead key={heading}>{heading}</TableHead>)}
      </tr></thead><tbody>{rows.flatMap((row) => "remaining" in row ? <tr key={row.id}><Cells values={[
        row.id, exact(row.remaining), row.status, row.expiresAt ? localTime(row.expiresAt) : "—",
      ]} /></tr> : [])}</tbody></Table>; break;
    }
  }
  return <section className={`${panelClass} space-y-4`} aria-label={inventoryTitles[view]}>
    {!route.batchId && <div className="grid gap-3 sm:grid-cols-2">
      {!route.warehouseId && <WarehouseField {...props} value={filter.warehouseId} onChange={filter.warehouse} />}
      {!route.variantId && <TextField label="Search SKU or product" value={filter.search} maxLength={100}
        onChange={(event) => filter.searchFor(event.currentTarget.value)} />}
    </div>}
    {content}
    {lot && <div className="space-y-3">
      <dl className="grid gap-3 text-sm sm:grid-cols-3">
        <div><dt className="font-medium">Received at</dt><dd>{localTime(lot.receivedAt)}</dd></div>
        <div><dt className="font-medium">Expiry time zone</dt><dd>{lot.expiryTimezone ?? "—"}</dd></div>
        {lot.unitCost != null && <div><dt className="font-medium">Unit cost</dt><dd>{lot.unitCost} {lot.currency}</dd></div>}
      </dl>
      {workspace.permissions.includes("inventory:adjust:request") && <StockAdjustmentForm {...props} key={lot.id} lot={lot} />}
      <Button variant="outline" asChild><a href={`${base}/movements/${lot.id}`}>View batch movements</a></Button>
    </div>}
    {(next || filter.cursors.length > 1) && <nav aria-label="Inventory pagination" className="flex justify-end gap-2">
      <Button variant="outline" disabled={filter.cursors.length < 2} onClick={() => filter.setCursors(filter.cursors.slice(0,-1))}>Previous</Button>
      <Button variant="outline" disabled={!next || query.isFetching} onClick={() => next && filter.setCursors([...filter.cursors,next])}>Next</Button>
    </nav>}
  </section>;
}

function StockDetail({ route, ...props }: InventoryProps & { route: InventoryRoute }) {
  const { workspace } = props;
  const full = workspace.permissions.includes("inventory:read");
  const query = useQuery({
    queryKey: [...inventoryKey(props.viewer, workspace.id), "sku", route.variantId, route.warehouseId],
    enabled: Boolean(route.variantId), retry: false, refetchOnMount: "always", refetchInterval: 15_000,
    queryFn: ({ signal }) => fetchInventory(workspace.id, "balances", { warehouseId: route.warehouseId ?? "" }, signal, route.variantId),
  });
  const stock = query.isFetchedAfterMount && !query.isError ? query.data?.items[0] as InventoryStock | undefined : undefined;
  if (query.isError) return <ErrorState title="SKU stock unavailable" description={inventoryError(query.error)} />;
  if (!query.isFetchedAfterMount) return <LoadingState label="Loading SKU stock…" />;
  if (!stock) return <EmptyState title="No matching stock" description="This warehouse has no stock history for the selected SKU." />;
  const quantities = {
    ...(full && { Physical: stock.physical, Reserved: stock.reserved, Unusable: stock.unusable }),
    Available: stock.available, "Eligible to allocate": stock.eligible,
  };
  return <>
    <section className={`${panelClass} space-y-4`} aria-label="SKU quantities">
      <div><h2 className="text-lg font-semibold">{stock.productName}</h2>
        <p className="text-sm text-muted-foreground">{stock.sku} · {stock.warehouseName}</p></div>
      <dl className="grid gap-3 sm:grid-cols-3">{Object.entries(quantities).map(([label, quantity]) => <div key={label}
        className="rounded-md border border-border p-3"><dt className="text-sm text-muted-foreground">{label}</dt>
        <dd className="text-lg font-semibold">{exact(quantity)} <span className="text-sm">{labels[stock.dimension]}</span></dd>
      </div>)}</dl>
    </section>
    {workspace.permissions.includes("inventory:adjust") && <InventoryPolicyForm {...props} stock={stock} />}
    {full && <><InventoryTable {...props} view="batches" route={route} /><InventoryTable {...props} view="movements" route={route} /></>}
  </>;
}
