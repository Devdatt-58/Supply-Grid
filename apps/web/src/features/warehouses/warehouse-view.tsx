"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useState } from "react";
import type { OrganizationProfile, WarehouseDetail } from "@supplygrid/contracts";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogTrigger } from "@/components/ui/dialog";
import { TextField } from "@/components/ui/field";
import { EmptyState, ErrorState, LoadingState } from "@/components/ui/status-state";
import { Table, TableCell, TableHead } from "@/components/ui/table";
import { InventorySurface } from "@/features/inventory/inventory-view";
import { panelClass } from "@/features/organizations/workspace-fields";
import {
  archiveWarehouse, fetchWarehouse, listWarehouses, memberWarehouseState, replaceWarehouseAssignments,
  warehouseError, warehouseKey, warehousePoll, warehouseStaff,
} from "./warehouse-api";
import { WarehouseForm } from "./warehouse-form";

type OverviewRoute = "list" | "new" | "onboarding";
type DetailRoute = "detail" | "edit" | "staff" | "inventory" | "capacity";
export type WarehouseRoute = { view: OverviewRoute } | { view: DetailRoute; id: string };
export const warehouseTitles: Record<OverviewRoute | DetailRoute, string> = {
  list: "Warehouses", new: "Create warehouse", onboarding: "Create your first warehouse",
  detail: "Warehouse details", edit: "Edit warehouse", staff: "Warehouse staff",
  inventory: "Warehouse inventory", capacity: "Warehouse capacity",
};
type Props = { workspace: OrganizationProfile; viewer: string };
type Status = "active" | "archived" | "all";
const selectClass = "h-10 rounded-md border border-input bg-background px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring";
const path = (workspace: OrganizationProfile) => `/${workspace.slug}/warehouses`;

export function WarehouseView({ workspace, viewer, route }: Props & { route: WarehouseRoute }) {
  const canWrite = workspace.permissions.includes("warehouse:write");
  if (!workspace.permissions.includes("warehouse:read")) {
    return <ErrorState title="Warehouses unavailable" description="This area requires warehouse access." />;
  }
  if (route.view === "list") return <WarehouseList workspace={workspace} viewer={viewer} />;
  if (route.view === "new" || route.view === "onboarding") {
    if (!canWrite) return <ErrorState title="Warehouse creation unavailable" description="Your current access does not allow warehouse creation." />;
    if (route.view === "onboarding" && workspace.onboarding.warehouse) {
      return <Button asChild><a href={`/${workspace.slug}/onboarding/resume`}>Continue setup</a></Button>;
    }
    return <WarehouseForm workspace={workspace} viewer={viewer} onboarding={route.view === "onboarding"} />;
  }
  if ("id" in route) return <WarehouseRecord key={route.id} workspace={workspace} viewer={viewer} id={route.id} view={route.view} />;
}

function PageButtons({ cursors, next, setCursors }: {
  cursors: string[]; next?: string | null; setCursors: (cursors: string[]) => void;
}) {
  if (!next && cursors.length === 1) return null;
  return <nav aria-label="Pagination" className="flex justify-end gap-2">
    <Button variant="outline" disabled={cursors.length === 1} onClick={() => setCursors(cursors.slice(0, -1))}>Previous</Button>
    <Button variant="outline" disabled={!next} onClick={() => next && setCursors([...cursors, next])}>Next</Button>
  </nav>;
}

