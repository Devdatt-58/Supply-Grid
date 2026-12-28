"use client";

import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { inventoryAdjustmentRequestSchema, inventoryApprovalGrantSchema, inventoryPolicySchema,
  type InventoryAdjustment, type InventoryBatch, type InventoryStock } from "@supplygrid/contracts";
import { Button } from "@/components/ui/button";
import { TextField } from "@/components/ui/field";
import { employees, roles } from "@/features/employees/employee-api";
import { panelClass } from "@/features/organizations/workspace-fields";
import { inventoryKey } from "./inventory-api";
import { exact, field, InventoryFeedback, StockSelect, useInventoryCommand, WarehouseField, type InventoryProps } from "./inventory-fields";

const names = {
  count: "Stock count", damage: "Report damage", quarantine: "Quarantine stock", inspect: "Record inspection",
  restore: "Restore inspected stock", "write-off": "Write off quarantined stock",
};

export function StockAdjustmentForm({ lot, ...props }: InventoryProps & { lot: InventoryBatch }) {
  const [invalid, setInvalid] = useState<Error>();
  const command = useInventoryCommand(props);
  return <form aria-label="Request stock adjustment" className={`${panelClass} space-y-4`}
    onSubmit={(event) => {
      event.preventDefault();
      const form = new FormData(event.currentTarget);
      const input = inventoryAdjustmentRequestSchema.safeParse({
        batchId: lot.id, version: lot.version, kind: field(form, "kind"), quantity: field(form, "quantity"),
        reason: field(form, "reason"), evidence: field(form, "evidence"),
      });
      if (!input.success) { setInvalid(new Error("Enter a whole base-unit quantity, reason and supporting evidence.")); return; }
      setInvalid(undefined);
      command.mutate({ action: input.data.kind === "count" ? "reconciliations" : "adjustments", input: input.data });
    }}>
    <h2 className="font-semibold">Request stock adjustment</h2>
    <p className="text-sm text-muted-foreground">Current physical quantity is {exact(lot.physical)} base units.</p>
    <div className="grid gap-4 sm:grid-cols-2">
      <StockSelect label="Stock action" name="kind">{Object.entries(names)
        .filter(([kind]) => kind !== "count" || props.workspace.permissions.includes("inventory:count")).map(([kind, label]) =>
        <option key={kind} value={kind}>{label}</option>)}</StockSelect>
      <TextField label="Quantity in base units" name="quantity" inputMode="numeric" required maxLength={19}
        description="For a stock count, enter the full quantity observed in this lot." />
      <TextField label="Reason" name="reason" required maxLength={400} />
      <TextField label="Evidence reference" name="evidence" required maxLength={500} />
    </div>
    <Button type="submit" disabled={command.isPending}>Submit adjustment request</Button>
    <InventoryFeedback error={invalid ?? command.error} success={command.isSuccess ? "Adjustment request recorded." : undefined} />
  </form>;
}

export function AdjustmentDecision({ adjustment, ...props }: InventoryProps & { adjustment: InventoryAdjustment }) {
  const command = useInventoryCommand(props);
  return <form className={`${panelClass} space-y-3`} aria-label="Review adjustment" onSubmit={(event) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const action = field(form, "decision");
    command.mutate({ action: `adjustments/${adjustment.id}/${action}`,
      input: { reason: field(form, "reason"), version: adjustment.version } });
  }}>
    <h2 className="font-semibold">Review adjustment</h2>
    <dl className="grid gap-2 text-sm sm:grid-cols-2">
      <div><dt className="font-medium">Stock action</dt><dd>{names[adjustment.kind]}</dd></div>
      <div><dt className="font-medium">Recorded stock</dt><dd>{exact(adjustment.expected)}</dd></div>
      <div><dt className="font-medium">Requested quantity</dt><dd>{exact(adjustment.quantity)}</dd></div>
      <div><dt className="font-medium">Evidence</dt><dd className="wrap-anywhere">{adjustment.evidence}</dd></div>
      <div><dt className="font-medium">Reason</dt><dd className="wrap-anywhere">{adjustment.reason}</dd></div>
    </dl>
    <StockSelect label="Decision" name="decision">
      {adjustment.canApprove && <option value="approve">Approve and apply</option>}
      {adjustment.canReject && <option value="reject">Reject</option>}
    </StockSelect>
    <TextField label="Decision reason" name="reason" required maxLength={400} />
    <Button disabled={command.isPending} type="submit">Confirm decision</Button>
    <InventoryFeedback error={command.error} success={command.isSuccess ? "Adjustment decision saved." : undefined} />
  </form>;
}

