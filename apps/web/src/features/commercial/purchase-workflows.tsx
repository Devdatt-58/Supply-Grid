"use client";

import { useId, useState, type FormEvent } from "react";
import { purchaseCommandSchemas, type OrganizationProfile, type PurchaseCommand, type PurchaseOrder, type Receipt } from "@supplygrid/contracts";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTrigger } from "@/components/ui/dialog";
import { TextField } from "@/components/ui/field";
import { EmptyState, ErrorState } from "@/components/ui/status-state";
import { panelClass } from "@/features/organizations/workspace-fields";
import { commercialError, navigateCommercial } from "./commercial-api";
import { CommercialLink, selectClass } from "./commercial-fields";
import { usePurchaseCommand } from "./purchase-command";

type Context = { workspace: OrganizationProfile; order: PurchaseOrder };
type DecisionAction = Exclude<PurchaseCommand, "amend" | "receipts" | "inspection" | "returns">;
const decisionLabels: Record<DecisionAction, string> = {
  submit: "Submit for approval", approve: "Approve purchase order", reject: "Reject purchase order", revise: "Revise draft",
  send: "Mark as issued", cancel: "Cancel remaining quantities", close: "Close purchase order",
  "return-approve": "Approve return", "return-reject": "Reject return", "return-execute": "Execute return",
};
export const purchaseBase = (workspace: OrganizationProfile) => `/${workspace.slug}/purchases`;

export function OrderDecision({ workspace, order, action, returnId }: Context & { action: DecisionAction; returnId?: string }) {
  const [open, setOpen] = useState(false);
  const label = decisionLabels[action];
  const descriptions = {
    send: "Confirm that the approved purchase order was issued through your supplier communication channel.",
    close: "Record the reason you are closing this purchase order.",
    cancel: "Record the reason you are cancelling any outstanding quantities.",
  };
  const description = action === "send" || action === "close" || action === "cancel" ? descriptions[action] : order.number;
  return <Dialog open={open} onOpenChange={setOpen}>
    <DialogTrigger asChild><Button variant="outline">{label}</Button></DialogTrigger>
    <DialogContent title={label} description={description}>
      {open && <DecisionForm workspace={workspace} order={order} action={action} returnId={returnId} />}
    </DialogContent>
  </Dialog>;
}

function DecisionForm({ workspace, order, action, returnId }: Context & { action: DecisionAction; returnId?: string }) {
  const [version] = useState(order.version);
  const [error, setError] = useState("");
  const back = `${purchaseBase(workspace)}/${order.id}${returnId ? "/returns" : ""}`;
  const command = usePurchaseCommand(workspace.id, `purchase-orders/${order.id}/${action}`, "POST", () => navigateCommercial(back));
  const reasonRequired = action !== "submit" && action !== "revise" && action !== "send";
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const input = { version, ...(reasonRequired && { reason: data.get("reason") }), ...(returnId && { returnId }) };
    const parsed = purchaseCommandSchemas[action].safeParse(input);
    setError(parsed.success ? "" : "Enter a reason before confirming.");
    if (parsed.success) command.mutate(parsed.data);
  }
  return <form className="space-y-4" onSubmit={submit}>
    {action === "approve" && order.approvalAmount !== undefined &&
      <p className="text-sm">Amount for approval <strong>{order.approvalCurrency} {order.approvalAmount}</strong></p>}
    {reasonRequired && <TextField label="Reason" name="reason" required maxLength={400} />}
    {(command.error || error) && <ErrorState title="Decision could not be saved" description={error || commercialError(command.error)} />}
    <Button disabled={command.isPending}>Confirm decision</Button>
  </form>;
}

