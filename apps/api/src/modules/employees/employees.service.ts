import { createHash, randomBytes } from 'node:crypto';
import { ForbiddenException, Inject, Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import {
  employeeAuditSchema, employeeSchema, invitationIssueFailureSchema, invitationSchema, organizationReferenceSchema, permissionDefinitionSchema, roleDefinitionSchema,
  type EmployeeAuditQuery, type EmployeeQuery, type F04Permission, type InvitationInput, type InvitationQuery, type RoleAssignment,
} from '@supplygrid/contracts';
import {
  acceptInvitation, changeEmployee, issueInvitation, readEmployeeAudit, readEmployees, readInvitations,
  readRoleCatalog, recordInvitationDelivery, revokeInvitation, type TenantTransaction,
} from '@supplygrid/database';
import { PaginatedResponse, PublicApiException } from '../../http/boundary';
import { logger } from '../../http/logger';
import type { AccountRequest } from '../auth/account-session.guard';
import { invitationMailToken, type InvitationMail } from '../auth/auth-mail';
import { AuthorizationService } from '../authorization/authorization.service';
import { DatabaseService } from '../database/database.service';
import { TenantGuard } from '../organizations/tenant.guard';

type Session = AccountRequest['accountSession'];
const done = { completed: true } as const;
const digest = (token: string) => createHash('sha256').update(token).digest('hex');
const unavailableInvitation = () => new PublicApiException('NOT_FOUND', 'This invitation is unavailable for this account.');

function databaseError(error: unknown) {
  const cause: unknown = error instanceof Error && error.cause ? error.cause : error;
  if (!cause || typeof cause !== 'object' || !('code' in cause)) return error;
  switch (cause.code) {
    case 'SG403': return new ForbiddenException();
    case 'SG404': return new NotFoundException();
    case 'SG422': return new PublicApiException('DOMAIN_INPUT_ERROR', 'Choose an eligible role.');
    default: return error;
  }
}

function page<T extends { id: string }>(rows: T[], limit: number) {
  const data = rows.slice(0, limit);
  const hasMore = rows.length > limit;
  return new PaginatedResponse(data, { limit, hasMore, nextCursor: hasMore ? (data.at(-1)?.id ?? null) : null });
}

@Injectable()
export class EmployeesService {
  constructor(private readonly tenant: TenantGuard, private readonly authorization: AuthorizationService,
    private readonly database: DatabaseService, @Inject(invitationMailToken) private readonly mail: InvitationMail | null) {}

  list(session: Session, org: string, query: EmployeeQuery) {
    const limit = query.limit ?? 20;
    return this.authorized(session, org, 'member:read', 'read', async (scope) =>
      page(employeeSchema.array().parse(await readEmployees(scope, { ...query, limit: limit + 1 })), limit));
  }

  get(session: Session, org: string, target: string) {
    return this.authorized(session, org, 'member:read', 'read', async (scope) => {
      const [employee] = await readEmployees(scope, { target, limit: 1 });
      if (!employee) throw new NotFoundException();
      return employeeSchema.parse(employee);
    });
  }

  invitations(session: Session, org: string, query: InvitationQuery) {
    const limit = query.limit ?? 20;
    return this.authorized(session, org, 'invitation:read', 'read', async (scope) =>
      page(invitationSchema.array().parse(await readInvitations(scope, { ...query, limit: limit + 1 })), limit));
  }

  audit(session: Session, org: string, query: EmployeeAuditQuery) {
    const limit = query.limit ?? 20;
    return this.authorized(session, org, 'member:audit:read', 'read', async (scope) =>
      page(employeeAuditSchema.array().parse(await readEmployeeAudit(scope, { ...query, limit: limit + 1 })), limit));
  }

  catalog(session: Session, org: string, permissions: boolean) {
    return this.authorized(session, org, 'role:read', 'read', async (scope) => {
      const data = await readRoleCatalog(scope, permissions);
      return permissions ? permissionDefinitionSchema.array().parse(data) : roleDefinitionSchema.array().parse(data);
    });
  }

  async issue(session: Session, org: string, input: InvitationInput | { invitationId: string }, requestId: string) {
    if (!this.mail) throw new ServiceUnavailableException();
    const token = randomBytes(32).toString('base64url');
    const hash = digest(token);
    const permission = 'invitationId' in input ? 'invitation:resend' : 'invitation:create';
    const created = await this.authorized(session, org, permission, 'write',
      (scope) => issueInvitation(scope, { ...input, requestId, hash }));
    const failure = invitationIssueFailureSchema.safeParse(created);
    if (failure.success) {
      const messages = {
        RATE_LIMITED: 'Too many invitation attempts. Try again later.',
        NOT_FOUND: 'This invitation is unavailable.',
        CONFLICT: 'This address already has an active membership or an outstanding invitation.',
        DOMAIN_INPUT_ERROR: 'Choose an eligible role.',
      };
      throw new PublicApiException(failure.data.error, messages[failure.data.error]);
    }
    const invitation = invitationSchema.parse(created);
    const delivery = await this.mail(invitation.email, token);
    try {
      await this.tenant.run(org, session.current.session.id, 'write', (scope) =>
        recordInvitationDelivery(scope, invitation.id, hash, delivery));
    } catch {
      logger.warn({ event: 'employee.invitation.delivery_status_unavailable' });
    }
    return { ...invitation, delivery };
  }

  async revoke(session: Session, org: string, invitationId: string, requestId: string) {
    await this.authorized(session, org, 'invitation:revoke', 'write',
      (scope) => revokeInvitation(scope, invitationId, requestId));
    return done;
  }

  async accept(session: Session, token: string, requestId: string) {
    if (!session.current.user.emailVerified) throw unavailableInvitation();
    try {
      return organizationReferenceSchema.parse(await acceptInvitation(this.database.db, session.current.session.id, digest(token), requestId));
    } catch (error) {
      const sanitized = databaseError(error);
      if (sanitized instanceof NotFoundException) throw unavailableInvitation();
      throw sanitized;
    }
  }

  async change(session: Session, org: string, target: string, body: RoleAssignment | null, requestId: string) {
    await this.authorized(session, org, body ? 'member:role:write' : 'member:deactivate', 'write',
      (scope) => changeEmployee(scope, target, body?.roles ?? null, requestId));
    return done;
  }

  private async authorized<T>(session: Session, org: string, permission: F04Permission, access: 'read' | 'write',
    run: (scope: TenantTransaction) => Promise<T>) {
    try {
      return await this.tenant.run(org, session.current.session.id, access, async (scope) => {
        await this.authorization.require(scope, permission);
        return run(scope);
      });
    } catch (error) {
      throw databaseError(error);
    }
  }
}
