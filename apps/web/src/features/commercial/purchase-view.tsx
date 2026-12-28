"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useId, useState, type FormEvent } from "react";
import {
  purchaseDetailSchema, purchaseGrantInputSchema, purchaseGrantPageSchema, purchasePageSchema, purchaseReturnPageSchema,
  purchaseStatuses, purchaseTimelineSchema, receiptDetailSchema, receiptPageSchema,
  type OrganizationProfile, type PurchaseOrder, type PurchaseSummary, type Receipt,
} from "@supplygrid/contracts";
import { Button } from "@/components/ui/button";
import { TextField } from "@/components/ui/field";
import { EmptyState, ErrorState } from "@/components/ui/status-state";
import { Table, TableCell, TableHead } from "@/components/ui/table";
import { employees } from "@/features/employees/employee-api";
import { panelClass } from "@/features/organizations/workspace-fields";
import { listWarehouses } from "@/features/warehouses/warehouse-api";
import { commercialError, commercialPoll, commercialQueryKey, commercialRead } from "./commercial-api";
import { CommercialLink, CommercialLoad, CommercialPagination, selectClass } from "./commercial-fields";
import { usePurchaseCommand } from "./purchase-command";
import { PurchaseDraft } from "./purchase-draft";
import { OrderDecision, PurchaseAmendment, PurchaseReceiptForm, ReceiptInspection, ReceiptReturn, purchaseBase } from "./purchase-workflows";

type Props = { workspace: OrganizationProfile; viewer: string };
type OrderTab = "detail" | "edit" | "receipt" | "receipts" | "returns" | "timeline" | "amendment";
export type PurchaseRoute = { view: "list" | "new" | "approvals" | "receipts" | "returns" | "grants" } |
  { view: OrderTab; orderId: string } | { view: "receipt-detail"; receiptId: string };
export const purchaseTitles: Record<PurchaseRoute["view"], string> = {
  list: "Purchase orders", new: "Create purchase order", detail: "Purchase order details", edit: "Edit purchase draft",
  approvals: "Purchase approvals", receipt: "Record goods receipt", receipts: "Goods receipts", returns: "Purchase returns",
  timeline: "Order timeline", amendment: "Request amendment", grants: "Purchase approval limits", "receipt-detail": "Goods receipt details",
};
const statusLabel = (value: string) => value.replaceAll("_", " ");
const formatDate = (value: string) => new Date(value).toLocaleString();
const draftAccess = (workspace: OrganizationProfile) => workspace.permissions.includes("purchase:create") &&
  workspace.permissions.includes("purchase:cost:read");

export function PurchaseView({ workspace, viewer, route }: Props & { route: PurchaseRoute }) {
  if (!workspace.permissions.some((permission) => permission === "purchase:read" || permission === "purchase:receive"))
    return <ErrorState title="Purchases unavailable" description="Your account does not have purchase access." />;
  const base = purchaseBase(workspace);
  return <>
    <nav aria-label="Purchase sections" className="flex flex-wrap gap-4 text-sm">
      <CommercialLink href={base}>Orders</CommercialLink>
      {workspace.permissions.includes("purchase:approve") && <CommercialLink href={`${base}/approvals`}>Approvals</CommercialLink>}
      <CommercialLink href={`${base}/receipts`}>Goods receipts</CommercialLink>
      <CommercialLink href={`${base}/returns`}>Purchase returns</CommercialLink>
      {workspace.isOwner && <CommercialLink href={`${base}/approval-limits`}>Approval limits</CommercialLink>}
    </nav>
    {"orderId" in route ? <OrderRecord workspace={workspace} viewer={viewer} orderId={route.orderId} tab={route.view} /> :
      route.view === "receipt-detail" ? <ReceiptRecord workspace={workspace} viewer={viewer} id={route.receiptId} /> :
      route.view === "new" ? draftAccess(workspace) && <PurchaseDraft workspace={workspace} viewer={viewer} /> :
      route.view === "grants" ? workspace.isOwner && <ApprovalLimits workspace={workspace} viewer={viewer} /> :
      route.view === "receipts" ? <ReceiptList workspace={workspace} viewer={viewer} /> :
      route.view === "returns" ? <ReturnList workspace={workspace} viewer={viewer} /> :
      <PurchaseOrdersList workspace={workspace} viewer={viewer} approvals={route.view === "approvals"} />}
  </>;
}

