"use client";

import { useQuery } from "@tanstack/react-query";
import { useId, useState, type FormEvent } from "react";
import {
  customerDetailSchema, customerPageSchema, inventoryPageSchema, inventoryStockSchema, salesDraftSchema, salesEditSchema,
  type OrganizationProfile, type SalesDetail,
} from "@supplygrid/contracts";
import { Button } from "@/components/ui/button";
import { TextField } from "@/components/ui/field";
import { ErrorState } from "@/components/ui/status-state";
import { listProducts } from "@/features/catalog/product-api";
import { panelClass } from "@/features/organizations/workspace-fields";
import { listWarehouses } from "@/features/warehouses/warehouse-api";
import { commercialError, commercialPoll, commercialQueryKey, commercialRead, navigateCommercial } from "./commercial-api";
import { selectClass } from "./commercial-fields";
import { usePurchaseCommand } from "./purchase-command";

type Props = { workspace: OrganizationProfile; viewer: string; order?: SalesDetail };
type Line = { key: number; variantId: string; label: string; quantity: string; unitPrice: string; taxBps: string; discountBps: string };
const emptyLine = (key: number): Line => ({ key, variantId: "", label: "", quantity: "", unitPrice: "", taxBps: "", discountBps: "" });
const stockPage = inventoryPageSchema(inventoryStockSchema);

