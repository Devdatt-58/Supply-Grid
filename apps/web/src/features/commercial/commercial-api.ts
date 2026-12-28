import { apiSuccessSchema, commercialReferenceSchema, type OrganizationProfile, type Supplier, type ZodType } from "@supplygrid/contracts";
import { workspaceDataKey } from "@/features/organizations/organization-api";
import { ApiClientError, requestApi } from "@/lib/api-client";

export const commercialQueryKey = (workspace: OrganizationProfile, viewer: string) =>
  [...workspaceDataKey(viewer, workspace.id), "commercial", workspace.permissions.join(",")] as const;

export const commercialPoll = { refetchOnMount: "always", refetchInterval: 15_000, retry: false, gcTime: 0 } as const;

export function navigateCommercial(path: string) {
  // The workspace boundary clears permission-dependent queries on document navigation.
  window.location.assign(path);
}

export async function commercialRead<T>(org: string, path: string, schema: ZodType<T>, signal: AbortSignal, filters: Record<string, string> = {}) {
  const params = new URLSearchParams(Object.entries(filters).filter(([, value]) => value !== ""));
  const url = `/api/v1/organizations/${org}/${path}` as const;
  return (await requestApi(params.size ? `${url}?${params}` : url, apiSuccessSchema(schema), { signal })).data;
}

export async function commercialWrite(org: string, path: string, method: "POST" | "PATCH" | "PUT", input: object, key?: string) {
  return (await requestApi(`/api/v1/organizations/${org}/${path}`, apiSuccessSchema(commercialReferenceSchema), {
    method, body: JSON.stringify(input), headers: { "Content-Type": "application/json", ...(key && { "Idempotency-Key": key }) },
  })).data;
}

export function supplierDetails(supplier: Supplier) {
  return [
    ["Contact name", supplier.contactName], ["Email", supplier.email], ["Phone", supplier.phone],
    ["Address", supplier.address], ["GSTIN", supplier.gstin],
    ...(supplier.paymentTerms !== undefined ? [["Payment terms", supplier.paymentTerms]] : []),
  ];
}

export function commercialError(error: unknown) {
  if (error instanceof ApiClientError) {
    if (error.code === "VERSION_CONFLICT") return "This record changed. Reload it before saving.";
    return error.publicMessage ?? "This purchasing record or action is unavailable.";
  }
  return "The request could not be completed. Try again.";
}
