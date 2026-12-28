"use client";

import { useQuery } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { transferCommandSchemas, transferGrantInputSchema, transferGrantPageSchema, transferReceiptInputSchema,
  type OrganizationProfile, type TransferDetail } from "@supplygrid/contracts";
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
export const transferActionTitles = {
  approve: "Approve and reserve", reject: "Reject transfer", cancel: "Cancel request", recover: "Recover source reservation",
  dispatch: "Dispatch transfer", receipts: "Receive transfer", "request-loss": "Report transit loss", "confirm-loss": "Confirm transit loss",
  "reject-loss": "Reject loss report", close: "Close transfer",
} as const;
export type TransferAction = keyof typeof transferActionTitles;

export function TransferActionForm({ workspace, transfer, action, lossId, refresh }: { workspace: OrganizationProfile;
  transfer: TransferDetail; action: TransferAction; lossId?: string; refresh: () => void }) {
  const [invalid, setInvalid] = useState(false);
  const [version] = useState(transfer.version);
  const loss = action === "request-loss" || action === "confirm-loss" || action === "reject-loss";
  const endpoint = loss ? "reconcile" : action;
  const path = `/${workspace.slug}/transfers/${transfer.id}`;
  const command = usePurchaseCommand(workspace.id, `transfers/${transfer.id}/${endpoint}`, "POST", () => navigateCommercial(path));
  const available = transfer.lots.filter((item) => item.outstanding !== "0");
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const base = { version, reason: form.get("reason") };
    const reference = form.get("reference");
    const items = available.flatMap((lot) => {
      const accepted = String(form.get(`accepted-${lot.id}`) ?? "") || "0";
      const quarantined = String(form.get(`held-${lot.id}`) ?? "") || "0";
      return accepted !== "0" || quarantined !== "0" ? [{ lotId: lot.id, accepted, quarantined }] : [];
    });
    const parsed = action === "receipts" ? transferReceiptInputSchema.safeParse({ ...base, reference, items }) :
      action === "request-loss" ? transferCommandSchemas.reconcile.safeParse({ ...base, decision: action,
        lotId: form.get("lotId"), reference, quantity: form.get("quantity"), evidence: form.get("evidence") }) :
        action === "confirm-loss" || action === "reject-loss" ? transferCommandSchemas.reconcile.safeParse({ ...base, decision: action, lossId }) :
          transferCommandSchemas[action].safeParse(action === "dispatch" ? { ...base, reference } : base);
    setInvalid(!parsed.success);
    if (parsed.success) command.mutate(parsed.data);
  }
  return <form className={`${panelClass} space-y-4`} onSubmit={submit}>
    <p className="font-medium">{transfer.number} · {transfer.sourceWarehouseName} to {transfer.destinationWarehouseName}</p>
    {action === "approve" && <p className="text-sm text-muted-foreground">Approval reserves all requested units at the source warehouse.</p>}
    {action === "dispatch" && <Table label="Source allocations to dispatch"><thead><tr><TableHead>SKU</TableHead><TableHead>Batch</TableHead><TableHead>Quantity</TableHead></tr></thead>
      <tbody className="divide-y divide-border">{transfer.allocations.map((allocation) => <tr key={`${allocation.reservationId}/${allocation.batchId}`}>
        <TableCell>{transfer.items.find((item) => item.id === allocation.itemId)?.sku}</TableCell>
        <TableCell>{allocation.batchCode ?? allocation.batchId.slice(0, 8)}</TableCell><TableCell>{allocation.quantity}</TableCell>
      </tr>)}</tbody></Table>}
    {(action === "dispatch" || action === "receipts" || action === "request-loss") && <TextField label="Document reference" name="reference" maxLength={80} required />}
    {action === "receipts" && <fieldset className="space-y-3"><legend className="font-semibold">Units received into destination custody</legend>
      {available.map((lot, index) => <div key={lot.id} className="grid gap-3 rounded-md border border-border p-3 sm:grid-cols-2">
        <p className="text-sm sm:col-span-2">{transfer.items.find((item) => item.id === lot.itemId)?.sku} · {lot.batchCode ?? lot.sourceBatchId.slice(0, 8)} · {lot.outstanding} outstanding</p>
        <TextField label={`Accepted for lot ${index + 1}`} name={`accepted-${lot.id}`} inputMode="numeric" pattern="0|[1-9][0-9]*" maxLength={19} defaultValue="0" />
        <TextField label={`Quarantined for lot ${index + 1}`} name={`held-${lot.id}`} inputMode="numeric" pattern="0|[1-9][0-9]*" maxLength={19} defaultValue="0" />
      </div>)}
    </fieldset>}
    {action === "request-loss" && <>
      <label className="grid gap-2 text-sm font-medium">Transit lot<select aria-label="Transit lot" className={selectClass} name="lotId" required>
        <option value="">Choose lot</option>{available.map((lot) => <option key={lot.id} value={lot.id}>{lot.batchCode ?? lot.sourceBatchId.slice(0, 8)} · {lot.outstanding} outstanding</option>)}
      </select></label>
      <TextField label="Missing quantity" name="quantity" inputMode="numeric" pattern="[1-9][0-9]*" maxLength={19} required />
      <TextField label="Loss evidence" name="evidence" maxLength={500} required />
    </>}
    {(action === "confirm-loss" || action === "reject-loss") && transfer.losses.filter((item) => item.id === lossId).map((item) =>
      <p key={item.id} className="wrap-anywhere text-sm">{item.reference} · {item.quantity} missing · {item.evidence}</p>)}
    <TextField label="Reason" name="reason" maxLength={400} required />
    {invalid && <ErrorState title="Check the transfer details" description="Complete the required fields and verify each lot quantity." />}
    {command.error && <><ErrorState title="Transfer action failed" description={commercialError(command.error)} />
      <Button type="button" variant="outline" onClick={refresh}>Refresh transfer</Button></>}
    <div className="flex flex-wrap gap-2"><Button type="submit" disabled={command.isPending}>{command.isPending ? "Submitting…" : transferActionTitles[action]}</Button>
      <Button variant="ghost" asChild><a href={path}>Back to transfer</a></Button></div>
  </form>;
}