function WarehouseList({ workspace, viewer }: Props) {
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<Status>("active");
  const [order, setOrder] = useState("asc");
  const [cursors, setCursors] = useState([""]);
  const options = { status, order, search: search.trim(), after: cursors.at(-1) ?? "" };
  const list = useQuery({
    ...warehousePoll, queryKey: [...warehouseKey(viewer, workspace.id), "list", options],
    queryFn: ({ signal }) => listWarehouses(workspace.id, options, signal),
  });
  const base = path(workspace);
  return <section className={`${panelClass} space-y-4`} aria-label="Warehouse list">
    <div className="grid items-end gap-3 sm:grid-cols-[1fr_auto_auto_auto]">
      <TextField label="Search warehouses" value={search} maxLength={120} onChange={(event) => { setSearch(event.currentTarget.value); setCursors([""]); }} />
      <label className="grid gap-2 text-sm font-medium">Status
        <select className={selectClass} value={status} onChange={(event) => { setStatus(event.currentTarget.value as Status); setCursors([""]); }}>
          <option value="active">Active</option><option value="archived">Archived</option><option value="all">All statuses</option>
        </select>
      </label>
      <label className="grid gap-2 text-sm font-medium">Sort
        <select className={selectClass} value={order} onChange={(event) => { setOrder(event.currentTarget.value); setCursors([""]); }}>
          <option value="asc">Code A–Z</option><option value="desc">Code Z–A</option>
        </select>
      </label>
      {workspace.permissions.includes("warehouse:write") && <Button asChild><a href={`${base}/new`}>Create warehouse</a></Button>}
    </div>
    {list.isError ? <><ErrorState title="Warehouses unavailable" description={warehouseError(list.error)} />
      <Button variant="outline" onClick={() => void list.refetch()}>Try again</Button></> :
      !list.isFetchedAfterMount || !list.data ? <LoadingState label="Loading warehouses…" /> :
        <>
          <p className="text-sm text-muted-foreground" role="status">{list.data.total} {list.data.total === 1 ? "warehouse" : "warehouses"}</p>
          {list.data.items.length ? <Table label="Warehouses">
            <thead className="bg-muted"><tr><TableHead>Warehouse</TableHead><TableHead>Code</TableHead><TableHead>Locality</TableHead>
              <TableHead>Time zone</TableHead><TableHead>Status</TableHead></tr></thead>
            <tbody className="divide-y divide-border">{list.data.items.map((item) => <tr key={item.id}>
              <TableCell><a className="font-medium text-primary underline" href={`${base}/${item.id}`}>{item.name}</a></TableCell>
              <TableCell>{item.code}</TableCell><TableCell>{item.locality}, {item.country}</TableCell>
              <TableCell>{item.timezone}</TableCell><TableCell className="capitalize">{item.status}</TableCell>
            </tr>)}</tbody>
          </Table> : <EmptyState title="No warehouses found" description="No accessible warehouses match these filters." />}
          <PageButtons cursors={cursors} next={list.data.nextCursor} setCursors={setCursors} />
        </>}
  </section>;
}

function WarehouseRecord({ workspace, viewer, id, view }: Props & { id: string; view: DetailRoute }) {
  const record = useQuery({
    ...warehousePoll, queryKey: [...warehouseKey(viewer, workspace.id), "detail", id],
    queryFn: ({ signal }) => fetchWarehouse(workspace.id, id, signal),
  });
  if (record.isError) return <ErrorState title="Warehouse unavailable" description={warehouseError(record.error)} />;
  if (!record.isFetchedAfterMount || !record.data) return <LoadingState label="Loading warehouse…" />;
  const warehouse = record.data;
  const current = `${path(workspace)}/${warehouse.id}`;
  const active = warehouse.status === "active";
  const canWrite = active && workspace.permissions.includes("warehouse:write");
  const canManage = active && workspace.permissions.includes("warehouse:staff:manage");
  if (view === "edit") return canWrite ? <WarehouseForm workspace={workspace} viewer={viewer} warehouse={warehouse} />
    : <ErrorState title="Editing unavailable" description="Your current access or the warehouse status prevents editing." />;
  const tabs = [
    ["detail", "Overview", current],
    ...(canManage ? [["staff", "Staff", `${current}/staff`]] : []),
    ["inventory", "Inventory", `${current}/inventory`], ["capacity", "Capacity", `${current}/capacity`],
  ];
  return <>
    <a href={path(workspace)} className="text-sm font-medium text-primary underline">All warehouses</a>
    <section className={`${panelClass} space-y-4`} aria-label={warehouse.name}>
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div><h2 className="wrap-anywhere text-xl font-semibold">{warehouse.name}</h2>
          <p className="text-sm text-muted-foreground">{warehouse.code} · {active ? "Active" : "Archived"}</p></div>
        <div className="flex flex-wrap gap-2">
          {canWrite && <Button variant="outline" asChild><a href={`${current}/edit`}>Edit warehouse</a></Button>}
          {active && workspace.permissions.includes("warehouse:archive") &&
            <ArchiveWarehouse warehouse={warehouse} workspace={workspace} viewer={viewer} />}
        </div>
      </header>
      <nav aria-label="Warehouse details" className="flex flex-wrap gap-2 border-b border-border pb-3">
        {tabs.map(([tab, label, link]) => <Button variant={tab === view ? "secondary" : "ghost"} key={tab} asChild>
          <a aria-current={tab === view ? "page" : undefined} href={link}>{label}</a>
        </Button>)}
      </nav>
      {view === "detail" && <WarehouseOverview warehouse={warehouse} />}
      {view === "inventory" && <InventorySurface workspace={workspace} viewer={viewer} route={{ view: "balances", warehouseId: id }} />}
      {view === "capacity" && <CapacityCard warehouse={warehouse} editPath={canWrite ? `${current}/edit` : undefined} />}
      {view === "staff" && (canManage ? <Staff workspace={workspace} viewer={viewer} id={id} /> :
        <ErrorState title="Staff unavailable" description="Warehouse staff access requires current management permission." />)}
    </section>
  </>;
}

