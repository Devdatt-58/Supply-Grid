import {
  apiSuccessSchema, memberWarehousesSchema, warehouseDetailSchema, warehouseListSchema, warehouseReferenceSchema, warehouseStaffSchema,
  type CreateWarehouse, type EditWarehouse, type MemberWarehouses,
} from "@supplygrid/contracts";
import { workspaceDataKey } from "@/features/organizations/organization-api";
import { ApiClientError, requestApi } from "@/lib/api-client";

export const warehouseKey = (viewer: string, org: string) => [...workspaceDataKey(viewer, org), "warehouses"] as const;
export const warehousePoll = { retry: false, refetchOnMount: "always", refetchInterval: 15_000 } as const;

const base = (org: string) => `/api/v1/organizations/${org}` as const;
const json = (method: "POST" | "PATCH" | "PUT", value: object, key?: string) => ({
  method, headers: { "Content-Type": "application/json", ...(key ? { "Idempotency-Key": key } : {}) },
  body: JSON.stringify(value),
});

export async function listWarehouses(org: string, query: Record<string, string>, signal: AbortSignal) {
  const params = new URLSearchParams();
  for (const [name, value] of Object.entries(query)) if (value) params.set(name, value);
  return (await requestApi(`${base(org)}/warehouses?${params}`, apiSuccessSchema(warehouseListSchema), { signal })).data;
}

export async function fetchWarehouse(org: string, id: string, signal: AbortSignal) {
  return (await requestApi(`${base(org)}/warehouses/${id}`, apiSuccessSchema(warehouseDetailSchema), { signal })).data;
}

export async function createWarehouse(org: string, input: CreateWarehouse, key: string) {
  return (await requestApi(`${base(org)}/warehouses`, apiSuccessSchema(warehouseReferenceSchema), json("POST", input, key))).data;
}

export async function updateWarehouse(org: string, id: string, input: EditWarehouse) {
  return (await requestApi(`${base(org)}/warehouses/${id}`, apiSuccessSchema(warehouseDetailSchema), json("PATCH", input))).data;
}

export async function archiveWarehouse(org: string, id: string, version: number) {
  return (await requestApi(`${base(org)}/warehouses/${id}/archive`, apiSuccessSchema(warehouseDetailSchema), json("POST", { version }))).data;
}

export async function warehouseStaff(org: string, id: string, search: string, assigned: boolean, after: string, signal: AbortSignal) {
  const query = new URLSearchParams({ assigned: assigned ? "yes" : "no" });
  if (search) query.set("search", search);
  if (after) query.set("after", after);
  return (await requestApi(`${base(org)}/warehouses/${id}/staff?${query}`, apiSuccessSchema(warehouseStaffSchema), { signal })).data;
}

export async function memberWarehouseState(org: string, id: string, signal: AbortSignal) {
  return (await requestApi(`${base(org)}/members/${id}/warehouses`, apiSuccessSchema(memberWarehousesSchema), { signal })).data;
}

export async function replaceWarehouseAssignments(org: string, id: string, body: MemberWarehouses) {
  return (await requestApi(`${base(org)}/members/${id}/warehouses`, apiSuccessSchema(memberWarehousesSchema), json("PUT", body))).data;
}

export function warehouseError(error: unknown) {
  if (error instanceof ApiClientError) {
    switch (error.code) {
      case "VERSION_CONFLICT": return "This record changed. Load the latest version before saving.";
      case "IDEMPOTENCY_KEY_CONFLICT": return "The previous request used different details. Reopen this page to check whether it completed.";
      case "UNAUTHENTICATED": return "Sign in to continue.";
      case "NOT_FOUND":
      case "FORBIDDEN": return "This warehouse action or record is unavailable with your current access.";
      case "CONFLICT":
      case "DOMAIN_INPUT_ERROR":
      case "VALIDATION_ERROR": return error.message;
    }
  }
  return "The warehouse request could not be completed. Try again.";
}