export function PurchaseOrdersList({ workspace, viewer, supplierId, approvals = false }: Props & { supplierId?: string; approvals?: boolean }) {
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("");
  const [warehouse, setWarehouse] = useState("");
  const [cursors, setCursors] = useState([""]);
  const path = supplierId ? `suppliers/${supplierId}/purchase-history` : approvals ? "purchase-orders/approvals" : "purchase-orders";
  const filters = { search, status, warehouseId: warehouse, after: cursors.at(-1) ?? "" };
  const key = commercialQueryKey(workspace, viewer);
  const list = useQuery({ ...commercialPoll, queryKey: [...key, path, filters],
    queryFn: ({ signal }) => commercialRead(workspace.id, path, purchasePageSchema, signal, filters) });
  const warehouses = useQuery({ ...commercialPoll, queryKey: [...key, "purchase-filter-warehouses"],
    enabled: workspace.permissions.includes("warehouse:read"),
    queryFn: ({ signal }) => listWarehouses(workspace.id, { status: "all" }, signal) });
  return <section className={`${panelClass} space-y-4`} aria-label={approvals ? "Purchase approval queue" : "Purchase orders"}>
    <div className="grid items-end gap-3 sm:grid-cols-[minmax(0,1fr)_auto_auto]">
      <TextField label="Search purchase orders" value={search} maxLength={120} onChange={(event) => { setSearch(event.target.value); setCursors([""]); }} />
      {warehouses.data?.items.length ? <FilterSelect label="Warehouse" value={warehouse} change={(value) => { setWarehouse(value); setCursors([""]); }}
        options={warehouses.data.items.map((item) => [item.id, item.name])} /> : null}
      <FilterSelect label="Status" value={status} change={(value) => { setStatus(value); setCursors([""]); }}
        options={(approvals ? ["pending_approval", "amendment_pending"] : purchaseStatuses).map((step) => [step, statusLabel(step)])} />
      {!approvals && !supplierId && draftAccess(workspace) && <Button asChild><a href={`${purchaseBase(workspace)}/new`}>Create purchase order</a></Button>}
    </div>
    <CommercialLoad title="Purchase orders" error={list.error} ready={list.isFetchedAfterMount && !!list.data}>
      {list.data?.items.length ? <PurchaseTable workspace={workspace} items={list.data.items} /> :
        <EmptyState title={approvals ? "No orders awaiting your decision" : "No purchase orders found"} description="Orders matching your access and filters appear here." />}
      <CommercialPagination cursors={cursors} next={list.data?.nextCursor} change={setCursors} />
    </CommercialLoad>
  </section>;
}

function FilterSelect({ label, value, change, options }: { label: string; value: string; change: (value: string) => void; options: [string, string][] }) {
  const id = useId();
  return <div className="grid gap-2"><label htmlFor={id} className="text-sm font-medium">{label}</label>
    <select id={id} className={selectClass} value={value} onChange={(event) => change(event.target.value)}>
      <option value="">All</option>{options.map(([key, text]) => <option key={key} value={key}>{text}</option>)}
    </select>
  </div>;
}

function PurchaseTable({ workspace, items }: { workspace: OrganizationProfile; items: PurchaseSummary[] }) {
  const amounts = items.some((item) => item.total !== undefined || item.approvalAmount !== undefined);
  return <Table label="Purchase orders">
    <thead><tr><TableHead>Order</TableHead><TableHead>Supplier</TableHead><TableHead>Warehouse</TableHead>
      <TableHead>Status</TableHead><TableHead>Expected</TableHead>{amounts && <TableHead>Amount</TableHead>}</tr></thead>
    <tbody className="divide-y divide-border">{items.map((item) => <tr key={item.id}>
      <TableCell><CommercialLink href={`${purchaseBase(workspace)}/${item.id}`}>{item.number}</CommercialLink></TableCell>
      <TableCell>{item.supplierName}</TableCell><TableCell>{item.warehouseName}</TableCell>
      <TableCell className="capitalize">{statusLabel(item.status)}</TableCell><TableCell>{item.expectedOn ?? "—"}</TableCell>
      {amounts && <TableCell>{item.approvalAmount !== undefined ? `${item.approvalCurrency} ${item.approvalAmount}` :
        item.total !== undefined ? `${item.currency} ${item.total}` : "—"}</TableCell>}
    </tr>)}</tbody>
  </Table>;
}

