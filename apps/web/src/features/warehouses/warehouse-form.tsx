"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useId, useRef, useState, type FormEvent } from "react";
import {
  createWarehouseSchema, editWarehouseSchema, type CreateWarehouse, type EditWarehouse,
  type OrganizationProfile, type WarehouseDetail,
} from "@supplygrid/contracts";
import { Button } from "@/components/ui/button";
import { TextField } from "@/components/ui/field";
import { ErrorState } from "@/components/ui/status-state";
import { workspaceDataKey } from "@/features/organizations/organization-api";
import { panelClass } from "@/features/organizations/workspace-fields";
import { createWarehouse, updateWarehouse, warehouseError } from "./warehouse-api";

const dimensions = { count: ["pallet", "Pallet positions"], mass: ["kg", "Kilograms"], volume: ["L", "Litres"] } as const;
type Dimension = keyof typeof dimensions;
const selectClass = "h-10 rounded-md border border-input bg-background px-3 outline-none focus-visible:ring-2 focus-visible:ring-ring";

export function WarehouseForm({ workspace, viewer, warehouse, onboarding }: {
  workspace: OrganizationProfile; viewer: string; warehouse?: WarehouseDetail; onboarding?: boolean;
}) {
  const client = useQueryClient();
  const capacityId = useId();
  const [draft] = useState(warehouse);
  const [dimension, setDimension] = useState<Dimension | "">(draft?.capacity?.dimension ?? "");
  const [validation, setValidation] = useState("");
  const key = useRef("");
  const base = `/${workspace.slug}`;
  const mutation = useMutation({
    mutationFn: async (body: CreateWarehouse | EditWarehouse) => {
      if ("version" in body && draft) return updateWarehouse(workspace.id, draft.id, body);
      if ("code" in body) {
        const storageKey = `supplygrid:first-warehouse:${viewer}:${workspace.id}`;
        if (!key.current) {
          key.current = onboarding ? sessionStorage.getItem(storageKey) ?? crypto.randomUUID() : crypto.randomUUID();
          if (onboarding) sessionStorage.setItem(storageKey, key.current);
        }
        const created = await createWarehouse(workspace.id, body, key.current);
        if (onboarding) sessionStorage.removeItem(storageKey);
        return created;
      }
      throw new Error("Warehouse form is unavailable.");
    },
    onSuccess: async ({ id }) => {
      await client.invalidateQueries({ queryKey: workspaceDataKey(viewer, workspace.id) });
      window.location.assign(onboarding ? `${base}/onboarding/resume` : `${base}/warehouses/${id}`);
    },
  });
  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const field = (name: string) => String(data.get(name) ?? "").trim();
    const latitude = field("latitude");
    const longitude = field("longitude");
    const metadata = {
      name: field("name"), timezone: field("timezone"), phone: field("phone") || null,
      address: { line1: field("line1"), line2: field("line2") || null, locality: field("locality"),
        region: field("region") || null, country: field("country"), postalCode: field("postalCode") || null },
      coordinates: latitude || longitude ? { latitude, longitude } : null,
      capacity: dimension ? { dimension, unit: dimensions[dimension][0], value: field("capacity") } : null,
    };
    const input = draft ? editWarehouseSchema.safeParse({ ...metadata, version: draft.version })
      : createWarehouseSchema.safeParse({ ...metadata, code: field("code"), onboarding: Boolean(onboarding) });
    if (!input.success) {
      const issue = input.error.issues[0];
      setValidation(issue?.path[0] === "coordinates" ? "Enter both coordinates within their geographic bounds." :
        issue?.path[0] === "capacity" ? "Enter a positive capacity in the selected unit." :
          `Check ${String(issue?.path.at(-1) ?? "the warehouse details")}. ${issue?.message ?? ""}`);
      return;
    }
    setValidation("");
    mutation.mutate(input.data);
  }
  const cancel = onboarding ? `${base}/onboarding/resume` : `${base}/warehouses${draft ? `/${draft.id}` : ""}`;
  return <form className={panelClass} onSubmit={save}>
    <fieldset disabled={mutation.isPending} className="space-y-5">
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField label="Warehouse name" name="name" maxLength={120} required defaultValue={draft?.name} />
        <TextField label="Warehouse code" name="code" required maxLength={32} defaultValue={draft?.code} readOnly={Boolean(draft)}
          description={draft ? undefined : "Use 2–32 letters, numbers or internal hyphens."} />
        <TextField label="Time zone" name="timezone" maxLength={64} required defaultValue={draft?.timezone ?? workspace.timezone}
          description="Use an IANA name, such as Asia/Kolkata or UTC." />
        <TextField label="Contact phone" name="phone" type="tel" maxLength={32} defaultValue={draft?.phone ?? ""} />
      </div>
      <fieldset className="grid gap-4 border-t border-border pt-4 sm:grid-cols-2">
        <legend className="pe-2 font-semibold">Address</legend>
        <TextField label="Address line 1" name="line1" maxLength={160} required defaultValue={draft?.address.line1} />
        <TextField label="Address line 2" name="line2" maxLength={160} defaultValue={draft?.address.line2 ?? ""} />
        <TextField label="City or locality" name="locality" maxLength={100} required defaultValue={draft?.address.locality} />
        <TextField label="State or region" name="region" maxLength={100} defaultValue={draft?.address.region ?? ""} />
        <TextField label="Country code" name="country" maxLength={2} required defaultValue={draft?.address.country} description="Two letters, such as IN." />
        <TextField label="Postal code" name="postalCode" maxLength={24} defaultValue={draft?.address.postalCode ?? ""} />
        <TextField label="Latitude" name="latitude" inputMode="decimal" maxLength={11} defaultValue={draft?.coordinates?.latitude} />
        <TextField label="Longitude" name="longitude" inputMode="decimal" maxLength={11} defaultValue={draft?.coordinates?.longitude} />
      </fieldset>
      <fieldset className="grid gap-4 border-t border-border pt-4 sm:grid-cols-2">
        <legend className="pe-2 font-semibold">Capacity</legend>
        <div className="grid gap-2 text-sm font-medium">
          <label htmlFor={capacityId}>Capacity unit</label>
          <select id={capacityId} className={selectClass} value={dimension}
            onChange={(event) => setDimension(event.currentTarget.value as Dimension | "")}>
            <option value="">Unknown</option>
            {Object.entries(dimensions).map(([value, [, label]]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </div>
        {dimension && <TextField key={dimension} label="Capacity value" name="capacity" inputMode="decimal" maxLength={16} required
          defaultValue={draft?.capacity?.dimension === dimension ? draft.capacity.value : ""} />}
      </fieldset>
      {validation && <ErrorState title="Check warehouse details" description={validation} />}
      {mutation.isError && <ErrorState title="Warehouse could not be saved" description={warehouseError(mutation.error)} />}
      <div className="flex flex-wrap gap-2">
        <Button type="submit">{mutation.isPending ? "Saving…" : draft ? "Save changes" : "Create warehouse"}</Button>
        <Button asChild variant="outline"><a href={cancel}>Cancel</a></Button>
        {mutation.isError && <Button type="button" variant="ghost"
          onClick={() => onboarding ? window.location.assign(cancel) : window.location.reload()}>Load latest</Button>}
      </div>
    </fieldset>
  </form>;
}
