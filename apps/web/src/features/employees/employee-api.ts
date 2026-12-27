"use client";

import {
  apiSuccessSchema, employeeAuditSchema, employeeSchema, invitationSchema, organizationActionSchema, organizationReferenceSchema,
  permissionDefinitionSchema, roleDefinitionSchema, type InvitationInput, type RoleAssignment,
} from "@supplygrid/contracts";
import { ApiClientError, requestApi } from "@/lib/api-client";

const organization = (id: string) => `/api/v1/organizations/${id}` as const;
const json = (method: "POST" | "PATCH", body: object) => ({
  method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
});

export function employees(id: string, query: URLSearchParams, signal: AbortSignal) {
  return requestApi(`${organization(id)}/members?${query}`, apiSuccessSchema(employeeSchema.array()), { signal });
}
export function employee(id: string, member: string, signal: AbortSignal) {
  return requestApi(`${organization(id)}/members/${member}`, apiSuccessSchema(employeeSchema), { signal });
}
export function invitations(id: string, query: URLSearchParams, signal: AbortSignal) {
  return requestApi(`${organization(id)}/invitations?${query}`, apiSuccessSchema(invitationSchema.array()), { signal });
}
export function audit(id: string, query: URLSearchParams, signal: AbortSignal) {
  return requestApi(`${organization(id)}/audit-logs?${query}`, apiSuccessSchema(employeeAuditSchema.array()), { signal });
}
export function roles(id: string, signal: AbortSignal) {
  return requestApi(`${organization(id)}/roles`, apiSuccessSchema(roleDefinitionSchema.array()), { signal });
}
export function permissions(id: string, signal: AbortSignal) {
  return requestApi(`${organization(id)}/permissions`, apiSuccessSchema(permissionDefinitionSchema.array()), { signal });
}
export function issue(id: string, body: InvitationInput) {
  return requestApi(`${organization(id)}/invitations`, apiSuccessSchema(invitationSchema), json("POST", body));
}
export function resend(id: string, invite: string) {
  return requestApi(`${organization(id)}/invitations/${invite}/resend`, apiSuccessSchema(invitationSchema), { method: "POST" });
}
export function revoke(id: string, invite: string) {
  return requestApi(`${organization(id)}/invitations/${invite}`, apiSuccessSchema(organizationActionSchema), { method: "DELETE" });
}
export function assign(id: string, member: string, body: RoleAssignment) {
  return requestApi(`${organization(id)}/members/${member}/roles`, apiSuccessSchema(organizationActionSchema), json("PATCH", body));
}
export function deactivate(id: string, member: string) {
  return requestApi(`${organization(id)}/members/${member}`, apiSuccessSchema(organizationActionSchema), { method: "DELETE" });
}
export function accept(token: string) {
  return requestApi("/api/v1/invitations/accept", apiSuccessSchema(organizationReferenceSchema), {
    ...json("POST", { token }), referrerPolicy: "no-referrer",
  });
}

export function employeeError(error: unknown) {
  if (!(error instanceof ApiClientError)) return "The request could not be completed. Try again.";
  switch (error.code) {
    case "UNAUTHENTICATED": return "Your session has ended. Sign in again.";
    case "FORBIDDEN": return "Your account does not have access to this action.";
    case "NOT_FOUND": return "This resource is unavailable or your access has changed.";
    case "CONFLICT": return "This email already has an active membership or an outstanding invitation.";
    case "RATE_LIMITED": return "The invitation limit was reached. Try again later.";
    case "VALIDATION_ERROR":
    case "DOMAIN_INPUT_ERROR": return "Check the details and try again.";
    default: return "The request could not be completed. Try again.";
  }
}
