import {
  apiSuccessSchema, organizationActionSchema, organizationProfileSchema, organizationReferenceSchema,
  organizationSettingsSchema, workspaceListSchema, type ArchiveOrganization, type CreateOrganization,
  type OrganizationSettingsInput, type TransferOwnership, type WorkspaceSummary,
} from "@supplygrid/contracts";
import { ApiClientError, requestApi } from "@/lib/api-client";

export const workspaceKey = ["workspace"] as const;
export const workspaceListKey = (viewer: string) => [...workspaceKey, viewer, "list"] as const;
export const workspaceDataKey = (viewer: string, id: string) => [...workspaceKey, viewer, id] as const;
const organizationPath = (id: string) => `/api/v1/organizations/${id}` as const;

export async function fetchWorkspaces(signal: AbortSignal) {
  const workspaces: WorkspaceSummary[] = [];
  let after: string | null = null;
  do {
    const path: `/api/v1/${string}` = `/api/v1/organizations?limit=50${after ? `&after=${encodeURIComponent(after)}` : ""}`;
    const result = await requestApi(path, apiSuccessSchema(workspaceListSchema), { signal });
    workspaces.push(...result.data);
    after = result.pagination?.nextCursor ?? null;
  } while (after);
  return workspaces;
}

export async function fetchWorkspace(id: string, signal: AbortSignal) {
  return (await requestApi(organizationPath(id), apiSuccessSchema(organizationProfileSchema), { signal })).data;
}

export async function fetchWorkspaceSettings(id: string, signal: AbortSignal) {
  return (await requestApi(`${organizationPath(id)}/settings`, apiSuccessSchema(organizationSettingsSchema), { signal })).data;
}

function json(method: "POST" | "PATCH", body: object) {
  return { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) };
}

export async function createWorkspace(body: CreateOrganization, key: string) {
  const options = json("POST", body);
  return (await requestApi("/api/v1/organizations", apiSuccessSchema(organizationReferenceSchema), {
    ...options, headers: { ...options.headers, "Idempotency-Key": key },
  })).data;
}

export async function updateWorkspaceSettings(id: string, body: OrganizationSettingsInput) {
  return (await requestApi(`${organizationPath(id)}/settings`, apiSuccessSchema(organizationProfileSchema), json("PATCH", body))).data;
}

export async function transferWorkspace(id: string, body: TransferOwnership) {
  await requestApi(`${organizationPath(id)}/transfer-ownership`, apiSuccessSchema(organizationActionSchema), json("POST", body));
}

export async function archiveWorkspace(id: string, body: ArchiveOrganization) {
  await requestApi(`${organizationPath(id)}/archive`, apiSuccessSchema(organizationActionSchema), json("POST", body));
}

export function workspaceError(error: unknown) {
  if (!(error instanceof ApiClientError)) return "The workspace request could not be completed. Try again.";
  switch (error.code) {
    case "UNAUTHENTICATED": return "Your session has ended. Sign in again.";
    case "FORBIDDEN": return "Your account does not have access to this action.";
    case "NOT_FOUND": return "This workspace is unavailable or you no longer have access.";
    case "ORGANIZATION_SLUG_TAKEN": return "This workspace URL is already taken.";
    case "CATALOG_CURRENCY_LOCKED": return "Workspace currency is locked because a catalog price has been recorded.";
    case "IDEMPOTENCY_KEY_CONFLICT": return "These details differ from the previous request. Review the form and try again.";
    case "OWNER_PASSWORD_INVALID": return "The current password is incorrect.";
    case "OWNER_TARGET_INELIGIBLE": return "Choose an active member with a verified email address.";
    case "WORKSPACE_NAME_MISMATCH": return "Enter the current workspace name to confirm.";
    case "RATE_LIMITED": return "Too many confirmation attempts. Try again in a minute.";
    default: return "The workspace request could not be completed. Try again.";
  }
}
