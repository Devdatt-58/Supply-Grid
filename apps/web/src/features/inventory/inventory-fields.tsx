"use client";

import { useInfiniteQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useId, useRef, useState, type ReactNode } from "react";
import { type OrganizationProfile } from "@supplygrid/contracts";
import { Button } from "@/components/ui/button";
import { ErrorState } from "@/components/ui/status-state";
import { workspaceDataKey, workspaceListKey } from "@/features/organizations/organization-api";
import { listWarehouses, warehouseKey, warehousePoll } from "@/features/warehouses/warehouse-api";
import { inventoryCommand, inventoryError, inventoryKey } from "./inventory-api";

export type InventoryProps = { workspace: OrganizationProfile; viewer: string };
export const stockSelect = "h-10 min-w-0 rounded-md border border-input bg-background px-3 text-sm focus-visible:ring-2 focus-visible:ring-ring";
export const labels = { count: "pieces", mass: "mg", volume: "µL" } as const;
export const exact = (value?: string) => value === undefined ? "—" : new Intl.NumberFormat("en-IN").format(BigInt(value));
export const localTime = (value: string) => new Date(value).toLocaleString();

export function WarehouseField({ workspace, viewer, value, onChange, required = false }: InventoryProps & {
  value: string; onChange: (id: string) => void; required?: boolean;
}) {
  const id = useId();
  const locations = useInfiniteQuery({
    ...warehousePoll, queryKey: [...warehouseKey(viewer, workspace.id), "selector"], initialPageParam: "",
    queryFn: ({ signal, pageParam }) => listWarehouses(workspace.id, { status: "active", limit: "50", after: pageParam }, signal),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  });
  const rows = locations.isFetchedAfterMount && !locations.isError ? locations.data?.pages.flatMap((page) => page.items) ?? [] : [];
  return <div className="grid gap-2">
    <label htmlFor={id} className="text-sm font-medium">Warehouse</label>
    <select id={id} className={stockSelect} value={value} required={required} onChange={(event) => onChange(event.currentTarget.value)}>
      <option value="">{required ? "Choose warehouse" : "All accessible warehouses"}</option>
      {rows.map((row) => <option key={row.id} value={row.id}>{row.name} ({row.code})</option>)}
    </select>
    {locations.hasNextPage && <Button variant="outline" type="button" disabled={locations.isFetching}
      onClick={() => void locations.fetchNextPage()}>Load more warehouses</Button>}
    {locations.isError && <p role="alert" className="text-sm text-destructive">Warehouse choices are unavailable.</p>}
  </div>;
}

export function StockSelect({ label, children, name, required, defaultValue }: {
  label: string; children: ReactNode; name: string; required?: boolean; defaultValue?: string;
}) {
  const id = useId();
  return <div className="grid gap-2">
    <label htmlFor={id} className="text-sm font-medium">{label}</label>
    <select id={id} className={stockSelect} name={name} required={required} defaultValue={defaultValue}>{children}</select>
  </div>;
}

export const field = (form: FormData, name: string) => String(form.get(name) ?? "").trim();
export function useInventoryCommand({ workspace, viewer }: InventoryProps) {
  const client = useQueryClient();
  const previous = useRef<{ fingerprint: string; key: string } | undefined>(undefined);
  const mutation = useMutation({
    mutationFn: ({ action, input, method }: { action: string; input: object; method?: string }) => {
      const fingerprint = JSON.stringify([action, input, method]);
      if (previous.current?.fingerprint !== fingerprint) previous.current = { fingerprint, key: crypto.randomUUID() };
      return inventoryCommand(workspace.id, action, input, previous.current.key, method);
    },
    onSuccess: async () => {
      await Promise.all([
        client.invalidateQueries({ queryKey: inventoryKey(viewer, workspace.id) }),
        client.invalidateQueries({ queryKey: workspaceDataKey(viewer, workspace.id) }),
        client.invalidateQueries({ queryKey: workspaceListKey(viewer) }),
      ]);
    },
  });
  return mutation;
}

export function InventoryFeedback({ error, success }: { error: unknown; success?: string }) {
  if (error) return <ErrorState title="Inventory action unavailable" description={inventoryError(error)} />;
  if (success) return <p role="status" className="rounded-md border border-success bg-muted p-3 text-sm">{success}</p>;
  return null;
}

export function useInventoryFilters(initialWarehouse = "") {
  const [warehouseId, setWarehouse] = useState(initialWarehouse);
  const [search, setSearch] = useState("");
  const [cursors, setCursors] = useState([""]);
  return {
    warehouseId, search, cursors, setCursors,
    warehouse(value: string) { setWarehouse(value); setCursors([""]); },
    searchFor(value: string) { setSearch(value); setCursors([""]); },
  };
}
