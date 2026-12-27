import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import {
  archiveOrganization, claimOwnerConfirmation, createOrganization, eligibleOwners, getOrganization,
  listOrganizations, TenantAccessLost, transferOrganization, updateOrganization, type TenantTransaction,
} from '@supplygrid/database';
import type {
  ArchiveOrganization, CreateOrganization, OrganizationProfile, OrganizationSettingsInput,
  OrganizationsQuery, Permission, TransferOwnership,
} from '@supplygrid/contracts';
import { PaginatedResponse, PublicApiException } from '../../http/boundary';
import type { AccountRequest } from '../auth/account-session.guard';
import { AuthorizationService } from '../authorization/authorization.service';
import { DatabaseService } from '../database/database.service';
import { TenantGuard } from './tenant.guard';

type Session = AccountRequest['accountSession'];

function profile(row: Awaited<ReturnType<typeof getOrganization>>, isOwner: boolean, permissions: Permission[]): OrganizationProfile {
  const onboarding = {
    business: true as const,
    warehouse: row.warehouseCompletedAt !== null,
    catalog: row.catalogCompletedAt !== null,
    openingStock: row.openingStockCompletedAt !== null,
    employees: row.employeesCompletedAt !== null,
  };
  return {
    id: row.id, name: row.name, slug: row.slug, currency: row.currency, timezone: row.timezone, isOwner,
    setupComplete: Object.values(onboarding).every(Boolean), onboarding, permissions,
  };
}

function databaseError(error: unknown) {
  if (error instanceof TenantAccessLost) return new NotFoundException();
  const cause: unknown = error instanceof Error && error.cause ? error.cause : error;
  if (!cause || typeof cause !== 'object' || !('code' in cause)) return error;
  switch (cause.code) {
    case 'SGC01': return new PublicApiException('CATALOG_CURRENCY_LOCKED', 'Workspace currency is locked by catalog pricing.');
    case 'SG400': return new PublicApiException('VALIDATION_ERROR', 'Check the workspace details.');
    case 'SG403': return new ForbiddenException();
    case 'SG404': return new NotFoundException();
    case 'SG409': return new PublicApiException('IDEMPOTENCY_KEY_CONFLICT', 'This request key was already used with different details.');
    case 'SG422': return new PublicApiException('OWNER_TARGET_INELIGIBLE', 'Choose an active member with a verified email address.');
    case '23505':
      if ('constraint' in cause && cause.constraint === 'organizations_slug_unique') {
        return new PublicApiException('ORGANIZATION_SLUG_TAKEN', 'This workspace URL is already taken.');
      }
  }
  return error;
}

@Injectable()
export class OrganizationsService {
  constructor(private readonly database: DatabaseService, private readonly tenant: TenantGuard,
    private readonly authorization: AuthorizationService) {}

  async list(session: Session, query: OrganizationsQuery) {
    const limit = query.slug ? 1 : (query.limit ?? 20);
    const results = await listOrganizations(this.database.db, session.current.session.id, query.slug ?? null, query.after ?? null, limit + 1);
    const data = results.slice(0, limit);
    const hasMore = results.length > limit;
    return new PaginatedResponse(data, { limit, nextCursor: hasMore ? (data.at(-1)?.slug ?? null) : null, hasMore });
  }

  async create(session: Session, key: string, body: CreateOrganization, requestId: string) {
    if (!session.current.user.emailVerified) throw new ForbiddenException();
    try {
      return await createOrganization(this.database.db, session.current.session.id, key, body, requestId);
    } catch (error) {
      throw databaseError(error);
    }
  }

  get(session: Session, id: string) {
    return this.scoped(session, id, 'read', async (scope) =>
      profile(await getOrganization(scope), scope.context.isOwner, await this.authorization.effectivePermissions(scope)));
  }

  settings(session: Session, id: string) {
    return this.scoped(session, id, 'read', async (scope) => {
      this.requireOwner(scope);
      return {
        ...profile(await getOrganization(scope), true, await this.authorization.effectivePermissions(scope)),
        eligibleOwners: await eligibleOwners(scope),
      };
    });
  }

  update(session: Session, id: string, body: OrganizationSettingsInput | Pick<OrganizationSettingsInput, 'name'>, requestId: string) {
    return this.scoped(session, id, 'write', async (scope) => {
      this.requireOwner(scope);
      return profile(await updateOrganization(scope, body, requestId), true, await this.authorization.effectivePermissions(scope));
    });
  }

  async transfer(session: Session, id: string, body: TransferOwnership, requestId: string) {
    await this.confirmOwner(session, id, body.password);
    return this.scoped(session, id, 'write', async (scope) => {
      this.requireOwner(scope);
      await transferOrganization(scope, body.membershipId, body.reason, requestId);
      return { completed: true as const };
    });
  }

  async archive(session: Session, id: string, body: ArchiveOrganization, requestId: string) {
    await this.confirmOwner(session, id, body.password);
    return this.scoped(session, id, 'write', async (scope) => {
      this.requireOwner(scope);
      if ((await getOrganization(scope)).name !== body.workspaceName) {
        throw new PublicApiException('WORKSPACE_NAME_MISMATCH', 'Enter the current workspace name to confirm.');
      }
      await archiveOrganization(scope, body.workspaceName, body.reason, requestId);
      return { completed: true as const };
    });
  }

  private requireOwner(scope: TenantTransaction) {
    if (!scope.context.isOwner) throw new ForbiddenException();
    return true;
  }

  private async scoped<T>(session: Session, id: string, access: 'read' | 'write', work: (scope: TenantTransaction) => Promise<T>) {
    try {
      return await this.tenant.run(id, session.current.session.id, access, work);
    } catch (error) {
      throw databaseError(error);
    }
  }

  private async confirmOwner(session: Session, id: string, password: string) {
    await this.scoped(session, id, 'read', async (scope) => this.requireOwner(scope));
    if (!await claimOwnerConfirmation(this.database.db, session.current.user.id)) {
      throw new PublicApiException('RATE_LIMITED', 'Too many confirmation attempts. Try again in a minute.');
    }
    try {
      const result = await session.engine.api.verifyPassword({ headers: session.headers, body: { password } });
      if (!result.status) throw new ForbiddenException();
    } catch (error) {
      if (error && typeof error === 'object' && 'body' in error && error.body &&
        typeof error.body === 'object' && 'code' in error.body && error.body.code === 'INVALID_PASSWORD') {
        throw new PublicApiException('OWNER_PASSWORD_INVALID', 'The current password is incorrect.');
      }
      if (error && typeof error === 'object' && 'statusCode' in error && [400, 401, 403].includes(Number(error.statusCode))) {
        throw new ForbiddenException();
      }
      throw error;
    }
  }
}