function WarehouseOverview({ warehouse }: { warehouse: WarehouseDetail }) {
  const { address } = warehouse;
  const location = [address.locality, address.region, address.postalCode, address.country].filter(Boolean).join(", ");
  return <dl className="grid gap-4 sm:grid-cols-2">
    <div><dt className="font-medium">Address</dt><dd className="wrap-anywhere text-muted-foreground">{address.line1}<br />
      {address.line2 && <>{address.line2}<br /></>}{location}</dd></div>
    <div><dt className="font-medium">Time zone</dt><dd className="text-muted-foreground">{warehouse.timezone}</dd></div>
    {warehouse.phone && <div><dt className="font-medium">Contact phone</dt><dd className="text-muted-foreground">{warehouse.phone}</dd></div>}
    {warehouse.coordinates && <div><dt className="font-medium">Coordinates</dt>
      <dd className="text-muted-foreground">{warehouse.coordinates.latitude}, {warehouse.coordinates.longitude}</dd></div>}
  </dl>;
}

function CapacityCard({ warehouse, editPath }: { warehouse: WarehouseDetail; editPath?: string }) {
  const unit = { pallet: "pallet positions", kg: "kg", L: "L" } as const;
  const capacity = warehouse.capacity;
  return <div className="space-y-3">
    <dl className="grid gap-4 sm:grid-cols-2">
      <div><dt className="font-medium">Configured capacity</dt><dd>{capacity ? `${capacity.value} ${unit[capacity.unit]}` : "Unknown"}</dd></div>
      <div><dt className="font-medium">Utilization</dt><dd>Unavailable until inventory measurements are available.</dd></div>
    </dl>
    {editPath && <Button variant="outline" asChild><a href={editPath}>Configure capacity</a></Button>}
  </div>;
}