export function SalesDraftForm({ workspace, viewer, order }: Props) {
  const fieldId = useId();
  const [customerId, setCustomer] = useState(order?.customerId ?? "");
  const [warehouseId, setWarehouse] = useState(order?.warehouseId ?? "");
  const [customerSearch, searchCustomers] = useState("");
  const [itemSearch, searchItems] = useState("");
  const [invalid, setInvalid] = useState(false);
  const [lines, setLines] = useState<Line[]>(order?.lines.map((line, key) => ({
    key, variantId: line.variantId, label: `${line.sku} · ${line.name}`, quantity: line.ordered,
    unitPrice: line.catalogPrice === false ? line.unitPrice ?? "" : "", taxBps: line.taxBps ? String(line.taxBps) : "",
    discountBps: line.discountBps ? String(line.discountBps) : "",
  })) ?? [emptyLine(0)]);
  const [nextKey, setNextKey] = useState(lines.length);
  const [version] = useState(order?.version);
  const key = commercialQueryKey(workspace, viewer);
  const warehouses = useQuery({ ...commercialPoll, queryKey: [...key, "sales-warehouses"],
    queryFn: ({ signal }) => listWarehouses(workspace.id, { status: "active" }, signal) });
  const customers = useQuery({ ...commercialPoll, queryKey: [...key, "sales-customers", customerSearch],
    queryFn: ({ signal }) => commercialRead(workspace.id, "customers", customerPageSchema, signal, { search: customerSearch }) });
  const customer = useQuery({ ...commercialPoll, enabled: Boolean(customerId), queryKey: [...key, "sales-customer", customerId],
    queryFn: ({ signal }) => commercialRead(workspace.id, `customers/${customerId}`, customerDetailSchema, signal) });
  const products = useQuery({ ...commercialPoll, queryKey: [...key, "sales-catalog", itemSearch],
    queryFn: ({ signal }) => listProducts(workspace.id, { status: "active", sort: "sku", direction: "asc", search: itemSearch || undefined }, "", signal) });
  const command = usePurchaseCommand(workspace.id, order ? `sales-orders/${order.id}` : "sales-orders", order ? "PATCH" : "POST",
    (id) => navigateCommercial(`/${workspace.slug}/sales/${id}`));
  const availableError = customers.error || warehouses.error || customer.error || products.error;

  function update(key: number, change: Partial<Line>) {
    setLines((entries) => entries.map((line) => line.key === key ? { ...line, ...change } : line));
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const input = {
      customerId, warehouseId, addressId: form.get("addressId"), notes: String(form.get("notes") ?? ""),
      lines: lines.map((line) => ({ variantId: line.variantId, quantity: line.quantity,
        ...(workspace.isOwner && line.unitPrice ? { unitPrice: line.unitPrice } : {}),
        ...(workspace.isOwner && line.taxBps ? { taxBps: Number(line.taxBps) } : {}),
        ...(workspace.isOwner && line.discountBps ? { discountBps: Number(line.discountBps) } : {}),
      })),
    };
    const parsed = order ? salesEditSchema.safeParse({ ...input, version }) : salesDraftSchema.safeParse(input);
    setInvalid(!parsed.success);
    if (parsed.success && !availableError) command.mutate(parsed.data);
  }

  return <form className={`${panelClass} space-y-5`} onSubmit={submit}>
    <div className="grid gap-4 sm:grid-cols-2">
      <TextField label="Search customers" value={customerSearch} onChange={(event) => searchCustomers(event.target.value)} maxLength={120} />
      <div className="grid gap-2 text-sm font-medium"><label htmlFor={`${fieldId}-customer`}>Customer</label>
        <select id={`${fieldId}-customer`} className={selectClass} value={customerId} required onChange={(event) => setCustomer(event.target.value)}>
          <option value="">Choose customer</option>
          {customerId && !customers.data?.items.some((item) => item.id === customerId) &&
            <option value={customerId}>{customer.data?.name ?? order?.customerName ?? "Selected customer"}</option>}
          {customers.data?.items.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select>
      </div>
      <div className="grid gap-2 text-sm font-medium"><label htmlFor={`${fieldId}-address`}>Delivery address</label>
        <select key={customerId} id={`${fieldId}-address`} className={selectClass} name="addressId" defaultValue={customerId === order?.customerId ? order?.addressId : ""} required disabled={!customer.data?.addresses.length}>
          <option value="">Choose address</option>
          {customerId === order?.customerId && order?.addressId && !customer.data?.addresses.some((entry) => entry.id === order.addressId) &&
            <option value={order.addressId}>{order.address}</option>}
          {customer.data?.addresses.map((item) => <option key={item.id} value={item.id}>{item.label} · {item.address}</option>)}
        </select>
      </div>
      <div className="grid gap-2 text-sm font-medium"><label htmlFor={`${fieldId}-warehouse`}>Warehouse</label>
        <select id={`${fieldId}-warehouse`} className={selectClass} value={warehouseId} required onChange={(event) => setWarehouse(event.target.value)}>
          <option value="">Choose warehouse</option>
          {order?.warehouseId && !warehouses.data?.items.some((item) => item.id === order.warehouseId) &&
            <option value={order.warehouseId}>{order.warehouseName}</option>}
          {warehouses.data?.items.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select>
      </div>
    </div>
    {customer.data && !customer.data.addresses.length && <ErrorState title="Delivery address required" description="Add an address to this customer’s profile before saving the order." />}
    <TextField label="Search SKUs or products" value={itemSearch} maxLength={120} onChange={(event) => searchItems(event.target.value)} />
    <p className="text-sm text-muted-foreground">Availability is an estimate until the order is confirmed. Quantities use base units.</p>
    <fieldset className="space-y-3">
      <legend className="mb-2 font-semibold">Order lines</legend>
      {lines.map((line, index) => {
        const selected = products.data?.items.find((item) => item.id === line.variantId);
        return <div key={line.key} className="space-y-3 rounded-md border border-border p-3">
          <div className="grid gap-3 sm:grid-cols-[minmax(0,2fr)_1fr]">
            <div className="grid gap-2 text-sm font-medium"><label htmlFor={`${fieldId}-sku-${line.key}`}>SKU for line {index + 1}</label>
              <select id={`${fieldId}-sku-${line.key}`} className={selectClass} value={line.variantId} required onChange={(event) => {
                const choice = products.data?.items.find((item) => item.id === event.target.value);
                update(line.key, { variantId: event.target.value, label: choice ? `${choice.sku} · ${choice.name}` : "", unitPrice: "" });
              }}>
                <option value="">Choose product</option>
                {line.variantId && !selected && <option value={line.variantId}>{line.label}</option>}
                {products.data?.items.map((item) => <option key={item.id} value={item.id}>{item.sku} · {item.name}</option>)}
              </select>
            </div>
            <TextField label={`Quantity for line ${index + 1}`} inputMode="numeric" pattern="[1-9][0-9]*" maxLength={19} value={line.quantity}
              onChange={(event) => update(line.key, { quantity: event.target.value })} required />
          </div>
          {selected?.sellingPrice != null && <p className="text-sm text-muted-foreground">{selected.currency} {selected.sellingPrice} per catalog unit</p>}
          {line.variantId && warehouseId && <Availability workspace={workspace} viewer={viewer} warehouseId={warehouseId} variantId={line.variantId} lines={lines} />}
          {workspace.isOwner && <div className="grid gap-3 sm:grid-cols-3">
            <TextField label="Unit price override" inputMode="decimal" value={line.unitPrice} onChange={(event) => update(line.key, { unitPrice: event.target.value })} />
            <TextField label="Tax (basis points)" type="number" min={0} max={10000} value={line.taxBps} onChange={(event) => update(line.key, { taxBps: event.target.value })} />
            <TextField label="Discount (basis points)" type="number" min={0} max={10000} value={line.discountBps} onChange={(event) => update(line.key, { discountBps: event.target.value })} />
          </div>}
          {lines.length > 1 && <Button type="button" variant="ghost" onClick={() => setLines((entries) => entries.filter((entry) => entry.key !== line.key))}>Remove line {index + 1}</Button>}
        </div>;
      })}
      <Button type="button" variant="outline" disabled={lines.length >= 50} onClick={() => { setLines([...lines, emptyLine(nextKey)]); setNextKey(nextKey + 1); }}>Add line</Button>
    </fieldset>
    <label className="grid gap-2 text-sm font-medium">Notes
      <textarea name="notes" className="min-h-20 rounded-md border border-input bg-background p-3 outline-none focus-visible:ring-2 focus-visible:ring-ring" maxLength={400} defaultValue={order?.notes ?? ""} />
    </label>
    {invalid && <ErrorState title="Check the draft" description="Choose a customer, address and warehouse, and check quantities and pricing on every line." />}
    {(availableError || command.error) && <ErrorState title="Sales draft unavailable" description={commercialError(availableError || command.error)} />}
    <Button type="submit" disabled={command.isPending || !customer.data?.addresses.length || Boolean(availableError)}>{command.isPending ? "Saving…" : "Save draft"}</Button>
  </form>;
}

function Availability({ workspace, viewer, warehouseId, variantId, lines }: Props & { warehouseId: string; variantId: string; lines: Line[] }) {
  const stock = useQuery({ ...commercialPoll, queryKey: [...commercialQueryKey(workspace, viewer), "sales-availability", warehouseId, variantId],
    queryFn: ({ signal }) => commercialRead(workspace.id, "inventory/balances", stockPage, signal, { warehouseId, variantId }) });
  const quantity = stock.data?.items[0]?.eligible ?? "0";
  const requested = lines.filter((line) => line.variantId === variantId && /^[0-9]+$/.test(line.quantity))
    .reduce((sum, line) => sum + BigInt(line.quantity), BigInt(0));
  if (stock.error) return <p className="text-sm text-muted-foreground">Availability estimate unavailable</p>;
  if (!stock.data) return <p className="text-sm text-muted-foreground">Checking availability…</p>;
  return <p className={requested > BigInt(quantity) ? "text-sm text-destructive" : "text-sm text-muted-foreground"}>
    {quantity} eligible base units available{requested > BigInt(quantity) && " · Below requested quantity"}
  </p>;
}