export function PurchaseAmendment({ workspace, order }: Context) {
  const [version] = useState(order.version);
  const back = `${purchaseBase(workspace)}/${order.id}`;
  const command = usePurchaseCommand(workspace.id, `purchase-orders/${order.id}/amend`, "POST", () => navigateCommercial(back));
  const [error, setError] = useState("");
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const changes = order.items.flatMap((item) => {
      const quantity = String(fields.get(item.id) ?? "").trim();
      return quantity ? [{ itemId: item.id, quantity }] : [];
    });
    const date = String(fields.get("expectedOn") ?? "") || null;
    const dateChanged = date !== order.expectedOn;
    const result = purchaseCommandSchemas.amend.safeParse({ version, reason: fields.get("reason"), quantities: changes,
      ...(dateChanged && { expectedOn: date }) });
    setError(result.success ? "" : "Change an ordered quantity or expected delivery date, and include a reason.");
    if (result.success) command.mutate(result.data);
  }
  return <form className={`${panelClass} space-y-4`} onSubmit={submit}>
    {order.items.map((item) => <TextField key={item.id} label={`${item.sku} new ordered quantity`} name={item.id} inputMode="numeric"
      description={`Currently ordered ${item.ordered} base units`} />)}
    <TextField label="Expected delivery date" name="expectedOn" type="date" defaultValue={order.expectedOn ?? ""} />
    <TextField label="Reason for amendment" name="reason" required maxLength={400} />
    {(error || command.error) && <ErrorState title="Amendment could not be requested" description={error || commercialError(command.error)} />}
    <div className="flex flex-wrap items-center gap-3"><Button disabled={command.isPending}>Request reapproval</Button><CommercialLink href={back}>Cancel</CommercialLink></div>
  </form>;
}

type DeliveryLine = { key: number; itemId: string };
export function PurchaseReceiptForm({ workspace, order }: Context) {
  const [version] = useState(order.version);
  const eligible = order.items.filter((item) => item.receivable !== "0");
  const [rows, setRows] = useState<DeliveryLine[]>([{ key: 0, itemId: eligible.length === 1 ? eligible[0].id : "" }]);
  const [error, setError] = useState("");
  const id = useId();
  const base = purchaseBase(workspace);
  const command = usePurchaseCommand(workspace.id, `purchase-orders/${order.id}/receipts`, "POST", (receipt) =>
    navigateCommercial(`${base}/receipts/${receipt}`));
  if (!eligible.length) return <EmptyState title="No receivable quantities" description="Resolve pending inspections or request an approved amendment before receiving more." />;
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const result = purchaseCommandSchemas.receipts.safeParse({
      version, supplierDocument: fields.get("supplierDocument"),
      lines: rows.map((row) => {
        const value = (name: string) => String(fields.get(`${name}-${row.key}`) ?? "").trim();
        return { itemId: row.itemId, accepted: value("accepted") || "0", quarantined: value("quarantined") || "0", rejected: value("rejected") || "0",
          batchCode: value("batchCode") || null, manufacturedOn: value("manufacturedOn") || null, expiresOn: value("expiresOn") || null };
      }),
    });
    setError(result.success ? "" : "Enter the supplier document and valid receipt quantities, batches and dates.");
    if (result.success) command.mutate(result.data);
  }
  return <form className={`${panelClass} space-y-4`} onSubmit={submit}>
    <TextField label="Supplier document number" name="supplierDocument" required maxLength={64} />
    {rows.map(({ key, itemId }, index) => {
      const item = eligible.find((line) => line.id === itemId);
      return <fieldset key={key} className="space-y-3 rounded-md border border-border p-3">
        <legend className="px-1 font-medium">Delivery line {index + 1}</legend>
        <div className="grid gap-2"><label className="text-sm font-medium" htmlFor={`${id}-${key}`}>Purchase order item</label>
          <select id={`${id}-${key}`} className={selectClass} value={itemId} required
            onChange={(event) => setRows(rows.map((row) => row.key === key ? { key, itemId: event.target.value } : row))}>
            <option value="">Select item</option>
            {eligible.map((line) => <option value={line.id} key={line.id}>{line.sku} · {line.name} · {line.receivable} receivable</option>)}
          </select>
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          <TextField label="Accepted quantity" name={`accepted-${key}`} inputMode="numeric" defaultValue="0" />
          <TextField label="Quarantined quantity" name={`quarantined-${key}`} inputMode="numeric" defaultValue="0" />
          <TextField label="Rejected without custody" name={`rejected-${key}`} inputMode="numeric" defaultValue="0" />
          {item?.batchTracking && <>
            <TextField label="Supplier batch code" name={`batchCode-${key}`} maxLength={64} required />
            <TextField label="Manufactured on" name={`manufacturedOn-${key}`} type="date" />
          </>}
          {item?.expiryTracking && <TextField label="Expires on" name={`expiresOn-${key}`} type="date" required />}
        </div>
        {rows.length > 1 && <Button type="button" variant="ghost" onClick={() => setRows(rows.filter((row) => row.key !== key))}>Remove delivery line</Button>}
      </fieldset>;
    })}
    {(error || command.error) && <ErrorState title="Receipt could not be recorded" description={error || commercialError(command.error)} />}
    <div className="flex flex-wrap items-center gap-3">
      <Button type="button" variant="outline" disabled={rows.length >= 125}
        onClick={() => setRows([...rows, { key: Math.max(...rows.map((row) => row.key)) + 1, itemId: "" }])}>Add delivery line</Button>
      <Button disabled={command.isPending}>Record receipt</Button>
      <CommercialLink href={`${base}/${order.id}`}>Cancel</CommercialLink>
    </div>
  </form>;
}

