import { z } from "zod";
import { authEmailSchema } from "./auth.js";

export const f04Permissions = [
  "member:read", "member:email:read", "member:role:write", "member:deactivate",
  "member:audit:read", "role:read", "invitation:read", "invitation:create",
  "invitation:resend", "invitation:revoke",
] as const;
export const f04PermissionSchema = z.enum(f04Permissions);
export type F04Permission = z.infer<typeof f04PermissionSchema>;

export const assignableRoleSchema = z.enum([
  "operations_manager", "warehouse_manager", "procurement_manager", "sales_employee", "inventory_staff",
]);
export const defaultRoleSchema = z.enum(["owner", ...assignableRoleSchema.options, "delivery_personnel"]);
export type AssignableRole = z.infer<typeof assignableRoleSchema>;
export const defaultRoleNames = {
  owner: "Owner",
  operations_manager: "Operations manager",
  warehouse_manager: "Warehouse manager",
  procurement_manager: "Procurement manager",
  sales_employee: "Sales employee",
  inventory_staff: "Inventory staff",
  delivery_personnel: "Delivery personnel",
} as const satisfies Record<z.infer<typeof defaultRoleSchema>, string>;

const uuid = z.uuid();
const date = z.iso.datetime({ offset: true });
const limit = z.string().regex(/^[1-9][0-9]?$/).transform(Number).pipe(z.number().int().max(50)).optional();
const page = { after: uuid.optional(), limit };
const memberStatus = z.enum(["active", "inactive"]);
const invitationStatus = z.enum(["pending", "expired", "revoked", "accepted"]);
export const deliveryStatusSchema = z.enum(["uncertain", "provider_accepted", "outbox_written", "failed"]);
export const employeeQuerySchema = z.strictObject({
  ...page, search: z.string().trim().min(1).max(120).refine((value) => !value.includes("\0")).optional(),
  role: defaultRoleSchema.optional(), status: memberStatus.optional(),
});
export const invitationQuerySchema = z.strictObject({ ...page, status: invitationStatus.optional() });
export const employeeAuditQuerySchema = z.strictObject({ ...page, member: uuid.optional() });
export const employeeSchema = z.strictObject({
  id: uuid, name: z.string(), roles: z.array(defaultRoleSchema),
  email: z.email().optional(), status: memberStatus.optional(),
  createdAt: date.optional(), updatedAt: date.optional(),
});
export const invitationSchema = z.strictObject({
  id: uuid, email: z.email(), role: assignableRoleSchema, status: invitationStatus,
  delivery: deliveryStatusSchema, createdAt: date, expiresAt: date, issuedAt: date,
});
export const invitationInputSchema = authEmailSchema.extend({ role: assignableRoleSchema });
export const invitationIssueFailureSchema = z.strictObject({
  error: z.enum(["RATE_LIMITED", "NOT_FOUND", "CONFLICT", "DOMAIN_INPUT_ERROR"]),
});
export const invitationAcceptSchema = z.strictObject({ token: z.string().regex(/^[A-Za-z0-9_-]{43}$/) });
export const roleAssignmentSchema = z.strictObject({
  roles: z.array(assignableRoleSchema).max(assignableRoleSchema.options.length)
    .refine((values) => new Set(values).size === values.length),
});
export const roleDefinitionSchema = z.strictObject({
  key: defaultRoleSchema, name: z.string(), active: z.boolean(),
  permissions: z.array(z.string()),
});
export const permissionDefinitionSchema = z.strictObject({ key: z.string(), active: z.boolean() });
export const employeeAuditSchema = z.strictObject({
  id: uuid, actorMembershipId: uuid, resourceId: uuid, action: z.string(), occurredAt: date,
  previousRoles: z.array(defaultRoleSchema).optional(), roles: z.array(defaultRoleSchema).optional(),
});

export type EmployeeQuery = z.infer<typeof employeeQuerySchema>;
export type InvitationQuery = z.infer<typeof invitationQuerySchema>;
export type EmployeeAuditQuery = z.infer<typeof employeeAuditQuerySchema>;
export type Employee = z.infer<typeof employeeSchema>;
export type Invitation = z.infer<typeof invitationSchema>;
export type InvitationInput = z.infer<typeof invitationInputSchema>;
export type InvitationAccept = z.infer<typeof invitationAcceptSchema>;
export type InvitationDelivery = z.infer<typeof deliveryStatusSchema>;
export type RoleAssignment = z.infer<typeof roleAssignmentSchema>;
