"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useId, useState, type FormEvent } from "react";
import {
  supplierEditSchema, supplierInputSchema, supplierMappingEditSchema, supplierMappingInputSchema, supplierMappingPageSchema,
  supplierPageSchema, supplierPricePageSchema, supplierSchema, type OrganizationProfile, type Supplier, type SupplierMapping,
} from "@supplygrid/contracts";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTrigger } from "@/components/ui/dialog";
import { TextField } from "@/components/ui/field";
import { EmptyState, ErrorState } from "@/components/ui/status-state";
import { Table, TableCell, TableHead } from "@/components/ui/table";
import { listProducts } from "@/features/catalog/product-api";
import { panelClass } from "@/features/organizations/workspace-fields";
import { commercialError, commercialPoll, commercialQueryKey, commercialRead, commercialWrite, navigateCommercial, supplierDetails } from "./commercial-api";
import { CommercialLink, CommercialLoad, CommercialPagination, selectClass } from "./commercial-fields";
import { PurchaseOrdersList } from "./purchase-view";

type Props = { workspace: OrganizationProfile; viewer: string };
export type SupplierRoute = { view: "list" | "new" } |
  { view: "detail" | "edit" | "products" | "prices" | "purchase-history"; id: string };
export const supplierTitles: Record<SupplierRoute["view"], string> = {
  list: "Suppliers", new: "Add supplier", detail: "Supplier profile", edit: "Edit supplier", products: "Supplier products",
  prices: "Price history", "purchase-history": "Supplier purchase history",
};
const base = (workspace: OrganizationProfile) => `/${workspace.slug}/suppliers`;
const canWrite = (workspace: OrganizationProfile) => workspace.permissions.includes("supplier:write");
const hasCost = (workspace: OrganizationProfile) => workspace.permissions.includes("purchase:cost:read");

export function SupplierView({ workspace, viewer, route }: Props & { route: SupplierRoute }) {
  if (!workspace.permissions.includes("supplier:read")) return <ErrorState title="Supplier access required" description="Your current permissions do not include suppliers." />;
  if (route.view === "list") return <SupplierList workspace={workspace} viewer={viewer} />;
  if (route.view === "new") return canWrite(workspace) && <SupplierForm workspace={workspace} />;
  if ("id" in route) return <SupplierRecord key={route.id} workspace={workspace} viewer={viewer} route={route} />;
}

function SupplierList({ workspace, viewer }: Props) {
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("active");
  const [cursors, setCursors] = useState([""]);
  const filters = { search, status, after: cursors.at(-1) ?? "" };
  const list = useQuery({ ...commercialPoll, queryKey: [...commercialQueryKey(workspace, viewer), "suppliers", filters],
    queryFn: ({ signal }) => commercialRead(workspace.id, "suppliers", supplierPageSchema, signal, filters) });
  return <section className={`${panelClass} space-y-4`} aria-label="Supplier directory">
    <div className="grid items-end gap-3 sm:grid-cols-[1fr_auto_auto]">
      <TextField label="Search suppliers" value={search} maxLength={120} onChange={(event) => { setSearch(event.target.value); setCursors([""]); }} />
      <label className="grid gap-2 text-sm font-medium">Status
        <select className={selectClass} value={status} onChange={(event) => { setStatus(event.target.value); setCursors([""]); }}>
          <option value="active">Active</option><option value="archived">Archived</option><option value="all">All suppliers</option>
        </select>
      </label>
      {canWrite(workspace) && <Button asChild><a href={`${base(workspace)}/new`}>Add supplier</a></Button>}
    </div>
    <CommercialLoad title="Suppliers" error={list.error} ready={list.isFetchedAfterMount && !!list.data}>
      {list.data?.items.length ? <Table label="Suppliers">
        <thead><tr><TableHead>Supplier</TableHead><TableHead>Contact</TableHead><TableHead>Phone</TableHead>
          {hasCost(workspace) && <TableHead>Payment terms</TableHead>}<TableHead>Status</TableHead></tr></thead>
        <tbody className="divide-y divide-border">{list.data.items.map((item) => <tr key={item.id}>
          <TableCell><CommercialLink href={`${base(workspace)}/${item.id}`}>{item.name}</CommercialLink></TableCell>
          <TableCell>{item.contactName ?? item.email ?? "—"}</TableCell><TableCell>{item.phone ?? "—"}</TableCell>
          {hasCost(workspace) && <TableCell>{item.paymentTerms ?? "—"}</TableCell>}
          <TableCell>{item.active ? "Active" : "Archived"}</TableCell>
        </tr>)}</tbody>
      </Table> : <EmptyState title="No suppliers found" description="Adjust your search or status filter." />}
      <CommercialPagination cursors={cursors} next={list.data?.nextCursor} change={setCursors} />
    </CommercialLoad>
  </section>;
}