export function InventoryPolicyForm({ stock, ...props }: InventoryProps & { stock: InventoryStock }) {
  const mutation = useInventoryCommand(props);
  const [invalid, setInvalid] = useState<Error>();
  return <form className={`${panelClass} space-y-3`} aria-label="Stock thresholds" onSubmit={(event) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const input = inventoryPolicySchema.safeParse({
      warehouseId: stock.warehouseId, variantId: stock.variantId, reorderPoint: field(form, "reorderPoint") || null,
      minShelfLife: Number(field(form, "minShelfLife")),
    });
    if (!input.success) { setInvalid(new Error("Enter a whole-number threshold and a valid shelf-life period.")); return; }
    setInvalid(undefined);
    mutation.mutate({ action: "policies", method: "PUT", input: input.data });
  }}>
    <h2 className="font-semibold">Stock thresholds</h2>
    <div className="grid gap-4 sm:grid-cols-2">
      <TextField label="Low stock threshold in base units" name="reorderPoint" inputMode="numeric" defaultValue={stock.reorderPoint ?? ""} />
      <TextField label="Minimum remaining shelf life in days" name="minShelfLife" type="number" min={0} max={3650}
        defaultValue={stock.minShelfLife} required />
    </div>
    <Button disabled={mutation.isPending} type="submit">Save thresholds</Button>
    <InventoryFeedback error={invalid ?? mutation.error} success={mutation.isSuccess ? "Stock thresholds saved." : undefined} />
  </form>;
}

export function InventoryAuthority(props: InventoryProps) {
  const { workspace, viewer } = props;
  const [warehouseId, warehouse] = useState("");
  const [search, find] = useState("");
  const [member, choose] = useState("");
  const [invalid, setInvalid] = useState<Error>();
  const mutation = useInventoryCommand(props);
  const team = useQuery({
    queryKey: [...inventoryKey(viewer, workspace.id), "approvers", search],
    queryFn: ({ signal }) => employees(workspace.id, new URLSearchParams({ status: "active", limit: "50", ...(search.trim() && { search: search.trim() }) }), signal),
    retry: false, refetchOnMount: "always",
  });
  const roleCatalog = useQuery({
    queryKey: [...inventoryKey(viewer, workspace.id), "roles"], queryFn: ({ signal }) => roles(workspace.id, signal),
    retry: false, refetchOnMount: "always",
  });
  const approvers = (team.isFetchedAfterMount && !team.isError ? team.data?.data ?? [] : [])
    .filter((member) => member.roles.includes("operations_manager") || member.roles.includes("warehouse_manager"));
  const selected = approvers.find((item) => item.id === member);
  const liveRoles = (roleCatalog.isFetchedAfterMount && !roleCatalog.isError ? roleCatalog.data?.data ?? [] : [])
    .filter((role) => (role.key === "operations_manager" || role.key === "warehouse_manager") && selected?.roles.includes(role.key));
  return <form className={`${panelClass} space-y-4`} aria-label="Stock approval authority" onSubmit={(event) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const input = inventoryApprovalGrantSchema.safeParse({
      warehouseId, membershipId: selected?.id, role: field(form, "role"), currency: workspace.currency,
      maximum: field(form, "command") === "revoke" ? null : field(form, "maximum"),
    });
    if (!input.success) { setInvalid(new Error("Select a warehouse, approver and role. Enter a limit to grant authority.")); return; }
    setInvalid(undefined);
    mutation.mutate({ action: "approval-grants", method: "PUT", input: input.data });
  }}>
    <div className="grid gap-4 sm:grid-cols-2">
      <WarehouseField {...props} value={warehouseId} onChange={warehouse} required />
      <TextField label="Find an approver" value={search} maxLength={120} onChange={(event) => find(event.currentTarget.value)} />
      <label className="grid gap-2 text-sm font-medium">Approver
        <select className="h-10 rounded-md border border-input bg-background px-3" value={selected?.id ?? ""} required
          onChange={(event) => choose(event.currentTarget.value)}>
          <option value="">Choose approver</option>
          {approvers.map((item) => <option value={item.id} key={item.id}>{item.name}</option>)}
        </select>
      </label>
      <StockSelect label="Eligible role" name="role" key={member} required><option value="">Choose role</option>
        {liveRoles.map((role) => <option key={role.key} value={role.key}>{role.name}</option>)}
      </StockSelect>
      <StockSelect label="Authority change" name="command"><option value="grant">Grant or update</option><option value="revoke">Revoke</option></StockSelect>
      <TextField label={`Maximum approval amount (${workspace.currency})`} name="maximum" inputMode="decimal" maxLength={19} />
    </div>
    <Button disabled={mutation.isPending} type="submit">Save approval authority</Button>
    <InventoryFeedback error={invalid ?? mutation.error ?? team.error ?? roleCatalog.error}
      success={mutation.isSuccess ? "Approval authority updated." : undefined} />
  </form>;
}