function OrderRecord({ workspace, viewer, orderId, tab }: Props & { orderId: string; tab: OrderTab }) {
  const path = `purchase-orders/${orderId}`;
  const order = useQuery({ ...commercialPoll, queryKey: [...commercialQueryKey(workspace, viewer), path],
    queryFn: ({ signal }) => commercialRead(workspace.id, path, purchaseDetailSchema, signal) });
  const data = order.data;
  const base = `${purchaseBase(workspace)}/${orderId}`;
  const openReceipt = data && workspace.permissions.includes("purchase:receive") && ["sent", "partially_received"].includes(data.status);
  const amendment = data && workspace.permissions.includes("purchase:submit") && ["sent", "partially_received", "fully_received"].includes(data.status);
  return <CommercialLoad title="Purchase order" error={order.error} ready={order.isFetchedAfterMount && !!data}>
    {data && <>
      <nav aria-label="Order sections" className="flex flex-wrap gap-4 text-sm">
        <CommercialLink href={base}>{data.number}</CommercialLink><CommercialLink href={`${base}/timeline`}>Timeline and approvals</CommercialLink>
        <CommercialLink href={`${base}/receipts`}>Receipt history</CommercialLink><CommercialLink href={`${base}/returns`}>Return history</CommercialLink>
      </nav>
      {tab === "detail" && <OrderOverview workspace={workspace} order={data} openReceipt={!!openReceipt} amendment={!!amendment} />}
      {tab === "edit" && (draftAccess(workspace) && data.status === "draft" ? <PurchaseDraft workspace={workspace} viewer={viewer} order={data} /> :
        <ErrorState title="Draft editing unavailable" description="This order must be an editable draft." />)}
      {tab === "receipt" && (openReceipt ? <PurchaseReceiptForm workspace={workspace} order={data} /> :
        <ErrorState title="Receiving unavailable" description="Only an issued order with a receivable remainder can be received." />)}
      {tab === "amendment" && (amendment ? <PurchaseAmendment workspace={workspace} order={data} /> :
        <ErrorState title="Amendment unavailable" description="Check your permissions and the current order state." />)}
      {tab === "receipts" && <ReceiptList workspace={workspace} viewer={viewer} orderId={orderId} />}
      {tab === "returns" && <ReturnList workspace={workspace} viewer={viewer} order={data} />}
      {tab === "timeline" && <OrderTimeline workspace={workspace} viewer={viewer} orderId={orderId} />}
    </>}
  </CommercialLoad>;
}