function SupplierRecord({ workspace, viewer, route }: Props & { route: Extract<SupplierRoute, { id: string }> }) {
  const client = useQueryClient();
  const id = route.id;
  const url = `suppliers/${id}`;
  const page = `${base(workspace)}/${id}`;
  const key = commercialQueryKey(workspace, viewer);
  const record = useQuery({ ...commercialPoll, queryKey: [...key, url],
    queryFn: ({ signal }) => commercialRead(workspace.id, url, supplierSchema, signal) });
  const archive = useMutation({
    mutationFn: (version: number) => commercialWrite(workspace.id, `${url}/archive`, "POST", { version }),
    onSuccess: async () => { await client.invalidateQueries({ queryKey: key }); navigateCommercial(page); },
  });
  const supplier = record.data;
  return <>
    <nav aria-label="Supplier sections" className="flex flex-wrap gap-4 text-sm">
      <CommercialLink href={base(workspace)}>All suppliers</CommercialLink><CommercialLink href={page}>Profile</CommercialLink>
      <CommercialLink href={`${page}/products`}>Supplied products</CommercialLink>
      {hasCost(workspace) && <CommercialLink href={`${page}/prices`}>Price history</CommercialLink>}
      {workspace.permissions.includes("purchase:read") && <CommercialLink href={`${page}/purchase-history`}>Purchase history</CommercialLink>}
    </nav>
    <CommercialLoad title="Supplier profile" error={record.error} ready={record.isFetchedAfterMount && !!supplier}>
      {supplier && route.view === "edit" && canWrite(workspace) && supplier.active && <SupplierForm workspace={workspace} supplier={supplier} />}
      {supplier && route.view === "detail" && <section className={`${panelClass} space-y-4`}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div><h2 className="text-lg font-semibold">{supplier.name}</h2><p className="text-sm text-muted-foreground">{supplier.active ? "Active" : "Archived"}</p></div>
          {canWrite(workspace) && supplier.active && <div className="flex gap-2">
            <Button variant="outline" asChild><a href={`${page}/edit`}>Edit supplier</a></Button>
            <Dialog><DialogTrigger asChild><Button variant="outline">Archive supplier</Button></DialogTrigger>
              <DialogContent title="Archive supplier" description="Archiving this supplier removes it from new purchasing workflows.">
                {archive.error && <ErrorState title="Supplier could not be archived" description={commercialError(archive.error)} />}
                <Button variant="destructive" disabled={archive.isPending} onClick={() => archive.mutate(supplier.version)}>Confirm archive</Button>
              </DialogContent>
            </Dialog>
          </div>}
        </div>
        <dl className="grid gap-4 sm:grid-cols-2">{supplierDetails(supplier).map(([label, value]) =>
          <div key={label}><dt className="text-sm text-muted-foreground">{label}</dt><dd className="wrap-anywhere">{value ?? "—"}</dd></div>)}</dl>
      </section>}
      {supplier && route.view === "products" && <SupplierProducts workspace={workspace} viewer={viewer} supplier={supplier} />}
      {supplier && route.view === "prices" && hasCost(workspace) && <SupplierPrices workspace={workspace} viewer={viewer} id={id} />}
      {supplier && route.view === "purchase-history" && workspace.permissions.includes("purchase:read") &&
        <PurchaseOrdersList workspace={workspace} viewer={viewer} supplierId={id} />}
    </CommercialLoad>
  </>;
}

