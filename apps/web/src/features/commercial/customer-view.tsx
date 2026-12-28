"use client";

import { useMutation, useQuery } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import {
  customerAddressEditSchema, customerAddressInputSchema, customerDetailSchema, customerEditSchema, customerInputSchema,
  customerPageSchema, salesPageSchema, type CustomerAddress, type CustomerDetail, type OrganizationProfile,
} from "@supplygrid/contracts";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTrigger } from "@/components/ui/dialog";
import { TextField } from "@/components/ui/field";
import { EmptyState, ErrorState } from "@/components/ui/status-state";
import { Table, TableCell, TableHead } from "@/components/ui/table";
import { panelClass } from "@/features/organizations/workspace-fields";
import { commercialError, commercialPoll, commercialQueryKey, commercialRead, commercialWrite, navigateCommercial } from "./commercial-api";
import { CommercialLink, CommercialLoad, CommercialPagination, selectClass } from "./commercial-fields";

type Props = { workspace: OrganizationProfile; viewer: string };
export type CustomerRoute = { view: "list" | "new" } |
  { view: "detail" | "edit" | "address" | "orders"; id: string } |
  { view: "edit-address"; id: string; addressId: string };
export const customerTitles: Record<CustomerRoute["view"], string> = {
  list: "Customers", new: "Add customer", detail: "Customer profile", edit: "Edit customer", address: "Add customer address",
  orders: "Customer order history", "edit-address": "Edit customer address",
};
const base = (workspace: OrganizationProfile) => `/${workspace.slug}/customers`;
const canEdit = (workspace: OrganizationProfile) => workspace.permissions.includes("sales:create");

export function CustomerView({ workspace, viewer, route }: Props & { route: CustomerRoute }) {
  if (!workspace.permissions.includes("customer:read")) return <ErrorState title="Customer access required" description="Your current role cannot view customer records." />;
  if (route.view === "list") return <CustomerList workspace={workspace} viewer={viewer} />;
  if (route.view === "new") return canEdit(workspace) ? <CustomerForm workspace={workspace} /> : <CustomerEditDenied />;
  if ("id" in route) return <CustomerRecord key={route.id} workspace={workspace} viewer={viewer} route={route} />;
}

function CustomerEditDenied() {
  return <ErrorState title="Customer change unavailable" description="Check the customer status and your current permissions." />;
}

function CustomerList({ workspace, viewer }: Props) {
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("active");
  const [cursors, setCursors] = useState([""]);
  const filters = { search, status, after: cursors.at(-1) ?? "" };
  const list = useQuery({ ...commercialPoll, queryKey: [...commercialQueryKey(workspace, viewer), "customers", filters],
    queryFn: ({ signal }) => commercialRead(workspace.id, "customers", customerPageSchema, signal, filters) });
  return <section className={`${panelClass} space-y-4`} aria-label="Customer directory">
    <div className="grid items-end gap-3 sm:grid-cols-[1fr_auto_auto]">
      <TextField label="Search customers" value={search} maxLength={120} onChange={(event) => { setSearch(event.target.value); setCursors([""]); }} />
      <label className="grid gap-2 text-sm font-medium">Status
        <select className={selectClass} value={status} onChange={(event) => { setStatus(event.target.value); setCursors([""]); }}>
          <option value="active">Active</option><option value="archived">Archived</option><option value="all">All customers</option>
        </select>
      </label>
      {canEdit(workspace) && <Button asChild><a href={`${base(workspace)}/new`}>Add customer</a></Button>}
    </div>
    <CommercialLoad title="Customers" error={list.error} ready={list.isFetchedAfterMount && !!list.data}>
      {list.data?.items.length ? <Table label="Customers">
        <thead><tr><TableHead>Customer</TableHead><TableHead>Contact</TableHead><TableHead>Phone</TableHead><TableHead>Status</TableHead></tr></thead>
        <tbody className="divide-y divide-border">{list.data.items.map((item) => <tr key={item.id}>
          <TableCell><CommercialLink href={`${base(workspace)}/${item.id}`}>{item.name}</CommercialLink></TableCell>
          <TableCell>{item.contactName ?? item.email ?? "—"}</TableCell><TableCell>{item.phone ?? "—"}</TableCell>
          <TableCell>{item.active ? "Active" : "Archived"}</TableCell>
        </tr>)}</tbody>
      </Table> : <EmptyState title="No customers found" description="Adjust your search or status filter." />}
      <CommercialPagination cursors={cursors} next={list.data?.nextCursor} change={setCursors} />
    </CommercialLoad>
  </section>;
}