function OrderOverview({ workspace, order, openReceipt, amendment }: { workspace: OrganizationProfile; order: PurchaseOrder; openReceipt: boolean; amendment: boolean }) {
  const base = `${purchaseBase(workspace)}/${order.id}`;
  const issuer = workspace.permissions.includes("purchase:issue");
  const issued = ["sent", "partially_received", "fully_received"].includes(order.status);
  const noPending = order.items.every((item) => item.pending === "0");
  const showCancel = issuer && noPending && !["closed", "cancelled", "amendment_pending"].includes(order.status);
  return <div className="space-y-4">
    <section className={`${panelClass} space-y-4`}>
      <div className="flex flex-wrap justify-between gap-3">
        <div><h2 className="text-lg font-semibold">{order.number}</h2><p className="text-sm capitalize text-muted-foreground">{statusLabel(order.status)}</p></div>
        <div className="flex flex-wrap gap-2">
          {order.status === "draft" && draftAccess(workspace) && <Button variant="outline" asChild><a href={`${base}/edit`}>Edit draft</a></Button>}
          {order.status === "draft" && workspace.permissions.includes("purchase:submit") && <OrderDecision workspace={workspace} order={order} action="submit" />}
          {order.status === "rejected" && draftAccess(workspace) && <OrderDecision workspace={workspace} order={order} action="revise" />}
          {order.canApprove && <OrderDecision workspace={workspace} order={order} action="approve" />}
          {order.canReject && <OrderDecision workspace={workspace} order={order} action="reject" />}
          {order.status === "approved" && issuer && <OrderDecision workspace={workspace} order={order} action="send" />}
          {openReceipt && <Button asChild><a href={`${base}/receipt`}>Record goods receipt</a></Button>}
          {amendment && <Button variant="outline" asChild><a href={`${base}/amendment`}>Request amendment</a></Button>}
          {issued && issuer && noPending && <OrderDecision workspace={workspace} order={order} action="close" />}
          {showCancel && <OrderDecision workspace={workspace} order={order} action="cancel" />}
        </div>
      </div>
      <dl className="grid gap-3 text-sm sm:grid-cols-3">
        <div><dt className="text-muted-foreground">Supplier</dt><dd>{order.supplierName}</dd></div>
        <div><dt className="text-muted-foreground">Warehouse</dt><dd>{order.warehouseName}</dd></div>
        <div><dt className="text-muted-foreground">Expected delivery</dt><dd>{order.expectedOn ?? "—"}</dd></div>
        {order.proposedExpectedOn && <div><dt className="text-muted-foreground">Proposed delivery date</dt><dd>{order.proposedExpectedOn}</dd></div>}
        {order.notes && <div className="sm:col-span-3"><dt className="text-muted-foreground">Purchase notes</dt><dd className="wrap-anywhere">{order.notes}</dd></div>}
        {order.total !== undefined && [
          ["Subtotal", order.subtotal], ["Tax", order.tax], ["Discount", order.discount], ["Total", order.total],
        ].map(([label, amount]) => <div key={label}><dt className="text-muted-foreground">{label}</dt><dd>{order.currency} {amount}</dd></div>)}
        {order.approvalAmount !== undefined && <div><dt className="text-muted-foreground">Amount for approval</dt><dd>{order.approvalCurrency} {order.approvalAmount}</dd></div>}
      </dl>
    </section>
    <section className={`${panelClass} space-y-3`}>
      <h2 className="font-semibold">Order lines</h2>
      <Table label="Purchase order lines"><thead><tr><TableHead>Product</TableHead><TableHead>Ordered</TableHead>
        <TableHead>Accepted</TableHead><TableHead>Pending inspection</TableHead><TableHead>Rejected</TableHead>
        <TableHead>Outstanding</TableHead>{order.total !== undefined && <TableHead>Unit price</TableHead>}</tr></thead>
        <tbody className="divide-y divide-border">{order.items.map((item) => <tr key={item.id}>
          <TableCell>{item.sku} · {item.name}</TableCell>
          <TableCell>{item.ordered}{item.proposedQuantity && <span className="block text-xs text-muted-foreground">Proposed {item.proposedQuantity}</span>}</TableCell>
          <TableCell>{item.accepted}</TableCell><TableCell>{item.pending}</TableCell><TableCell>{item.rejected}</TableCell>
          <TableCell>{item.outstanding}</TableCell>{order.total !== undefined && <TableCell>{order.currency} {item.unitPrice}</TableCell>}
        </tr>)}</tbody>
      </Table>
    </section>
  </div>;
}

function ReceiptList({ workspace, viewer, orderId }: Props & { orderId?: string }) {
  const [search, setSearch] = useState("");
  const [cursors, setCursors] = useState([""]);
  const path = orderId ? `purchase-orders/${orderId}/receipts` : "goods-receipts";
  const filters = { search, after: cursors.at(-1) ?? "" };
  const receipts = useQuery({ ...commercialPoll, queryKey: [...commercialQueryKey(workspace, viewer), path, filters],
    queryFn: ({ signal }) => commercialRead(workspace.id, path, receiptPageSchema, signal, filters) });
  return <section className={`${panelClass} space-y-4`}>
    <TextField label="Search goods receipts" value={search} maxLength={120} onChange={(event) => { setSearch(event.target.value); setCursors([""]); }} />
    <CommercialLoad title="Goods receipts" error={receipts.error} ready={receipts.isFetchedAfterMount && !!receipts.data}>
      {receipts.data?.items.length ? <Table label="Goods receipts"><thead><tr><TableHead>Receipt</TableHead><TableHead>Purchase order</TableHead>
        <TableHead>Supplier document</TableHead><TableHead>Received</TableHead></tr></thead>
        <tbody className="divide-y divide-border">{receipts.data.items.map((receipt) => <tr key={receipt.id}>
          <TableCell><CommercialLink href={`${purchaseBase(workspace)}/receipts/${receipt.id}`}>{receipt.number}</CommercialLink></TableCell>
          <TableCell>{receipt.orderNumber}</TableCell><TableCell>{receipt.supplierDocument}</TableCell><TableCell>{formatDate(receipt.receivedAt)}</TableCell>
        </tr>)}</tbody></Table> : <EmptyState title="No receipts found" description="Confirmed goods receipts appear here." />}
      <CommercialPagination cursors={cursors} next={receipts.data?.nextCursor} change={setCursors} />
    </CommercialLoad>
  </section>;
}