function SupplierForm({ workspace, supplier }: { workspace: OrganizationProfile; supplier?: Supplier }) {
  const [version] = useState(supplier?.version);
  const [validation, setValidation] = useState("");
  const mutation = useMutation({
    mutationFn: (input: object) => commercialWrite(workspace.id, supplier ? `suppliers/${supplier.id}` : "suppliers", supplier ? "PATCH" : "POST", input),
    onSuccess: ({ id }) => navigateCommercial(`${base(workspace)}/${id}`),
  });
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const field = (name: string) => String(data.get(name) ?? "").trim() || null;
    const input = { name: field("name"), contactName: field("contactName"), email: field("email"), phone: field("phone"),
      address: field("address"), gstin: field("gstin")?.toUpperCase() ?? null, paymentTerms: field("paymentTerms") };
    const result = version === undefined ? supplierInputSchema.safeParse(input) : supplierEditSchema.safeParse({ ...input, version });
    setValidation(result.success ? "" : "Check the supplier contact, tax identifier and payment terms.");
    if (result.success) mutation.mutate(result.data);
  }
  return <form className={`${panelClass} space-y-4`} onSubmit={submit}>
    <div className="grid gap-4 sm:grid-cols-2">
      <TextField label="Supplier name" name="name" defaultValue={supplier?.name} required maxLength={120} />
      <TextField label="Contact name" name="contactName" defaultValue={supplier?.contactName ?? ""} maxLength={120} />
      <TextField label="Email" name="email" type="email" defaultValue={supplier?.email ?? ""} maxLength={254} />
      <TextField label="Phone" name="phone" type="tel" defaultValue={supplier?.phone ?? ""} maxLength={32} />
      <TextField label="Address" name="address" defaultValue={supplier?.address ?? ""} maxLength={400} />
      <TextField label="GSTIN" name="gstin" defaultValue={supplier?.gstin ?? ""} maxLength={15} />
      {hasCost(workspace) && <TextField label="Payment terms" name="paymentTerms" defaultValue={supplier?.paymentTerms ?? ""} maxLength={240} />}
    </div>
    {(validation || mutation.error) && <ErrorState title="Supplier could not be saved" description={validation || commercialError(mutation.error)} />}
    <div className="flex gap-2"><Button disabled={mutation.isPending}>Save supplier</Button>
      <Button variant="outline" asChild><a href={supplier ? `${base(workspace)}/${supplier.id}` : base(workspace)}>Cancel</a></Button></div>
  </form>;
}

function SupplierProducts({ workspace, viewer, supplier }: Props & { supplier: Supplier }) {
  const [cursors, setCursors] = useState([""]);
  const after = cursors.at(-1) ?? "";
  const path = `suppliers/${supplier.id}/products`;
  const list = useQuery({ ...commercialPoll, queryKey: [...commercialQueryKey(workspace, viewer), path, after],
    queryFn: ({ signal }) => commercialRead(workspace.id, path, supplierMappingPageSchema, signal, { after }) });
  const editable = supplier.active && canWrite(workspace) && hasCost(workspace);
  return <section className={`${panelClass} space-y-4`}>
    {editable && <MappingDialog workspace={workspace} viewer={viewer} supplier={supplier} />}
    <CommercialLoad title="Supplier products" error={list.error} ready={list.isFetchedAfterMount && !!list.data}>
      {list.data?.items.length ? <Table label="Supplied products">
        <thead><tr><TableHead>Product</TableHead><TableHead>Supplier SKU</TableHead>{hasCost(workspace) && <TableHead>Unit price</TableHead>}
          <TableHead>MOQ</TableHead><TableHead>Pack multiple</TableHead><TableHead>Lead time</TableHead><TableHead>Status</TableHead>
          {editable && <TableHead>Actions</TableHead>}</tr></thead>
        <tbody className="divide-y divide-border">{list.data.items.map((item) => <tr key={item.id}>
          <TableCell>{item.name} · {item.sku}</TableCell><TableCell>{item.supplierSku}</TableCell>
          {hasCost(workspace) && <TableCell>{item.unitPrice === undefined ? "—" : `${item.currency} ${item.unitPrice}`}</TableCell>}
          <TableCell>{item.minimum}</TableCell><TableCell>{item.multiple}</TableCell><TableCell>{item.leadDays} days</TableCell>
          <TableCell>{item.eligible ? "Eligible" : "Inactive"}</TableCell>
          {editable && <TableCell><MappingDialog workspace={workspace} viewer={viewer} supplier={supplier} mapping={item} /></TableCell>}
        </tr>)}</tbody>
      </Table> : <EmptyState title="No supplier products" description="Product mappings appear here when they are added." />}
      <CommercialPagination cursors={cursors} next={list.data?.nextCursor} change={setCursors} />
    </CommercialLoad>
  </section>;
}

function MappingDialog(props: Props & { supplier: Supplier; mapping?: SupplierMapping }) {
  const [open, setOpen] = useState(false);
  const label = props.mapping ? "Edit mapping" : "Add product mapping";
  return <Dialog open={open} onOpenChange={setOpen}>
    <DialogTrigger asChild><Button variant={props.mapping ? "outline" : "default"}>{label}</Button></DialogTrigger>
    <DialogContent title={label} description={props.supplier.name}>
      {open && <MappingForm {...props} close={() => setOpen(false)} />}
    </DialogContent>
  </Dialog>;
}

