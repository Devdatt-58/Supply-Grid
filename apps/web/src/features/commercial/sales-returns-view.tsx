"use client";

import { useQuery } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import {
  salesPageSchema, salesReturnCommandSchemas, salesReturnGrantInputSchema, salesReturnGrantPageSchema, salesReturnPageSchema,
  salesReturnRequestSchema, salesReturnSchema, type OrganizationProfile, type SalesDetail, type SalesReturn, type SalesReturnCommand,
} from "@supplygrid/contracts";
import { Button } from "@/components/ui/button";
import { TextField } from "@/components/ui/field";
import { EmptyState, ErrorState } from "@/components/ui/status-state";
import { Table, TableCell, TableHead } from "@/components/ui/table";
import { employees } from "@/features/employees/employee-api";
import { panelClass } from "@/features/organizations/workspace-fields";
import { listWarehouses } from "@/features/warehouses/warehouse-api";
import { commercialError, commercialPoll, commercialQueryKey, commercialRead, navigateCommercial } from "./commercial-api";
import { CommercialLink, CommercialLoad, CommercialPagination, selectClass } from "./commercial-fields";
import { usePurchaseCommand } from "./purchase-command";

type Props = { workspace: OrganizationProfile; viewer: string };
const base = (workspace: OrganizationProfile) => `/${workspace.slug}/sales`;
const returnLabels: Record<SalesReturnCommand, string> = { inspect: "Record inspection", approve: "Approve return", reject: "Reject return", execute: "Execute return" };

export function ReturnList({ workspace, viewer, orderId }: Props & { orderId?: string }) {
  const [cursors, setCursors] = useState([""]);
  const [status, setStatus] = useState("");
  const path = orderId ? `sales-orders/${orderId}/returns` : "sales-returns";
  const after = cursors.at(-1) ?? "";
  const query = useQuery({ ...commercialPoll, queryKey: [...commercialQueryKey(workspace, viewer), path, after, status],
    queryFn: ({ signal }) => commercialRead(workspace.id, path, salesReturnPageSchema, signal, { after, status }) });
  return <section className={`${panelClass} space-y-4`}>
    <div className="flex flex-wrap items-end justify-between gap-3">
      {orderId ? <h2 className="font-semibold">Customer returns</h2> : <CommercialLink href={base(workspace)}>Sales orders</CommercialLink>}
      <label className="grid gap-2 text-sm font-medium">Return status<select className={selectClass} value={status} onChange={(event) => { setStatus(event.target.value); setCursors([""]); }}>
        <option value="">All statuses</option>{["requested", "inspected", "approved", "executed", "rejected"].map((value) => <option key={value} value={value}>{value}</option>)}
      </select></label>
      {!orderId && workspace.permissions.includes("sales:create") && <Button asChild><a href={`${base(workspace)}/returns/new`}>Request return</a></Button>}
    </div>
    <CommercialLoad title="Sales returns" error={query.error} ready={query.isFetchedAfterMount && !!query.data}>
      {query.data?.items.length ? <Table label="Sales returns">
        <thead><tr><TableHead>Return</TableHead><TableHead>Order</TableHead><TableHead>Reference</TableHead><TableHead>Status</TableHead></tr></thead>
        <tbody className="divide-y divide-border">{query.data.items.map((item) => <tr key={item.id}>
          <TableCell><CommercialLink href={`${base(workspace)}/returns/${item.id}`}>{item.number}</CommercialLink></TableCell>
          <TableCell><CommercialLink href={`${base(workspace)}/${item.orderId}`}>{item.orderNumber}</CommercialLink></TableCell>
          <TableCell>{item.reference}</TableCell><TableCell className="capitalize">{item.status}</TableCell>
        </tr>)}</tbody>
      </Table> : <EmptyState title="No returns found" description="Return requests and their inspection status appear here." />}
      <CommercialPagination cursors={cursors} next={query.data?.nextCursor} change={setCursors} />
    </CommercialLoad>
  </section>;
}