function ReceiptRecord({ workspace, viewer, id }: Props & { id: string }) {
  const path = `goods-receipts/${id}`;
  const receipt = useQuery({ ...commercialPoll, queryKey: [...commercialQueryKey(workspace, viewer), path],
    queryFn: ({ signal }) => commercialRead(workspace.id, path, receiptDetailSchema, signal) });
  return <CommercialLoad title="Goods receipt" error={receipt.error} ready={receipt.isFetchedAfterMount && !!receipt.data}>
    {receipt.data && <ReceiptOverview workspace={workspace} viewer={viewer} receipt={receipt.data} />}
  </CommercialLoad>;
}

function ReceiptOverview({ workspace, viewer, receipt }: Props & { receipt: Receipt }) {
  const path = `purchase-orders/${receipt.orderId}`;
  const order = useQuery({ ...commercialPoll, queryKey: [...commercialQueryKey(workspace, viewer), path],
    queryFn: ({ signal }) => commercialRead(workspace.id, path, purchaseDetailSchema, signal) });
  const inspect = workspace.permissions.includes("purchase:receive") && !!order.data && ["sent", "partially_received", "fully_received"].includes(order.data.status);
  return <section className={`${panelClass} space-y-4`}>
    <div><h2 className="text-lg font-semibold">{receipt.number}</h2>
      <p className="text-sm text-muted-foreground">{receipt.supplierDocument} · {formatDate(receipt.receivedAt)}</p></div>
    <CommercialLink href={`${purchaseBase(workspace)}/${receipt.orderId}`}>{receipt.orderNumber}</CommercialLink>
    {order.data && order.isFetchedAfterMount && !order.error && draftAccess(workspace) &&
      ["sent", "partially_received", "fully_received", "closed"].includes(order.data.status) &&
      receipt.items.some((item) => item.acceptedLot || item.inspectionAccepted !== "0" || item.inspectionRejected !== "0") &&
      <div><ReceiptReturn workspace={workspace} order={order.data} receipt={receipt} /></div>}
    <Table label="Received items">
      <thead><tr><TableHead>SKU</TableHead><TableHead>Batch</TableHead><TableHead>Accepted</TableHead><TableHead>Quarantined</TableHead>
        <TableHead>Rejected</TableHead><TableHead>Pending inspection</TableHead><TableHead>Actions</TableHead></tr></thead>
      <tbody className="divide-y divide-border">{receipt.items.map((item) => <tr key={item.id}>
        <TableCell>{item.sku}</TableCell><TableCell>{item.batchCode ?? "Internal lot"}{item.expiresOn && <span className="block">{item.expiresOn}</span>}</TableCell>
        <TableCell>{item.accepted}{item.inspectionAccepted !== "0" && <span className="block text-xs">+{item.inspectionAccepted} after inspection</span>}</TableCell>
        <TableCell>{item.quarantined}</TableCell>
        <TableCell>{item.rejected}{item.inspectionRejected !== "0" && <span className="block text-xs">+{item.inspectionRejected} after inspection</span>}</TableCell>
        <TableCell>{item.pending}</TableCell>
        <TableCell><div className="flex flex-wrap gap-2">
          {order.data && order.isFetchedAfterMount && !order.error && inspect && item.pending !== "0" &&
            <ReceiptInspection workspace={workspace} order={order.data} receipt={receipt} item={item} />}
        </div></TableCell>
      </tr>)}</tbody>
    </Table>
  </section>;
}

