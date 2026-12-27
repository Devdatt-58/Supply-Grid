import { apiSuccessSchema, catalogListSchema, catalogReferenceSchema, type CatalogCreate, type CatalogEdit, type CatalogKind } from "@supplygrid/contracts";
import { ApiClientError, requestApi } from "@/lib/api-client";

export async function catalogList(org: string, kind: CatalogKind, after: string, search: string, activeOnly: boolean, signal: AbortSignal) {
  const query = new URLSearchParams({ activeOnly: String(activeOnly) });
  if (after) query.set("after", after);
  if (search) query.set("search", search);
  return (await requestApi(`/api/v1/organizations/${org}/${kind}?${query}`, apiSuccessSchema(catalogListSchema), { signal })).data;
}

export function saveCatalogMaster(org: string, kind: CatalogKind, input: CatalogCreate | CatalogEdit, id?: string) {
  return requestApi(`/api/v1/organizations/${org}/${kind}${id ? `/${id}` : ""}`, apiSuccessSchema(catalogReferenceSchema), {
    method: id ? "PATCH" : "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input),
  });
}

export function catalogError(error: unknown) {
  const message = "The request could not be completed. Try again.";
  if (!(error instanceof ApiClientError)) return message;
  switch (error.code) {
    case "UNAUTHENTICATED": return "Your session has ended. Sign in again.";
    case "FORBIDDEN":
    case "NOT_FOUND": return "This entry is unavailable or your access has changed.";
    case "VERSION_CONFLICT": return "Someone changed this entry. Return to the list and open the latest version.";
    case "CONFLICT": return "That name or code is already in use, or active records depend on this entry.";
    case "DOMAIN_INPUT_ERROR": return "Check the conversion or choose a valid parent category.";
    default: return message;
  }
}