export function ReturnOrderLookup({ workspace, viewer }: Props) {
  const [number, setNumber] = useState("");
  const query = useQuery({ ...commercialPoll, enabled: number.trim().length>0,
    queryKey: [...commercialQueryKey(workspace, viewer), "return-orders", number],
    queryFn: ({ signal }) => commercialRead(workspace.id, "sales-orders", salesPageSchema, signal, { search: number.trim() }) });
  const orders = query.data?.items.filter((order) => order.status === "dispatched" || order.status === "delivered");
  return <section className={`${panelClass} space-y-4`}>
    <TextField label="Find the dispatched order by number" maxLength={120} value={number} onChange={(event) => setNumber(event.target.value)} />
    {number.trim() && <CommercialLoad title="Dispatched orders" error={query.error} ready={query.isFetchedAfterMount && !!query.data}>
      {orders?.length ? <ul className="space-y-2">{orders.map((order) => <li key={order.id}>
        <CommercialLink href={`${base(workspace)}/${order.id}/return`}>{order.number} · {order.warehouseName}</CommercialLink>
      </li>)}</ul> : <EmptyState title="No dispatched orders found" description="Check the sales order number and warehouse access." />}
    </CommercialLoad>}
  </section>;
}

export function ReturnRequest({ workspace, order }: { workspace: OrganizationProfile; order: SalesDetail }) {
  const [invalid, setInvalid] = useState(false);
  const [version] = useState(order.version);
  const command = usePurchaseCommand(workspace.id, `sales-orders/${order.id}/returns`, "POST", (id) => navigateCommercial(`${base(workspace)}/returns/${id}`));
  const lots = order.allocations ?? [];
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const items = lots.flatMap((lot, index) => form.get(`qty-${index}`) ? [
      { reservationId: lot.reservationId, batchId: lot.batchId, quantity: form.get(`qty-${index}`) },
    ] : []);
    const parsed = salesReturnRequestSchema.safeParse({ version, items, reason: form.get("reason"), reference: form.get("reference") });
    setInvalid(!parsed.success);
    if (parsed.success) command.mutate(parsed.data);
  }
  return <form className={`${panelClass} space-y-4`} onSubmit={submit}>
    <p className="font-medium">{order.number} · {order.warehouseName}</p>
    <TextField label="Customer return reference" name="reference" required maxLength={80} />
    <TextField label="Return reason" name="reason" required maxLength={400} />
    <fieldset className="space-y-3"><legend className="font-semibold">Original dispatched lots</legend>
      {lots.map((lot, index) => <TextField key={`${lot.reservationId}/${lot.batchId}`} inputMode="numeric" pattern="[1-9][0-9]*" name={`qty-${index}`}
        maxLength={19} label={`${order.lines.find((line) => line.id === lot.itemId)?.sku} · ${lot.batchCode ?? lot.batchId.slice(0, 8)}`}
        description={`Dispatched ${lot.quantity} base units. Leave blank to omit this lot.`} />)}
    </fieldset>
    {invalid && <ErrorState title="Check the return request" description="Enter a reference, reason and quantity for at least one dispatched lot." />}
    {command.error && <ErrorState title="Return request failed" description={commercialError(command.error)} />}
    <Button type="submit" disabled={command.isPending || !lots.length}>{command.isPending ? "Submitting…" : "Request return"}</Button>
  </form>;
}