function ReturnList({ workspace, viewer, order }: Props & { order?: PurchaseOrder }) {
  const [cursors, setCursors] = useState([""]);
  const [status, setStatus] = useState("");
  const path = order ? `purchase-orders/${order.id}/returns` : "purchase-returns";
  const filters = { after: cursors.at(-1) ?? "", status };
  const returns = useQuery({ ...commercialPoll, queryKey: [...commercialQueryKey(workspace, viewer), path, filters],
    queryFn: ({ signal }) => commercialRead(workspace.id, path, purchaseReturnPageSchema, signal, filters) });
  return <section className={`${panelClass} space-y-4`}>
    <FilterSelect label="Return status" value={status} change={(value) => { setStatus(value); setCursors([""]); }}
      options={["requested", "approved", "rejected", "executed"].map((item) => [item, item])} />
    {order && draftAccess(workspace) && <CommercialLink href={`${purchaseBase(workspace)}/${order.id}/receipts`}>Request a return from a receipt</CommercialLink>}
    <CommercialLoad title="Purchase returns" error={returns.error} ready={returns.isFetchedAfterMount && !!returns.data}>
      {returns.data?.items.length ? <Table label="Purchase returns"><thead><tr><TableHead>Return</TableHead><TableHead>Purchase order</TableHead>
        <TableHead>Product</TableHead><TableHead>Quantity</TableHead><TableHead>Status</TableHead><TableHead>Actions</TableHead></tr></thead>
        <tbody className="divide-y divide-border">{returns.data.items.map((item) => <tr key={item.id}>
          <TableCell>{item.number}{item.supplierReference && <span className="block text-xs">{item.supplierReference}</span>}</TableCell>
          <TableCell><CommercialLink href={`${purchaseBase(workspace)}/${item.orderId}/returns`}>{item.orderNumber}</CommercialLink></TableCell>
          <TableCell>{item.items.map((line) => <div key={line.id}><CommercialLink href={`${purchaseBase(workspace)}/receipts/${line.receiptId}`}>{line.sku}</CommercialLink></div>)}</TableCell>
          <TableCell>{item.items.map((line) => <div key={line.id}>{line.quantity} · {line.condition}</div>)}</TableCell>
          <TableCell className="capitalize">{item.status}</TableCell>
          <TableCell><div className="flex flex-wrap gap-2">
            {item.approvalAmount !== undefined && <p className="w-full text-sm">{item.approvalCurrency} {item.approvalAmount}</p>}
            {order && item.canApprove && item.status === "requested" && <OrderDecision workspace={workspace} order={order} action="return-approve" returnId={item.id} />}
            {order && item.canReject && ["requested", "approved"].includes(item.status) &&
              <OrderDecision workspace={workspace} order={order} action="return-reject" returnId={item.id} />}
            {order && item.status === "approved" && workspace.permissions.includes("purchase:receive") &&
              <OrderDecision workspace={workspace} order={order} action="return-execute" returnId={item.id} />}
          </div></TableCell>
        </tr>)}</tbody></Table> : <EmptyState title="No returns found" description="Return requests are linked to an original goods receipt." />}
      <CommercialPagination cursors={cursors} next={returns.data?.nextCursor} change={setCursors} />
    </CommercialLoad>
  </section>;
}

function OrderTimeline({ workspace, viewer, orderId }: Props & { orderId: string }) {
  const [cursors, setCursors] = useState([""]);
  const after = cursors.at(-1) ?? "";
  const path = `purchase-orders/${orderId}/timeline`;
  const timeline = useQuery({ ...commercialPoll, queryKey: [...commercialQueryKey(workspace, viewer), path, after],
    queryFn: ({ signal }) => commercialRead(workspace.id, path, purchaseTimelineSchema, signal, { after }) });
  return <section className={`${panelClass} space-y-3`}>
    <CommercialLoad title="Order timeline" error={timeline.error} ready={timeline.isFetchedAfterMount && !!timeline.data}>
      <Table label="Order timeline"><thead><tr><TableHead>Action</TableHead><TableHead>Status</TableHead><TableHead>Revision</TableHead><TableHead>Time</TableHead><TableHead>Reason</TableHead></tr></thead>
        <tbody className="divide-y divide-border">{timeline.data?.items.map((event) => <tr key={event.id}>
          <TableCell className="capitalize">{event.action.replaceAll("-", " ")}</TableCell><TableCell className="capitalize">{statusLabel(event.status)}</TableCell>
          <TableCell>{event.revision}</TableCell><TableCell>{formatDate(event.createdAt)}</TableCell><TableCell>{event.reason ?? "—"}</TableCell>
        </tr>)}</tbody>
      </Table>
      <CommercialPagination cursors={cursors} next={timeline.data?.nextCursor} change={setCursors} />
    </CommercialLoad>
  </section>;
}