function MappingForm({ workspace, viewer, supplier, mapping, close }: Props & { supplier: Supplier; mapping?: SupplierMapping; close: () => void }) {
  const variantField = useId();
  const [search, setSearch] = useState("");
  const [version] = useState(mapping?.version);
  const [validation, setValidation] = useState("");
  const client = useQueryClient();
  const key = commercialQueryKey(workspace, viewer);
  const options = useQuery({ ...commercialPoll, queryKey: [...key, "mapping-catalog", search], enabled: !mapping,
    queryFn: ({ signal }) => listProducts(workspace.id, { search, status: "active", sort: "sku", direction: "asc" }, "", signal) });
  const mutation = useMutation({
    mutationFn: (input: object) => commercialWrite(workspace.id, mapping ? `supplier-products/${mapping.id}` :
      `suppliers/${supplier.id}/products`, mapping ? "PATCH" : "POST", input),
    onSuccess: async () => { await client.invalidateQueries({ queryKey: key }); close(); },
  });
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const field = (name: string) => String(data.get(name) ?? "").trim();
    const terms = { supplierSku: field("supplierSku"), unitPrice: field("unitPrice"), currency: workspace.currency,
      minimum: field("minimum"), multiple: field("multiple"), leadDays: Number(field("leadDays")), active: data.has("active") };
    const result = mapping ? supplierMappingEditSchema.safeParse({ ...terms, version }) :
      supplierMappingInputSchema.safeParse({ ...terms, variantId: field("variantId") });
    setValidation(result.success ? "" : "Select an active SKU and enter valid commercial terms.");
    if (result.success) mutation.mutate(result.data);
  }
  return <form onSubmit={submit} className="space-y-4">
    {!mapping && <div className="grid gap-3">
      <TextField label="Search catalog" value={search} onChange={(event) => setSearch(event.target.value)} maxLength={120} />
      {options.error && <ErrorState title="Catalog unavailable" description={commercialError(options.error)} />}
      <div className="grid gap-2">
        <label className="text-sm font-medium" htmlFor={variantField}>Product variant</label>
        <select id={variantField} className={selectClass} name="variantId" required defaultValue="">
          <option value="">Choose a variant</option>
          {options.data?.items.map((item) => <option key={item.id} value={item.id}>{item.sku} · {item.name}</option>)}
        </select>
      </div>
    </div>}
    <div className="grid gap-3 sm:grid-cols-2">
      <TextField label="Supplier SKU" name="supplierSku" defaultValue={mapping?.supplierSku} required maxLength={64} />
      <TextField label={`Price per catalog unit (${workspace.currency})`} name="unitPrice" defaultValue={mapping?.unitPrice} inputMode="decimal" required />
      <TextField label="Minimum order quantity (base units)" name="minimum" defaultValue={mapping?.minimum ?? "1"} inputMode="numeric" required />
      <TextField label="Pack multiple (base units)" name="multiple" defaultValue={mapping?.multiple ?? "1"} inputMode="numeric" required />
      <TextField label="Lead time (days)" name="leadDays" type="number" min={0} max={3650} defaultValue={mapping?.leadDays ?? 0} required />
    </div>
    <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="active" defaultChecked={mapping?.active ?? true} />Active mapping</label>
    {(validation || mutation.error) && <ErrorState title="Mapping could not be saved" description={validation || commercialError(mutation.error)} />}
    <Button disabled={mutation.isPending}>Save mapping</Button>
  </form>;
}

function SupplierPrices({ workspace, viewer, id }: Props & { id: string }) {
  const [cursors, setCursors] = useState([""]);
  const after = cursors.at(-1) ?? "";
  const path = `suppliers/${id}/prices`;
  const prices = useQuery({ ...commercialPoll, queryKey: [...commercialQueryKey(workspace, viewer), path, after],
    queryFn: ({ signal }) => commercialRead(workspace.id, path, supplierPricePageSchema, signal, { after }) });
  return <section className={`${panelClass} space-y-4`}>
    <CommercialLoad title="Price history" error={prices.error} ready={prices.isFetchedAfterMount && !!prices.data}>
      {prices.data?.items.length ? <Table label="Price history">
        <thead><tr><TableHead>Supplier SKU</TableHead><TableHead>Effective from</TableHead><TableHead>Unit price</TableHead><TableHead>Revision</TableHead></tr></thead>
        <tbody className="divide-y divide-border">{prices.data.items.map((item) => <tr key={item.id}>
          <TableCell>{item.supplierSku}</TableCell><TableCell><time dateTime={item.effectiveAt}>{new Date(item.effectiveAt).toLocaleString()}</time></TableCell>
          <TableCell>{item.currency} {item.unitPrice}</TableCell><TableCell>{item.version}</TableCell>
        </tr>)}</tbody>
      </Table> : <EmptyState title="No price history" description="Saved supplier prices appear here." />}
      <CommercialPagination cursors={cursors} next={prices.data?.nextCursor} change={setCursors} />
    </CommercialLoad>
  </section>;
}