function CustomerRecord({ workspace, viewer, route }: Props & { route: Extract<CustomerRoute, { id: string }> }) {
  const page = `${base(workspace)}/${route.id}`;
  const detail = useQuery({ ...commercialPoll, queryKey: [...commercialQueryKey(workspace, viewer), "customer", route.id],
    queryFn: ({ signal }) => commercialRead(workspace.id, `customers/${route.id}`, customerDetailSchema, signal) });
  const item = detail.data;
  const history = workspace.permissions.includes("sales:read");
  return <>
    <nav aria-label="Customer sections" className="flex flex-wrap gap-4 text-sm">
      <CommercialLink href={base(workspace)}>All customers</CommercialLink><CommercialLink href={page}>Profile</CommercialLink>
      {history && <CommercialLink href={`${page}/orders`}>Order history</CommercialLink>}
    </nav>
    <CommercialLoad title="Customer profile" error={detail.error} ready={detail.isFetchedAfterMount && !!item}>
      {item && route.view === "detail" && <CustomerProfile workspace={workspace} customer={item} />}
      {item && route.view === "edit" && (item.active && canEdit(workspace) ? <CustomerForm workspace={workspace} customer={item} /> : <CustomerEditDenied />)}
      {item && route.view === "address" && (item.active && canEdit(workspace) ? <AddressForm workspace={workspace} customer={item} /> : <CustomerEditDenied />)}
      {item && route.view === "edit-address" && (() => {
        const address = item.addresses.find((entry) => entry.id === route.addressId);
        return item.active && canEdit(workspace) && address
          ? <AddressForm workspace={workspace} customer={item} address={address} /> : <CustomerEditDenied />;
      })()}
      {item && route.view === "orders" && (history ? <CustomerOrders workspace={workspace} viewer={viewer} id={item.id} /> : <CustomerEditDenied />)}
    </CommercialLoad>
  </>;
}

function CustomerProfile({ workspace, customer }: { workspace: OrganizationProfile; customer: CustomerDetail }) {
  const page = `${base(workspace)}/${customer.id}`;
  const endpoint = `customers/${customer.id}`;
  const editable = canEdit(workspace) && customer.active;
  return <>
    <section className={`${panelClass} space-y-4`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div><h2 className="wrap-anywhere text-lg font-semibold">{customer.name}</h2><p className="text-sm text-muted-foreground">{customer.active ? "Active" : "Archived"}</p></div>
        {editable && <div className="flex flex-wrap gap-2"><Button asChild variant="outline"><a href={`${page}/edit`}>Edit customer</a></Button>
          {workspace.isOwner && <ArchiveControl workspace={workspace} endpoint={`${endpoint}/archive`} version={customer.version} page={page} label="Archive customer" />}
        </div>}
      </div>
      <dl className="grid gap-4 sm:grid-cols-2">
        {[["Contact name", customer.contactName], ["Email", customer.email], ["Phone", customer.phone], ["GSTIN", customer.gstin]].map(([label, value]) =>
          <div key={label}><dt className="text-sm text-muted-foreground">{label}</dt><dd className="wrap-anywhere">{value ?? "—"}</dd></div>)}
      </dl>
    </section>
    <section className={`${panelClass} space-y-4`}>
      <div className="flex flex-wrap justify-between gap-3"><h2 className="text-lg font-semibold">Delivery addresses</h2>
        {editable && <Button asChild variant="outline"><a href={`${page}/address`}>Add address</a></Button>}
      </div>
      {customer.addresses.length ? <ul className="divide-y divide-border">{customer.addresses.map((entry) => <li key={entry.id} className="flex flex-wrap justify-between gap-3 py-3">
        <div className="min-w-0 wrap-anywhere"><p className="font-medium">{entry.label}</p><p className="text-sm text-muted-foreground">{entry.address}</p></div>
        {editable && <div className="flex flex-wrap gap-2"><Button asChild variant="outline"><a href={`${page}/address/${entry.id}`}>Edit address</a></Button>
          {workspace.isOwner && <ArchiveControl workspace={workspace} endpoint={`${endpoint}/addresses/${entry.id}/archive`}
            version={entry.version} page={page} label="Archive address" />}</div>}
      </li>)}</ul> : <EmptyState title="No addresses" description="Add a delivery address before creating an order for this customer." />}
    </section>
  </>;
}

function ArchiveControl({ workspace, endpoint, page, version, label }: { workspace: OrganizationProfile; endpoint: string; page: string; version: number; label: string }) {
  const archive = useMutation({ mutationFn: () => commercialWrite(workspace.id, endpoint, "POST", { version }), onSuccess: () => navigateCommercial(page) });
  return <Dialog><DialogTrigger asChild><Button variant="outline">{label}</Button></DialogTrigger>
    <DialogContent title={label} description="Archiving removes this record from new orders and preserves sales history.">
      {archive.error && <ErrorState title="Archive failed" description={commercialError(archive.error)} />}
      <Button variant="destructive" disabled={archive.isPending} onClick={() => archive.mutate()}>{archive.isPending ? "Archiving…" : "Confirm archive"}</Button>
    </DialogContent></Dialog>;
}

function CustomerForm({ workspace, customer }: { workspace: OrganizationProfile; customer?: CustomerDetail }) {
  const [invalid, setInvalid] = useState(false);
  const save = useMutation({ mutationFn: (input: object) => commercialWrite(workspace.id,
    customer ? `customers/${customer.id}` : "customers", customer ? "PATCH" : "POST", input),
  onSuccess: ({ id }) => navigateCommercial(`${base(workspace)}/${id}`) });
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const value = (key: string) => String(form.get(key) ?? "").trim() || null;
    const input = { name: value("name"), contactName: value("contactName"), email: value("email"), phone: value("phone"), gstin: value("gstin")?.toUpperCase() ?? null };
    const parsed = customer ? customerEditSchema.safeParse({ ...input, version: customer.version }) : customerInputSchema.safeParse(input);
    setInvalid(!parsed.success);
    if (parsed.success) save.mutate(parsed.data);
  }
  return <form className={`${panelClass} space-y-4`} onSubmit={submit}>
    <TextField name="name" label="Customer name" defaultValue={customer?.name} maxLength={120} required />
    <div className="grid gap-4 sm:grid-cols-2">
      <TextField name="contactName" label="Contact name" defaultValue={customer?.contactName ?? ""} maxLength={120} />
      <TextField name="email" label="Email" type="email" defaultValue={customer?.email ?? ""} maxLength={254} />
      <TextField name="phone" label="Phone" type="tel" defaultValue={customer?.phone ?? ""} maxLength={32} />
      <TextField name="gstin" label="GSTIN (optional)" defaultValue={customer?.gstin ?? ""} maxLength={15} />
    </div>
    {invalid && <ErrorState title="Check customer details" description="Enter a name and valid contact details and GSTIN where provided." />}
    {save.error && <ErrorState title="Customer could not be saved" description={commercialError(save.error)} />}
    <Button type="submit" disabled={save.isPending}>{save.isPending ? "Saving…" : "Save customer"}</Button>
  </form>;
}

