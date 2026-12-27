import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query, Req, UseGuards } from '@nestjs/common';
import {
  employeeAuditQuerySchema, employeeQuerySchema, invitationAcceptSchema, invitationInputSchema, invitationQuerySchema,
  organizationIdSchema, requestIdSchema, roleAssignmentSchema,
  type EmployeeAuditQuery, type EmployeeQuery, type InvitationAccept, type InvitationInput, type InvitationQuery, type RoleAssignment,
} from '@supplygrid/contracts';
import { ZodValidationPipe } from '../../http/boundary';
import { AccountSessionGuard, type AccountRequest } from '../auth/account-session.guard';
import { PermissionGuard, RequirePermission } from '../authorization/permission.guard';
import { EmployeesService } from './employees.service';

const uuid = new ZodValidationPipe(organizationIdSchema);
const requestId = (request: AccountRequest) => requestIdSchema.parse(request.res?.locals.requestId);

@Controller('organizations/:orgId')
@UseGuards(AccountSessionGuard, PermissionGuard)
export class EmployeesController {
  constructor(private readonly employees: EmployeesService) {}

  @Get('members')
  @RequirePermission('member:read')
  list(@Req() req: AccountRequest, @Param('orgId', uuid) org: string,
    @Query(new ZodValidationPipe(employeeQuerySchema)) query: EmployeeQuery) {
    return this.employees.list(req.accountSession, org, query);
  }

  @Get('members/:id')
  @RequirePermission('member:read')
  get(@Req() req: AccountRequest, @Param('orgId', uuid) org: string, @Param('id', uuid) id: string) {
    return this.employees.get(req.accountSession, org, id);
  }

  @Patch('members/:id/roles')
  @RequirePermission('member:role:write')
  change(@Req() req: AccountRequest, @Param('orgId', uuid) org: string, @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(roleAssignmentSchema)) body: RoleAssignment) {
    return this.employees.change(req.accountSession, org, id, body, requestId(req));
  }

  @Delete('members/:id')
  @RequirePermission('member:deactivate')
  deactivate(@Req() req: AccountRequest, @Param('orgId', uuid) org: string, @Param('id', uuid) id: string) {
    return this.employees.change(req.accountSession, org, id, null, requestId(req));
  }

  @Get('invitations')
  @RequirePermission('invitation:read')
  invitations(@Req() req: AccountRequest, @Param('orgId', uuid) org: string,
    @Query(new ZodValidationPipe(invitationQuerySchema)) query: InvitationQuery) {
    return this.employees.invitations(req.accountSession, org, query);
  }

  @Post('invitations')
  @RequirePermission('invitation:create')
  issue(@Req() req: AccountRequest, @Param('orgId', uuid) org: string,
    @Body(new ZodValidationPipe(invitationInputSchema)) body: InvitationInput) {
    return this.employees.issue(req.accountSession, org, body, requestId(req));
  }

  @Post('invitations/:id/resend')
  @HttpCode(200)
  @RequirePermission('invitation:resend')
  resend(@Req() req: AccountRequest, @Param('orgId', uuid) org: string, @Param('id', uuid) id: string) {
    return this.employees.issue(req.accountSession, org, { invitationId: id }, requestId(req));
  }

  @Delete('invitations/:id')
  @RequirePermission('invitation:revoke')
  revoke(@Req() req: AccountRequest, @Param('orgId', uuid) org: string, @Param('id', uuid) id: string) {
    return this.employees.revoke(req.accountSession, org, id, requestId(req));
  }

  @Get('roles')
  @RequirePermission('role:read')
  roles(@Req() req: AccountRequest, @Param('orgId', uuid) org: string) {
    return this.employees.catalog(req.accountSession, org, false);
  }

  @Get('permissions')
  @RequirePermission('role:read')
  permissions(@Req() req: AccountRequest, @Param('orgId', uuid) org: string) {
    return this.employees.catalog(req.accountSession, org, true);
  }

  @Get('audit-logs')
  @RequirePermission('member:audit:read')
  audit(@Req() req: AccountRequest, @Param('orgId', uuid) org: string,
    @Query(new ZodValidationPipe(employeeAuditQuerySchema)) query: EmployeeAuditQuery) {
    return this.employees.audit(req.accountSession, org, query);
  }
}

@Controller('invitations')
@UseGuards(AccountSessionGuard)
export class InvitationAcceptanceController {
  constructor(private readonly employees: EmployeesService) {}

  @Post('accept')
  @HttpCode(200)
  accept(@Req() req: AccountRequest, @Body(new ZodValidationPipe(invitationAcceptSchema)) body: InvitationAccept) {
    return this.employees.accept(req.accountSession, body.token, requestId(req));
  }
}