function ArchiveWarehouse({ workspace, viewer, warehouse }: Props & { warehouse: WarehouseDetail }) {
  const client = useQueryClient();
  const router = useRouter();
  const [version, setVersion] = useState(warehouse.version);
  const archive = useMutation({
    mutationFn: () => archiveWarehouse(workspace.id, warehouse.id, version),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: warehouseKey(viewer, workspace.id) });
      router.push(`${path(workspace)}/${warehouse.id}`);
    },
  });
  return <Dialog onOpenChange={(open) => { if (open) { archive.reset(); setVersion(warehouse.version); } }}>
    <DialogTrigger asChild><Button variant="outline">Archive warehouse</Button></DialogTrigger>
    <DialogContent title={`Archive ${warehouse.name}?`} description="Archiving retires active staff assignments and keeps the warehouse in history.">
      {archive.isError && <ErrorState title="Warehouse could not be archived" description={warehouseError(archive.error)} />}
      <div className="flex flex-wrap justify-end gap-2">
        <DialogClose asChild><Button type="button" variant="outline" disabled={archive.isPending}>Cancel</Button></DialogClose>
        {archive.isError && <Button type="button" variant="outline" onClick={() => window.location.reload()}>Load latest</Button>}
        <Button type="button" variant="destructive" disabled={archive.isPending || archive.isError}
          onClick={() => archive.mutate()}>{archive.isPending ? "Archiving…" : "Confirm archive"}</Button>
      </div>
    </DialogContent>
  </Dialog>;
}

function Staff({ workspace, viewer, id }: Props & { id: string }) {
  const client = useQueryClient();
  const [search, setSearch] = useState("");
  const [assigned, setAssigned] = useState(true);
  const [cursors, setCursors] = useState([""]);
  const after = cursors.at(-1) ?? "";
  const queryKey = [...warehouseKey(viewer, workspace.id), "staff", id] as const;
  const staff = useQuery({
    ...warehousePoll, queryKey: [...queryKey, search, assigned, after],
    queryFn: ({ signal }) => warehouseStaff(workspace.id, id, search.trim(), assigned, after, signal),
  });
  const change = useMutation({
    mutationFn: async ({ member, add }: { member: string; add: boolean }) => {
      const state = await memberWarehouseState(workspace.id, member, AbortSignal.timeout(10_000));
      const warehouseIds = new Set(state.warehouseIds);
      if (add) warehouseIds.add(id);
      else warehouseIds.delete(id);
      return replaceWarehouseAssignments(workspace.id, member, { ...state, warehouseIds: [...warehouseIds] });
    },
    onSettled: async () => client.invalidateQueries({ queryKey: warehouseKey(viewer, workspace.id) }),
  });
  return <div className="space-y-4">
    <div className="flex flex-wrap items-end gap-3">
      <TextField label="Search staff" value={search} maxLength={120} onChange={(event) => { setSearch(event.currentTarget.value); setCursors([""]); }} />
      <Button variant="outline" onClick={() => { setAssigned(!assigned); setCursors([""]); }}>
        {assigned ? "Show eligible staff" : "Show assigned staff"}
      </Button>
    </div>
    {change.isError && <ErrorState title="Assignment could not be saved" description={warehouseError(change.error)} />}
    {change.isSuccess && <p role="status" className="text-sm text-muted-foreground">Assignment updated.</p>}
    {staff.isError ? <ErrorState title="Staff unavailable" description={warehouseError(staff.error)} /> :
      !staff.isFetchedAfterMount || !staff.data ? <LoadingState label="Loading warehouse staff…" /> :
        <>
          {staff.data.items.length ? <Table label="Warehouse staff">
            <thead className="bg-muted"><tr><TableHead>Employee</TableHead><TableHead>Assignment</TableHead><TableHead>Action</TableHead></tr></thead>
            <tbody className="divide-y divide-border">{staff.data.items.map((item) => <tr key={item.id}>
              <TableCell>{item.name}</TableCell><TableCell>{item.assigned ? "Assigned" : "Unassigned"}</TableCell>
              <TableCell><Button variant="outline" size="sm" disabled={change.isPending}
                aria-label={`${item.assigned ? "Remove" : "Assign"} ${item.name}`}
                onClick={() => change.mutate({ member: item.id, add: !item.assigned })}>
                {item.assigned ? "Remove" : "Assign"}
              </Button></TableCell>
            </tr>)}</tbody>
          </Table> : <EmptyState title={assigned ? "No assigned staff" : "No eligible staff found"}
            description={assigned ? "Show eligible staff to assign a location." : "Eligible active employees appear here."} />}
          <PageButtons cursors={cursors} next={staff.data.nextCursor} setCursors={setCursors} />
        </>}
  </div>;
}