type ReceiptItem = Receipt["items"][number];
export function ReceiptInspection({ workspace, order, receipt, item }: Context & { receipt: Receipt; item: ReceiptItem }) {
  const [open, setOpen] = useState(false);
  return <Dialog open={open} onOpenChange={setOpen}>
    <DialogTrigger asChild><Button variant="outline">Resolve inspection</Button></DialogTrigger>
    <DialogContent title="Resolve inspection" description={`${receipt.number} · ${item.sku}`}>
      {open && <InspectionForm workspace={workspace} order={order} receipt={receipt} item={item} />}
    </DialogContent>
  </Dialog>;
}

function InspectionForm({ workspace, order, receipt, item }: Context & { receipt: Receipt; item: ReceiptItem }) {
  const [version] = useState(order.version);
  const [error, setError] = useState("");
  const id = useId();
  const command = usePurchaseCommand(workspace.id, `purchase-orders/${order.id}/inspection`, "POST",
    () => navigateCommercial(`${purchaseBase(workspace)}/receipts/${receipt.id}`));
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const result = purchaseCommandSchemas.inspection.safeParse({ version, receiptItemId: item.id,
      quantity: fields.get("quantity"), reason: fields.get("reason"), disposition: fields.get("disposition") });
    setError(result.success ? "" : "Enter a valid disposition, quantity and reason.");
    if (result.success) command.mutate(result.data);
  }
  return <form className="space-y-4" onSubmit={submit}>
    <div className="grid gap-2"><label className="text-sm font-medium" htmlFor={id}>Inspection result</label>
      <select id={id} className={selectClass} name="disposition" defaultValue="accepted">
        <option value="accepted">Accept into available stock</option><option value="rejected">Reject and hold for authorized return</option>
      </select>
    </div>
    <TextField label="Quantity (base units)" name="quantity" inputMode="numeric" required />
    <TextField label="Reason" name="reason" maxLength={400} required />
    {(command.error || error) && <ErrorState title="Inspection could not be saved" description={error || commercialError(command.error)} />}
    <Button disabled={command.isPending}>Save inspection result</Button>
  </form>;
}

export function ReceiptReturn({ workspace, order, receipt }: Context & { receipt: Receipt }) {
  const [open, setOpen] = useState(false);
  return <Dialog open={open} onOpenChange={setOpen}>
    <DialogTrigger asChild><Button variant="outline">Request purchase return</Button></DialogTrigger>
    <DialogContent title="Request purchase return" description={receipt.number}>
      {open && <ReturnRequestForm workspace={workspace} order={order} receipt={receipt} />}
    </DialogContent>
  </Dialog>;
}

