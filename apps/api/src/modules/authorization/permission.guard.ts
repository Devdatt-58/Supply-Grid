import { BadRequestException, ForbiddenException, Injectable, type CanActivate, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { organizationIdSchema, type F04Permission } from '@supplygrid/contracts';
import type { AccountRequest } from '../auth/account-session.guard';
import { TenantGuard } from '../organizations/tenant.guard';
import { AuthorizationService } from './authorization.service';

export const RequirePermission = Reflector.createDecorator<F04Permission>();

@Injectable()
export class PermissionGuard implements CanActivate {
  constructor(private readonly reflector: Reflector, private readonly tenant: TenantGuard,
    private readonly authorization: AuthorizationService) {}

  async canActivate(context: ExecutionContext) {
    const permission = this.reflector.get(RequirePermission, context.getHandler());
    const request = context.switchToHttp().getRequest<AccountRequest>();
    if (!permission || !request.accountSession) throw new ForbiddenException();
    const id = organizationIdSchema.safeParse(request.params.orgId);
    if (!id.success) throw new BadRequestException();
    await this.tenant.run(id.data, request.accountSession.current.session.id, 'read', (scope) =>
      this.authorization.require(scope, permission));
    return true;
  }
}
