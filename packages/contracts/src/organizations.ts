import { z } from "zod";
import { f04PermissionSchema } from "./employees.js";

const reserved = new Set([
  "admin", "api", "health", "login", "register", "forgot-password", "reset-password",
  "verify-email", "onboarding", "organizations", "settings", "assets", "www",
]);
const routeSlug = z.string().min(3).max(63).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
export const workspaceSlugSchema = routeSlug.refine((slug) => !reserved.has(slug), "This workspace URL is reserved.");
export const organizationIdSchema = z.uuid();
export const creationIdempotencyKeySchema = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{15,127}$/);

const currencyCodes = new Set(Intl.supportedValuesOf("currency"));
const currency = z.string().trim().toUpperCase().refine((value) => currencyCodes.has(value), "Choose a valid currency.");
const timezone = z.string().trim().max(64).refine((value) => {
  if (value !== "UTC" && !/^[A-Za-z_]+\/(?:[A-Za-z0-9_+-]+\/)*[A-Za-z0-9_+-]+$/.test(value)) return false;
  try { new Intl.DateTimeFormat("en", { timeZone: value }); return true; } catch { return false; }
}, "Choose a valid time zone.");
const name = z.string().trim().min(1).max(120)
  .refine((value) => !/\p{Cc}/u.test(value), "Enter a business name without control characters.");

export const organizationSettingsInputSchema = z.strictObject({ name, currency, timezone });
export const updateOrganizationProfileSchema = z.strictObject({ name });
export const createOrganizationSchema = organizationSettingsInputSchema.extend({
  slug: z.string().max(128).trim().toLowerCase().transform((value) => value.replace(/\s+/g, "-")).pipe(workspaceSlugSchema),
});
export const organizationsQuerySchema = z.strictObject({
  slug: workspaceSlugSchema.optional(),
  after: workspaceSlugSchema.optional(),
  limit: z.string().regex(/^[1-9][0-9]?$/).transform(Number).pipe(z.number().int().max(50)).optional(),
}).refine(({ slug, after }) => !slug || !after);
export const organizationReferenceSchema = z.strictObject({
  id: organizationIdSchema,
  slug: workspaceSlugSchema,
});
export const workspaceSummarySchema = organizationReferenceSchema.extend({
  name,
  isOwner: z.boolean(),
  setupComplete: z.boolean(),
});
export const workspaceListSchema = z.array(workspaceSummarySchema);
export const organizationProfileSchema = workspaceSummarySchema.extend({
  currency,
  timezone,
  permissions: z.array(f04PermissionSchema),
  onboarding: z.strictObject({
    business: z.literal(true),
    warehouse: z.boolean(),
    catalog: z.boolean(),
    openingStock: z.boolean(),
    employees: z.boolean(),
  }),
});
export const organizationSettingsSchema = organizationProfileSchema.extend({
  eligibleOwners: z.array(z.strictObject({ id: z.uuid(), name: z.string(), email: z.email() })),
});

const confirmation = {
  password: z.string().min(1).max(128),
  reason: z.string().trim().min(1).max(500).refine((value) => !value.includes("\0"), "Enter a valid reason."),
};
export const transferOwnershipSchema = z.strictObject({ ...confirmation, membershipId: z.uuid() });
export const archiveOrganizationSchema = z.strictObject({ ...confirmation, workspaceName: name });
export const organizationActionSchema = z.strictObject({ completed: z.literal(true) });

export type OrganizationSettingsInput = z.infer<typeof organizationSettingsInputSchema>;
export type CreateOrganization = z.infer<typeof createOrganizationSchema>;
export type OrganizationsQuery = z.infer<typeof organizationsQuerySchema>;
export type OrganizationReference = z.infer<typeof organizationReferenceSchema>;
export type WorkspaceSummary = z.infer<typeof workspaceSummarySchema>;
export type OrganizationProfile = z.infer<typeof organizationProfileSchema>;
export type OrganizationSettings = z.infer<typeof organizationSettingsSchema>;
export type TransferOwnership = z.infer<typeof transferOwnershipSchema>;
export type ArchiveOrganization = z.infer<typeof archiveOrganizationSchema>;
