"use client";

import { useQuery } from "@tanstack/react-query";
import { useId, useState, type FormEvent } from "react";
import { purchaseDraftSchema, purchaseEditSchema, supplierMappingPageSchema, supplierPageSchema,
  type OrganizationProfile, type PurchaseOrder, type SupplierMapping } from "@supplygrid/contracts";
import { Button } from "@/components/ui/button";
import { TextField } from "@/components/ui/field";
import { ErrorState } from "@/components/ui/status-state";
import { panelClass } from "@/features/organizations/workspace-fields";
import { listWarehouses } from "@/features/warehouses/warehouse-api";
import { commercialError, commercialPoll, commercialQueryKey, commercialRead, navigateCommercial } from "./commercial-api";
import { CommercialLink, CommercialLoad, selectClass } from "./commercial-fields";
import { usePurchaseCommand } from "./purchase-command";

type Props = { workspace: OrganizationProfile; viewer: string; order?: PurchaseOrder };
type DraftLine = { key: number; mappingId: string; quantity: string; taxBps: number; discountBps: number };

export function PurchaseDraft({ workspace, viewer, order }: Props) {
  const [supplierId, setSupplier] = useState(order?.supplierId ?? "");
  const [supplierSearch, setSearch] = useState("");
  const [version] = useState(order?.version);
  const [validation, setValidation] = useState("");
  const [lines, setLines] = useState<DraftLine[]>(order?.items.map((i, key) => ({
    key, mappingId: i.mappingId, quantity: i.ordered, taxBps: i.taxBps ?? 0, discountBps: i.discountBps ?? 0,
  })) ?? [{ key: 0, mappingId: "", quantity: "", taxBps: 0, discountBps: 0 }]);
  const [mappingCursor, setMappingCursor] = useState("");
  const [mappingOptions, setMappingOptions] = useState<SupplierMapping[]>([]);
  const id = useId();
  const key = commercialQueryKey(workspace, viewer);
  const base = `/${workspace.slug}/purchases`;
  const suppliers = useQuery({
    ...commercialPoll, queryKey: [...key, "draft-suppliers", supplierSearch], enabled: !order,
    queryFn: ({ signal }) => commercialRead(workspace.id, "suppliers", supplierPageSchema, signal, { search: supplierSearch }),
  });
  const warehouses = useQuery({
    ...commercialPoll, queryKey: [...key, "draft-warehouses"], enabled: !order,
    queryFn: ({ signal }) => listWarehouses(workspace.id, { status: "active" }, signal),
  });
  const mappings = useQuery({
    ...commercialPoll, queryKey: [...key, "draft-mappings", supplierId, mappingCursor], enabled: !!supplierId,
    queryFn: ({ signal }) => commercialRead(workspace.id, `suppliers/${supplierId}/products`, supplierMappingPageSchema, signal, { after: mappingCursor }),
  });
  const products = Array.from(new Map([...mappingOptions, ...(mappings.data?.items ?? [])]
    .filter((mapping) => mapping.eligible).map((mapping) => [mapping.id, mapping])).values());
  const command = usePurchaseCommand(workspace.id, order ? `purchase-orders/${order.id}` : "purchase-orders",
    order ? "PATCH" : "POST", (saved) => navigateCommercial(`${base}/${saved}`));
  function update(index: number, content: Partial<DraftLine>) {
    setLines((items) => items.map((item, position) => position === index ? { ...item, ...content } : item));
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const draft = { expectedOn: String(form.get("expectedOn") ?? "") || null, notes: String(form.get("notes") ?? "").trim() || null,
      lines: lines.map(({ mappingId, quantity, taxBps, discountBps }) => ({ mappingId, quantity, taxBps, discountBps })) };
    const parsed = order ? purchaseEditSchema.safeParse({ ...draft, version }) :
      purchaseDraftSchema.safeParse({ ...draft, supplierId, warehouseId: form.get("warehouseId") });
    setValidation(parsed.success ? "" : "Select a supplier and warehouse, then enter valid quantities and rates for each line.");
    if (parsed.success && !mappings.error) command.mutate(parsed.data);
  }
  return <form className={`${panelClass} space-y-5`} onSubmit={submit}>
    {order ? <p className="text-sm text-muted-foreground">{order.supplierName} · {order.warehouseName}</p> :
      <div className="grid items-end gap-4 sm:grid-cols-3">
        <TextField label="Search suppliers" value={supplierSearch} onChange={(event) => setSearch(event.target.value)} maxLength={120} />
        <div className="grid gap-2"><label className="text-sm font-medium" htmlFor={id + "-supplier"}>Supplier</label>
          <select id={id + "-supplier"} className={selectClass} value={supplierId} required onChange={(event) => {
            setSupplier(event.target.value); setMappingCursor(""); setMappingOptions([]); setLines([{ key: 0, mappingId: "", quantity: "", taxBps: 0, discountBps: 0 }]);
          }}>
            <option value="">Choose supplier</option>
            {suppliers.data?.items.map((item) => <option value={item.id} key={item.id}>{item.name}</option>)}
          </select>
        </div>
        <div className="grid gap-2"><label className="text-sm font-medium" htmlFor={id + "-warehouse"}>Warehouse</label>
          <select id={id + "-warehouse"} className={selectClass} name="warehouseId" required defaultValue="">
            <option value="">Choose warehouse</option>
            {warehouses.data?.items.map((item) => <option value={item.id} key={item.id}>{item.name}</option>)}
          </select>
        </div>
      </div>}
    {(suppliers.error || warehouses.error) && <ErrorState title="Order options unavailable" description={commercialError(suppliers.error ?? warehouses.error)} />}
    <TextField label="Expected delivery date" name="expectedOn" type="date" defaultValue={order?.expectedOn ?? ""} />
    <TextField label="Purchase notes" name="notes" defaultValue={order?.notes ?? ""} maxLength={400} />
    {supplierId && <CommercialLoad title="Supplier products" error={mappings.error} ready={mappings.isFetchedAfterMount && !!mappings.data}>
      <fieldset className="space-y-3">
        <legend className="mb-2 font-semibold">Order lines</legend>
        {lines.map((line, index) => {
          const mapping = products.find((item) => item.id === line.mappingId);
          const snapshot = order?.items.find((item) => item.mappingId === line.mappingId);
          const price = snapshot?.unitPrice ?? mapping?.unitPrice;
          return <div className="space-y-3 rounded-md border border-border p-3" key={line.key}>
            <div className="grid gap-3 sm:grid-cols-[minmax(0,2fr)_1fr]">
              <div className="grid gap-2"><label className="text-sm font-medium" htmlFor={id + "-" + line.key}>Supplier product {index + 1}</label>
                <select id={id + "-" + line.key} className={selectClass} value={line.mappingId} required
                  onChange={(event) => update(index, { mappingId: event.target.value })}>
                  <option value="">Choose eligible product</option>
                  {snapshot && !mapping && <option value={snapshot.mappingId}>{snapshot.sku} · {snapshot.name}</option>}
                  {products.map((product) => <option key={product.id} value={product.id}>{product.sku} · {product.name}</option>)}
                </select>
                {price !== undefined && <p className="text-sm text-muted-foreground">{workspace.currency} {price} per catalog unit
                  {mapping && ` · MOQ ${mapping.minimum}, multiple ${mapping.multiple} base units`}</p>}
              </div>
              <TextField label="Quantity (base units)" inputMode="numeric" value={line.quantity} required
                onChange={(event) => update(index, { quantity: event.target.value })} />
              <TextField label="Tax (basis points)" description="100 basis points = 1%" type="number" min={0} max={10000}
                value={line.taxBps} onChange={(event) => update(index, { taxBps: event.target.valueAsNumber })} required />
              <TextField label="Discount (basis points)" type="number" min={0} max={10000}
                value={line.discountBps} onChange={(event) => update(index, { discountBps: event.target.valueAsNumber })} required />
            </div>
            {lines.length > 1 && <Button type="button" variant="ghost" onClick={() => setLines(lines.filter((item) => item.key !== line.key))}>Remove line</Button>}
          </div>;
        })}
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" disabled={lines.length >= 125}
            onClick={() => setLines([...lines, { key: Math.max(...lines.map((i) => i.key)) + 1, mappingId: "", quantity: "", taxBps: 0, discountBps: 0 }])}>Add line</Button>
          {mappings.data?.nextCursor && <Button type="button" variant="outline" onClick={() => {
            setMappingOptions(products); setMappingCursor(mappings.data?.nextCursor ?? "");
          }}>Load more supplier products</Button>}
        </div>
      </fieldset>
    </CommercialLoad>}
    {(validation || command.error) && <ErrorState title="Draft could not be saved" description={validation || commercialError(command.error)} />}
    <div className="flex flex-wrap items-center gap-3"><Button disabled={command.isPending || !supplierId || !!mappings.error}>Save draft</Button>
      <CommercialLink href={order ? `${base}/${order.id}` : base}>Cancel</CommercialLink></div>
  </form>;
}
