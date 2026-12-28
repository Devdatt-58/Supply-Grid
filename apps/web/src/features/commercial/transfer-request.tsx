"use client";

import { useQuery } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { inventoryPageSchema, inventoryStockSchema, transferRequestSchema, type OrganizationProfile } from "@supplygrid/contracts";
import { Button } from "@/components/ui/button";
import { TextField } from "@/components/ui/field";
import { ErrorState } from "@/components/ui/status-state";
import { listProducts } from "@/features/catalog/product-api";
import { panelClass } from "@/features/organizations/workspace-fields";
import { fetchWarehouse, listWarehouses } from "@/features/warehouses/warehouse-api";
import { commercialError, commercialPoll, commercialQueryKey, commercialRead, navigateCommercial } from "./commercial-api";
import { CommercialLink, selectClass } from "./commercial-fields";
import { usePurchaseCommand } from "./purchase-command";

type Props = { workspace: OrganizationProfile; viewer: string };
type Line = { key: number; variantId: string; label: string; quantity: string };
const empty = (key: number): Line => ({ key, variantId: "", label: "", quantity: "" });
const stockPage = inventoryPageSchema(inventoryStockSchema);

export function TransferRequest({ workspace, viewer }: Props) {
  const [source, setSource] = useState("");
  const [destination, setDestination] = useState("");
  const [search, setSearch] = useState("");
  const [next, setNext] = useState(1);
  const [lines, setLines] = useState([empty(0)]);
  const [invalid, setInvalid] = useState(false);
  const key = commercialQueryKey(workspace, viewer);
  const base = `/${workspace.slug}/transfers`;
  const warehouses = useQuery({ ...commercialPoll, queryKey: [...key, "transfer-warehouses", "active"],
    queryFn: ({ signal }) => listWarehouses(workspace.id, { status: "active" }, signal) });
  const destinationInfo = useQuery({ ...commercialPoll, enabled: Boolean(destination), queryKey: [...key, "transfer-capacity", destination],
    queryFn: ({ signal }) => fetchWarehouse(workspace.id, destination, signal) });
  const products = useQuery({ ...commercialPoll, queryKey: [...key, "transfer-products", search],
    queryFn: ({ signal }) => listProducts(workspace.id, { status: "active", search: search || undefined, sort: "sku", direction: "asc" }, "", signal) });
  const command = usePurchaseCommand(workspace.id, "transfers", "POST", (id) => navigateCommercial(`${base}/${id}`));
  const error = warehouses.error || products.error || command.error;
  function update(key: number, change: Partial<Line>) {
    setLines((items) => items.map((item) => item.key === key ? { ...item, ...change } : item));
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const parsed = transferRequestSchema.safeParse({ sourceWarehouseId: source, destinationWarehouseId: destination,
      reason: form.get("reason"), lines: lines.map(({ variantId, quantity }) => ({ variantId, quantity })) });
    setInvalid(!parsed.success);
    if (parsed.success) command.mutate(parsed.data);
  }
  return <>
    <CommercialLink href={base}>All transfers</CommercialLink>
    <form onSubmit={submit} className={`${panelClass} space-y-4`}>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="grid gap-2 text-sm font-medium">Source warehouse
          <select aria-label="Source warehouse" className={selectClass} required value={source} onChange={(event) => setSource(event.target.value)}>
            <option value="">Choose source</option>{warehouses.data?.items.filter((item) => item.id !== destination)
              .map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
        </label>
        <label className="grid gap-2 text-sm font-medium">Destination warehouse
          <select aria-label="Destination warehouse" className={selectClass} required value={destination} onChange={(event) => setDestination(event.target.value)}>
            <option value="">Choose destination</option>{warehouses.data?.items.filter((item) => item.id !== source)
              .map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
        </label>
      </div>
      {destinationInfo.data && <p className="text-sm text-muted-foreground">{destinationInfo.data.capacity
        ? `Configured destination capacity · ${destinationInfo.data.capacity.value} ${destinationInfo.data.capacity.unit}` : "Destination capacity is unset"}</p>}
      <TextField label="Search SKUs" value={search} maxLength={120} onChange={(event) => setSearch(event.target.value)} />
      <fieldset className="space-y-3"><legend className="font-semibold">Transfer items</legend>
        {lines.map((line, index) => <div key={line.key} className="grid gap-3 rounded-md border border-border p-3 sm:grid-cols-2">
          <label className="grid gap-2 text-sm font-medium">SKU for line {index + 1}
            <select aria-label={`SKU for line ${index + 1}`} className={selectClass} value={line.variantId} required onChange={(event) => {
              const chosen = products.data?.items.find((item) => item.id === event.target.value);
              update(line.key, { variantId: event.target.value, label: chosen ? `${chosen.sku} · ${chosen.name}` : "" });
            }}>
              <option value="">Choose product</option>
              {line.variantId && !products.data?.items.some((item) => item.id === line.variantId) && <option value={line.variantId}>{line.label}</option>}
              {products.data?.items.map((item) => <option value={item.id} key={item.id}>{item.sku} · {item.name}</option>)}
            </select>
          </label>
          <TextField label={`Quantity for line ${index + 1}`} value={line.quantity} onChange={(event) => update(line.key, { quantity: event.target.value })}
            inputMode="numeric" pattern="[1-9][0-9]*" maxLength={19} required />
          {line.variantId && source && <TransferAvailability workspace={workspace} viewer={viewer} source={source} variant={line.variantId} />}
          {lines.length > 1 && <div><Button type="button" variant="ghost" onClick={() => setLines(lines.filter((item) => item.key !== line.key))}>Remove line {index + 1}</Button></div>}
        </div>)}
        <Button type="button" variant="outline" disabled={lines.length>=50} onClick={() => { setLines([...lines, empty(next)]); setNext(next+1); }}>Add line</Button>
      </fieldset>
      <TextField label="Transfer reason" name="reason" maxLength={400} required />
      {invalid && <ErrorState title="Check the transfer request" description="Choose two distinct warehouses, enter positive quantities and provide a reason." />}
      {error && <ErrorState title="Transfer request unavailable" description={commercialError(error)} />}
      <Button type="submit" disabled={command.isPending || Boolean(warehouses.error || products.error)}>{command.isPending ? "Submitting…" : "Request transfer"}</Button>
    </form>
  </>;
}

function TransferAvailability({ workspace, viewer, source, variant }: Props & { source: string; variant: string }) {
  const stock = useQuery({ ...commercialPoll, queryKey: [...commercialQueryKey(workspace, viewer), "transfer-availability", source, variant],
    queryFn: ({ signal }) => commercialRead(workspace.id, "inventory/balances", stockPage, signal, { warehouseId: source, variantId: variant }) });
  return <p className="text-sm text-muted-foreground sm:col-span-2">{stock.error ? "Source availability estimate unavailable" :
    stock.data ? `${stock.data.items[0]?.eligible ?? "0"} eligible base units at source · estimate until approval` : "Checking source availability…"}</p>;
}
