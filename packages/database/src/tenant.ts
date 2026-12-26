import { eq, sql } from "drizzle-orm";
import type { Database } from "./client.js";
import { organizations } from "./schema/organizations.js";

type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];
export type TenantContext = Readonly<{
  organizationId: string;
  membershipId: string;
  sessionId: string;
  isOwner: boolean;
}>;
export type TenantTransaction = Readonly<{ context: TenantContext; tx: Transaction }>;

export class TenantAccessLost extends Error {}

/** Future membership changes must lock the organization before locking membership rows. */
export async function withTenantTransaction<Result>(
  db: Database,
  organizationId: string,
  sessionId: string,
  access: "read" | "write",
  work: (scope: TenantTransaction) => Promise<Result>,
): Promise<Result | null> {
  return db.transaction(async (tx) => {
    const membership = await tx.execute<{ member_id: string; is_owner: boolean }>(sql`
      SELECT * FROM public.f03_lock(${organizationId}::uuid, ${sessionId}, ${access === "write"})
    `);
    const member = membership.rows[0];
    if (!member) return null;
    await tx.execute(sql`
      SELECT set_config('app.organization_id', ${organizationId}, true),
             set_config('app.tenant_session', ${sessionId}, true)
    `);
    return work({ tx, context: Object.freeze({
      organizationId, sessionId, membershipId: member.member_id, isOwner: member.is_owner,
    }) });
  }, { isolationLevel: "read committed" });
}

export async function listOrganizations(db: Database, sessionId: string, slug: string | null, after: string | null, limit: number) {
  const result = await db.execute<{ id: string; name: string; slug: string; is_owner: boolean; setup_complete: boolean }>(sql`
    SELECT * FROM public.f03_list(${sessionId}, ${slug}, ${after}, ${limit})
  `);
  return result.rows.map(({ id, name, slug, is_owner, setup_complete }) => ({
    id, name, slug, isOwner: is_owner, setupComplete: setup_complete,
  }));
}

type Settings = { name: string; timezone: string; currency: string };
export async function createOrganization(
  db: Database, sessionId: string, key: string, input: Settings & { slug: string }, requestId: string,
) {
  const result = await db.execute<{ id: string; slug: string }>(sql`
    SELECT * FROM public.f03_create(${sessionId}, ${key}, ${input.name}, ${input.slug},
      ${input.currency}, ${input.timezone}, ${requestId})
  `);
  const workspace = result.rows[0];
  if (!workspace) throw new Error("Workspace creation returned no result.");
  return workspace;
}

export async function getOrganization({ tx, context }: TenantTransaction) {
  const [organization] = await tx.select().from(organizations)
    .where(eq(organizations.id, context.organizationId));
  if (!organization) throw new TenantAccessLost("Workspace access expired during the request.");
  return organization;
}

export async function updateOrganization(scope: TenantTransaction, input: Settings | Pick<Settings, "name">, requestId: string) {
  const { context, tx } = scope;
  const currency = "currency" in input ? input.currency : null;
  const timezone = "timezone" in input ? input.timezone : null;
  await tx.execute(sql`SELECT public.f03_update_settings(${context.organizationId}::uuid,
    ${context.sessionId}, ${input.name}, ${currency}, ${timezone}, ${requestId})`);
  return getOrganization(scope);
}

export async function eligibleOwners({ tx, context }: TenantTransaction) {
  return (await tx.execute<{ id: string; name: string; email: string }>(sql`
    SELECT * FROM public.f03_eligible_members(${context.organizationId}::uuid, ${context.sessionId})
  `)).rows;
}

export async function transferOrganization({ tx, context }: TenantTransaction, membershipId: string, reason: string, requestId: string) {
  await tx.execute(sql`SELECT public.f03_transfer(${context.organizationId}::uuid, ${context.sessionId},
    ${membershipId}::uuid, ${reason}, ${requestId})`);
}

export async function archiveOrganization({ tx, context }: TenantTransaction, workspaceName: string, reason: string, requestId: string) {
  await tx.execute(sql`SELECT public.f03_archive(${context.organizationId}::uuid, ${context.sessionId},
    ${workspaceName}, ${reason}, ${requestId})`);
}

export async function claimOwnerConfirmation(db: Database, userId: string) {
  const windowMs = 60_000;
  const result = await db.execute(sql`
    INSERT INTO public.auth_rate_limits (id, key, count, last_request)
    VALUES (gen_random_uuid()::text, ${`organization:confirm-owner:${userId}`}, 1,
      floor(extract(epoch FROM statement_timestamp()) * 1000)::bigint)
    ON CONFLICT (key) DO UPDATE
      SET count = CASE WHEN auth_rate_limits.last_request <= excluded.last_request - ${windowMs} THEN 1 ELSE auth_rate_limits.count + 1 END,
          last_request = CASE WHEN auth_rate_limits.last_request <= excluded.last_request - ${windowMs}
            THEN excluded.last_request ELSE auth_rate_limits.last_request END
    WHERE auth_rate_limits.count < 8 OR auth_rate_limits.last_request <= excluded.last_request - ${windowMs}
    RETURNING id
  `);
  return result.rows.length === 1;
}