export function ReturnDetail({ workspace, viewer, id }: Props & { id: string }) {
  const [action, setAction] = useState<SalesReturnCommand | null>(null);
  const query = useQuery({ ...commercialPoll, queryKey: [...commercialQueryKey(workspace, viewer), "return", id],
    queryFn: ({ signal }) => commercialRead(workspace.id, `sales-returns/${id}`, salesReturnSchema, signal) });
  const returned = query.data;
  return <>
    <nav className="flex gap-4 text-sm" aria-label="Return sections"><CommercialLink href={`${base(workspace)}/returns`}>Sales returns</CommercialLink>
      {returned && <CommercialLink href={`${base(workspace)}/${returned.orderId}`}>Original sales order</CommercialLink>}</nav>
    <CommercialLoad title="Customer return" error={query.error} ready={query.isFetchedAfterMount && !!returned}>
      {returned && <section className={`${panelClass} space-y-4`}>
        <div className="flex justify-between gap-2"><h2 className="text-lg font-semibold">{returned.number} · {returned.orderNumber}</h2><span className="capitalize">{returned.status}</span></div>
        <Table label="Return items"><thead><tr><TableHead>SKU</TableHead><TableHead>Quantity</TableHead><TableHead>Condition</TableHead><TableHead>Disposition</TableHead></tr></thead>
          <tbody className="divide-y divide-border">{returned.items.map((item) => <tr key={item.id}><TableCell>{item.sku}</TableCell><TableCell>{item.quantity}</TableCell>
            <TableCell>{item.condition ?? "Pending inspection"}</TableCell><TableCell>{item.disposition ?? "—"}</TableCell></tr>)}</tbody></Table>
        <div className="flex flex-wrap gap-2">{returned.actions.map((name) => <Button type="button" variant="outline" key={name}
          onClick={() => setAction(name as SalesReturnCommand)}>{returnLabels[name as SalesReturnCommand]}</Button>)}</div>
        {action && returned.actions.includes(action) && <ReturnAction key={action} workspace={workspace} returned={returned} action={action} />}
      </section>}
    </CommercialLoad>
  </>;
}

function ReturnAction({ workspace, returned, action }: { workspace: OrganizationProfile; returned: SalesReturn; action: SalesReturnCommand }) {
  const [invalid, setInvalid] = useState(false);
  const [version] = useState(returned.version);
  const command = usePurchaseCommand(workspace.id, `sales-orders/${returned.orderId}/returns/${returned.id}/${action}`,
    "POST", (id) => navigateCommercial(`${base(workspace)}/returns/${id}`));
  const hasCustody = returned.items.some((item) => item.disposition === "sellable" || item.disposition === "quarantine");
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const parsed = salesReturnCommandSchemas[action].safeParse({ version, reason: form.get("reason"),
      ...(action === "execute" && { receivedIntoCustody: form.has("custody") }),
      ...(action === "inspect" && { items: returned.items.map((item) => ({ id: item.id,
        condition: form.get(`condition-${item.id}`), disposition: form.get(`disposition-${item.id}`),
        disposedOutsideCustody: form.has(`disposal-${item.id}`),
      })) }),
    });
    setInvalid(!parsed.success);
    if (parsed.success) command.mutate(parsed.data);
  }
  return <form className="space-y-4 border-t border-border pt-4" onSubmit={submit}>
    {action === "inspect" && returned.items.map((item) => <fieldset key={item.id} className="grid gap-3 rounded-md border border-border p-3 sm:grid-cols-2">
      <legend className="px-1 font-medium">{item.sku} · {item.quantity} · lot {item.batchId.slice(0, 8)}</legend>
      <label className="grid gap-2 text-sm font-medium">Condition<select className={selectClass} name={`condition-${item.id}`} defaultValue={item.condition ?? ""} required>
        <option value="">Choose condition</option>{["sound", "damaged", "expired", "unverified"].map((value) => <option key={value} value={value}>{value}</option>)}
      </select></label>
      <label className="grid gap-2 text-sm font-medium">Disposition<select className={selectClass} name={`disposition-${item.id}`} defaultValue={item.disposition ?? ""} required>
        <option value="">Choose disposition</option><option value="sellable">Sellable</option><option value="quarantine">Quarantine</option>
        <option value="noncustody">No custody</option><option value="disposal">Disposal outside custody</option>
      </select></label>
      <label className="flex items-center gap-2 text-sm sm:col-span-2"><input type="checkbox" name={`disposal-${item.id}`} /> Verify disposal occurred outside warehouse custody</label>
    </fieldset>)}
    <TextField name="reason" label={action === "inspect" ? "Inspection evidence" : "Reason"} required maxLength={400} />
    {action === "execute" && hasCustody && <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="custody" required /> Confirm physical receipt of all approved custody items</label>}
    {invalid && <ErrorState title="Check return details" description="Complete the required fields before submitting." />}
    {command.error && <ErrorState title="Return action failed" description={commercialError(command.error)} />}
    <Button type="submit" disabled={command.isPending}>{command.isPending ? "Submitting…" : returnLabels[action]}</Button>
  </form>;
}