function ReturnRequestForm({ workspace, order, receipt }: Context & { receipt: Receipt }) {
  const [version] = useState(order.version);
  const [rows, setRows] = useState([{ key: 0, choice: "" }]);
  const [error, setError] = useState("");
  const id = useId();
  const command = usePurchaseCommand(workspace.id, `purchase-orders/${order.id}/returns`, "POST",
    () => navigateCommercial(`${purchaseBase(workspace)}/${order.id}/returns`));
  const choices = receipt.items.flatMap((item) => [
    ...(item.acceptedLot ? [{ key: item.id + "-accepted", source: item.id, lotId: item.acceptedLot, disposition: "accepted",
      label: `${item.sku} · Accepted on receipt` }] : []),
    ...(item.heldLot && item.inspectionAccepted !== "0" ? [{ key: item.id + "-restored", source: item.id, lotId: item.heldLot,
      disposition: "accepted", label: `${item.sku} · Accepted after inspection` }] : []),
    ...(item.heldLot && item.inspectionRejected !== "0" ? [{ key: item.id + "-rejected", source: item.id, lotId: item.heldLot,
      disposition: "rejected", label: `${item.sku} · Rejected after inspection` }] : []),
  ]);
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const lines = rows.map((row) => {
      const selected = choices.find((choice) => choice.key === row.choice);
      return { receiptItemId: selected?.source, lotId: selected?.lotId, disposition: selected?.disposition,
        quantity: fields.get(`quantity-${row.key}`), condition: selected?.disposition === "rejected" ? "unusable" : fields.get(`condition-${row.key}`) };
    });
    const result = purchaseCommandSchemas.returns.safeParse({ version, reason: fields.get("reason"),
      supplierReference: String(fields.get("supplierReference") ?? "").trim() || null, lines });
    setError(result.success ? "" : "Select the original lots, then enter a quantity and reason.");
    if (result.success) command.mutate(result.data);
  }
  return <form className="space-y-4" onSubmit={submit}>
    <TextField label="Supplier document reference" name="supplierReference" maxLength={64} />
    {rows.map((row, index) => <fieldset key={row.key} className="grid gap-3 rounded-md border border-border p-3">
      <legend className="px-1 text-sm font-medium">Return line {index + 1}</legend>
      <div className="grid gap-2">
        <label className="text-sm font-medium" htmlFor={`${id}-${row.key}-lot`}>Receipt lot</label>
        <select id={`${id}-${row.key}-lot`} className={selectClass} value={row.choice} required
          onChange={(event) => setRows(rows.map((line) => line.key === row.key ? { ...line, choice: event.target.value } : line))}>
          <option value="">Choose receipt lot</option>
          {choices.filter((choice) => choice.key === row.choice || !rows.some((line) => line.choice === choice.key)).map((choice) =>
            <option key={choice.key} value={choice.key}>{choice.label}</option>)}
        </select>
      </div>
      {choices.find((choice) => choice.key === row.choice)?.disposition !== "rejected" && <div className="grid gap-2">
        <label className="text-sm font-medium" htmlFor={`${id}-${row.key}-condition`}>Stock condition</label>
        <select id={`${id}-${row.key}-condition`} className={selectClass} name={`condition-${row.key}`}>
          <option value="available">Available</option><option value="unusable">Unusable</option>
        </select>
      </div>}
      <TextField label="Quantity (base units)" name={`quantity-${row.key}`} inputMode="numeric" required />
      {rows.length > 1 && <Button type="button" variant="ghost" onClick={() => setRows(rows.filter((line) => line.key !== row.key))}>Remove return line</Button>}
    </fieldset>)}
    <TextField label="Reason" name="reason" maxLength={400} required />
    {(command.error || error) && <ErrorState title="Return request could not be saved" description={error || commercialError(command.error)} />}
    <div className="flex flex-wrap gap-2">
      <Button type="button" variant="outline" disabled={rows.length >= Math.min(125, choices.length)}
        onClick={() => setRows([...rows, { key: Math.max(...rows.map((row) => row.key)) + 1, choice: "" }])}>Add return line</Button>
      <Button disabled={command.isPending}>Save return request</Button>
    </div>
  </form>;
}