export function TransferGrantView({ workspace, viewer }: Props) {
  const [cursors, setCursors] = useState([""]);
  const [invalid, setInvalid] = useState(false);
  const after = cursors.at(-1) ?? "";
  const key = commercialQueryKey(workspace, viewer);
  const grants = useQuery({ ...commercialPoll, queryKey: [...key, "transfer-grants", after],
    queryFn: ({ signal }) => commercialRead(workspace.id, "transfer-approval-grants", transferGrantPageSchema, signal, { after }) });
  const warehouses = useQuery({ ...commercialPoll, queryKey: [...key, "transfer-warehouses", "active"],
    queryFn: ({ signal }) => listWarehouses(workspace.id, { status: "active" }, signal) });
  const members = useQuery({ ...commercialPoll, queryKey: [...key, "transfer-approvers"],
    queryFn: ({ signal }) => employees(workspace.id, new URLSearchParams({ role: "operations_manager", status: "active" }), signal) });
  const path = `/${workspace.slug}/transfers`;
  const command = usePurchaseCommand(workspace.id, "transfer-approval-grants", "PUT", () => navigateCommercial(`${path}/approval-limits`));
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const parsed = transferGrantInputSchema.safeParse({ sourceWarehouseId: form.get("source"), destinationWarehouseId: form.get("destination"),
      membershipId: form.get("member"), action: form.get("action"), maximum: form.get("maximum") });
    setInvalid(!parsed.success);
    if (parsed.success) command.mutate(parsed.data);
  }
  return <section className={`${panelClass} space-y-4`}>
    <CommercialLink href={path}>All transfers</CommercialLink>
    <form className="grid items-end gap-3 sm:grid-cols-3" onSubmit={submit}>
      <label className="grid gap-2 text-sm font-medium">Operations manager<select aria-label="Operations manager" className={selectClass} name="member" required>
        <option value="">Choose employee</option>{members.data?.data.map((item) => <option value={item.id} key={item.id}>{item.name}</option>)}
      </select></label>
      {[["source", "Source warehouse"], ["destination", "Destination warehouse"]].map(([name, label]) =>
        <label className="grid gap-2 text-sm font-medium" key={name}>{label}<select aria-label={label} className={selectClass} name={name} required>
          <option value="">Choose warehouse</option>{warehouses.data?.items.map((item) => <option value={item.id} key={item.id}>{item.name}</option>)}
        </select></label>)}
      <label className="grid gap-2 text-sm font-medium">Approval action<select aria-label="Approval action" className={selectClass} name="action">
        <option value="approve">Reserve transfer</option><option value="loss">Confirm loss</option>
      </select></label>
      <TextField label={`Approval limit (${workspace.currency})`} name="maximum" inputMode="decimal" maxLength={19} required />
      <Button type="submit" disabled={command.isPending}>Set approval limit</Button>
    </form>
    {invalid && <ErrorState title="Check approval limit" description="Select a peer, two distinct warehouses and a valid monetary limit." />}
    {(command.error || warehouses.error || members.error) && <ErrorState title="Approval limits unavailable" description={commercialError(command.error || warehouses.error || members.error)} />}
    <CommercialLoad title="Transfer approval limits" error={grants.error} ready={grants.isFetchedAfterMount && !!grants.data}>
      {grants.data?.items.length ? <Table label="Transfer approval limits">
        <thead><tr><TableHead>Employee</TableHead><TableHead>Source</TableHead><TableHead>Destination</TableHead><TableHead>Action</TableHead><TableHead>Limit</TableHead><TableHead>Change</TableHead></tr></thead>
        <tbody className="divide-y divide-border">{grants.data.items.map((grant) => <tr key={grant.id}>
          <TableCell>{members.data?.data.find((item) => item.id === grant.membershipId)?.name ?? "Unavailable employee"}</TableCell>
          <TableCell>{warehouses.data?.items.find((item) => item.id === grant.sourceWarehouseId)?.name ?? "Unavailable warehouse"}</TableCell>
          <TableCell>{warehouses.data?.items.find((item) => item.id === grant.destinationWarehouseId)?.name ?? "Unavailable warehouse"}</TableCell>
          <TableCell>{grant.action === "loss" ? "Confirm loss" : "Reserve transfer"}</TableCell><TableCell>{grant.currency} {grant.maximum}</TableCell>
          <TableCell><Button type="button" variant="outline" disabled={command.isPending} onClick={() => command.mutate({
            sourceWarehouseId: grant.sourceWarehouseId, destinationWarehouseId: grant.destinationWarehouseId,
            membershipId: grant.membershipId, action: grant.action, maximum: null,
          })}>Revoke</Button></TableCell>
        </tr>)}</tbody>
      </Table> : <EmptyState title="No approval limits" description="Delegate an amount to an operations manager for one warehouse pair and action." />}
      <CommercialPagination cursors={cursors} next={grants.data?.nextCursor} change={setCursors} />
    </CommercialLoad>
  </section>;
}