function ApprovalLimits({ workspace, viewer }: Props) {
  const id = useId();
  const [warehouseId, setWarehouse] = useState("");
  const [selection, setMember] = useState("");
  const [error, setError] = useState("");
  const [cursors, setCursors] = useState([""]);
  const filters = { warehouseId, after: cursors.at(-1) ?? "" };
  const key = commercialQueryKey(workspace, viewer);
  const client = useQueryClient();
  const dispatcher = usePurchaseCommand(workspace.id, "purchase-approval-grants", "PUT", () => {
    void client.invalidateQueries({ queryKey: [...key, "purchase-grants"] });
  });
  const locations = useQuery({ ...commercialPoll, queryKey: [...key, "approval-warehouses"],
    queryFn: ({ signal }) => listWarehouses(workspace.id, { status: "active" }, signal) });
  const peers = useQuery({ ...commercialPoll, queryKey: [...key, "eligible-approvers"],
    queryFn: ({ signal }) => employees(workspace.id, new URLSearchParams({ role: "operations_manager", status: "active" }), signal) });
  const grants = useQuery({ ...commercialPoll, queryKey: [...key, "purchase-grants", filters], enabled: !!warehouseId,
    queryFn: ({ signal }) => commercialRead(workspace.id, "purchase-approval-grants", purchaseGrantPageSchema, signal, filters) });
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const maximum = String(fields.get("maximum") ?? "").trim();
    const submitter = (event.nativeEvent as SubmitEvent).submitter;
    const result = purchaseGrantInputSchema.safeParse({ warehouseId, membershipId: selection,
      maximum: submitter?.getAttribute("value") === "revoke" ? null : maximum });
    setError(result.success ? "" : "Choose a warehouse and approver, and enter a finite limit to grant approval authority.");
    if (result.success) dispatcher.mutate(result.data);
  }
  return <section className={`${panelClass} space-y-4`}>
    <form onSubmit={submit} className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="grid gap-2"><label htmlFor={id + "-loc"} className="text-sm font-medium">Warehouse</label>
          <select id={id + "-loc"} className={selectClass} value={warehouseId} required onChange={(event) => { setWarehouse(event.target.value); setCursors([""]); }}>
            <option value="">Choose warehouse</option>{locations.data?.items.map((location) => <option key={location.id} value={location.id}>{location.name}</option>)}
          </select>
        </div>
        <div className="grid gap-2"><label htmlFor={id + "-peer"} className="text-sm font-medium">Operations manager</label>
          <select id={id + "-peer"} className={selectClass} value={selection} required onChange={(event) => setMember(event.target.value)}>
            <option value="">Choose approver</option>{peers.data?.data.map((person) => <option key={person.id} value={person.id}>{person.name}</option>)}
          </select>
        </div>
        <TextField label={`Maximum (${workspace.currency})`} name="maximum" inputMode="decimal" />
      </div>
      {(error || dispatcher.error || locations.error || peers.error) && <ErrorState title="Approval limits unavailable"
        description={error || commercialError(dispatcher.error ?? locations.error ?? peers.error)} />}
      <div className="flex flex-wrap items-center gap-2"><Button disabled={dispatcher.isPending}>Save limit</Button>
        <Button variant="outline" value="revoke" disabled={dispatcher.isPending}>Revoke limit</Button>
        {dispatcher.isSuccess && <p role="status" className="text-sm">Approval limits updated.</p>}</div>
    </form>
    {warehouseId && <CommercialLoad title="Approval limits" error={grants.error} ready={grants.isFetchedAfterMount && !!grants.data}>
      {grants.data?.items.length ? <Table label="Approval limits"><thead><tr><TableHead>Approver</TableHead><TableHead>Maximum</TableHead></tr></thead>
        <tbody>{grants.data.items.map((grant) => <tr key={grant.id}>
          <TableCell>{peers.data?.data.find((person) => person.id === grant.id)?.name ?? grant.id}</TableCell>
          <TableCell>{grant.currency} {grant.maximum}</TableCell>
        </tr>)}</tbody></Table> : <EmptyState title="No approval limits" description="Approval authority is disabled until an owner grants a warehouse-specific limit." />}
      <CommercialPagination cursors={cursors} next={grants.data?.nextCursor} change={setCursors} />
    </CommercialLoad>}
  </section>;
}