export function ReturnGrantView({ workspace, viewer }: Props) {
  const [cursors, setCursors] = useState([""]);
  const [invalid, setInvalid] = useState(false);
  const after = cursors.at(-1) ?? "";
  const key = commercialQueryKey(workspace, viewer);
  const grants = useQuery({ ...commercialPoll, queryKey: [...key, "return-grants", after],
    queryFn: ({ signal }) => commercialRead(workspace.id, "sales-return-approval-grants", salesReturnGrantPageSchema, signal, { after }) });
  const members = useQuery({ ...commercialPoll, queryKey: [...key, "return-approvers"],
    queryFn: ({ signal }) => employees(workspace.id, new URLSearchParams({ role: "operations_manager", status: "active" }), signal) });
  const warehouses = useQuery({ ...commercialPoll, queryKey: [...key, "sales-warehouses"],
    queryFn: ({ signal }) => listWarehouses(workspace.id, { status: "active" }, signal) });
  const command = usePurchaseCommand(workspace.id, "sales-return-approval-grants", "PUT", () => navigateCommercial(`${base(workspace)}/returns/approval-limits`));
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const parsed = salesReturnGrantInputSchema.safeParse({ warehouseId: form.get("warehouse"), membershipId: form.get("member"), maximum: form.get("maximum") });
    setInvalid(!parsed.success);
    if (parsed.success) command.mutate(parsed.data);
  }
  return <section className={`${panelClass} space-y-4`}>
    <CommercialLink href={base(workspace)}>Sales orders</CommercialLink>
    <form className="grid items-end gap-3 sm:grid-cols-3" onSubmit={submit}>
      <label className="grid gap-2 text-sm font-medium">Operations manager<select className={selectClass} name="member" required>
        <option value="">Choose employee</option>{members.data?.data.map((item) => <option value={item.id} key={item.id}>{item.name}</option>)}
      </select></label>
      <label className="grid gap-2 text-sm font-medium">Warehouse<select className={selectClass} name="warehouse" required>
        <option value="">Choose warehouse</option>{warehouses.data?.items.map((item) => <option value={item.id} key={item.id}>{item.name}</option>)}
      </select></label>
      <TextField label={`Approval limit (${workspace.currency})`} name="maximum" inputMode="decimal" maxLength={19} required />
      <Button type="submit" disabled={command.isPending}>Set approval limit</Button>
    </form>
    {invalid && <ErrorState title="Check approval limit" description="Choose the employee and warehouse and enter a valid monetary limit." />}
    {(command.error || members.error || warehouses.error) && <ErrorState title="Approval limits unavailable" description={commercialError(command.error || members.error || warehouses.error)} />}
    <CommercialLoad title="Approval limits" error={grants.error} ready={grants.isFetchedAfterMount && !!grants.data}>
      {grants.data?.items.length ? <Table label="Sales return approval limits">
        <thead><tr><TableHead>Employee</TableHead><TableHead>Warehouse</TableHead><TableHead>Limit</TableHead><TableHead>Action</TableHead></tr></thead>
        <tbody className="divide-y divide-border">{grants.data.items.map((grant) => <tr key={grant.id}>
          <TableCell>{members.data?.data.find((item) => item.id === grant.membershipId)?.name ?? "Unavailable employee"}</TableCell>
          <TableCell>{warehouses.data?.items.find((item) => item.id === grant.warehouseId)?.name ?? "Unavailable warehouse"}</TableCell>
          <TableCell>{grant.currency} {grant.maximum}</TableCell><TableCell><Button type="button" variant="outline" disabled={command.isPending}
            onClick={() => command.mutate({ warehouseId: grant.warehouseId, membershipId: grant.membershipId, maximum: null })}>Revoke</Button></TableCell>
        </tr>)}</tbody>
      </Table> : <EmptyState title="No approval limits" description="Set a warehouse-specific limit before an operations manager approves returns." />}
      <CommercialPagination cursors={cursors} next={grants.data?.nextCursor} change={setCursors} />
    </CommercialLoad>
  </section>;
}