function AddressForm({ workspace, customer, address }: { workspace: OrganizationProfile; customer: CustomerDetail; address?: CustomerAddress }) {
  const [invalid, setInvalid] = useState(false);
  const endpoint = `customers/${customer.id}/addresses`;
  const save = useMutation({ mutationFn: (input: object) => commercialWrite(workspace.id,
    address ? `${endpoint}/${address.id}` : endpoint, address ? "PATCH" : "POST", input),
  onSuccess: () => navigateCommercial(`${base(workspace)}/${customer.id}`) });
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const input = { label: form.get("label"), address: form.get("address") };
    const parsed = address ? customerAddressEditSchema.safeParse({ ...input, version: address.version }) : customerAddressInputSchema.safeParse(input);
    setInvalid(!parsed.success);
    if (parsed.success) save.mutate(parsed.data);
  }
  return <form className={`${panelClass} space-y-4`} onSubmit={submit}>
    <TextField name="label" label="Address label" defaultValue={address?.label} maxLength={80} required />
    <TextField name="address" label="Delivery address" defaultValue={address?.address} maxLength={400} required />
    {invalid && <ErrorState title="Check the address" description="Enter a label and a delivery address." />}
    {save.error && <ErrorState title="Address could not be saved" description={commercialError(save.error)} />}
    <Button type="submit" disabled={save.isPending}>{save.isPending ? "Saving…" : "Save address"}</Button>
  </form>;
}

function CustomerOrders({ workspace, viewer, id }: Props & { id: string }) {
  const [cursors, setCursors] = useState([""]);
  const after = cursors.at(-1) ?? "";
  const query = useQuery({ ...commercialPoll, queryKey: [...commercialQueryKey(workspace, viewer), "customer-orders", id, after],
    queryFn: ({ signal }) => commercialRead(workspace.id, `customers/${id}/orders`, salesPageSchema, signal, { after }) });
  return <section className={`${panelClass} space-y-4`}>
    <CommercialLoad title="Order history" error={query.error} ready={query.isFetchedAfterMount && !!query.data}>
      {query.data?.items.length ? <Table label="Customer order history">
        <thead><tr><TableHead>Order</TableHead><TableHead>Date</TableHead><TableHead>Status</TableHead><TableHead>Total</TableHead></tr></thead>
        <tbody className="divide-y divide-border">{query.data.items.map((order) => <tr key={order.id}>
          <TableCell><CommercialLink href={`/${workspace.slug}/sales/${order.id}`}>{order.number}</CommercialLink></TableCell>
          <TableCell>{order.createdAt.slice(0, 10)}</TableCell><TableCell className="capitalize">{order.status.replaceAll("_", " ")}</TableCell>
          <TableCell>{order.total !== undefined ? `${order.currency} ${order.total}` : "—"}</TableCell>
        </tr>)}</tbody>
      </Table> : <EmptyState title="No orders" description="Orders for this customer appear here when you have access to their fulfillment warehouse." />}
      <CommercialPagination cursors={cursors} next={query.data?.nextCursor} change={setCursors} />
    </CommercialLoad>
  </section>;
}
