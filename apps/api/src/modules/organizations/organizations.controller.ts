import { Body, Controller, Get, Headers, HttpCode, Param, Patch, Post, Query, Req, UseGuards } from '@nestjs/common';
import {
  archiveOrganizationSchema, createOrganizationSchema, creationIdempotencyKeySchema, organizationIdSchema,
  organizationSettingsInputSchema, organizationsQuerySchema, requestIdSchema, transferOwnershipSchema, updateOrganizationProfileSchema,
  type ArchiveOrganization, type CreateOrganization, type OrganizationSettingsInput, type OrganizationsQuery, type TransferOwnership,
} from '@supplygrid/contracts';
import { ZodValidationPipe } from '../../http/boundary';
import { AccountSessionGuard, type AccountRequest } from '../auth/account-session.guard';
import { OrganizationsService } from './organizations.service';

const organizationId = new ZodValidationPipe(organizationIdSchema);
function requestId(request: AccountRequest) {
  return requestIdSchema.parse(request.res?.locals.requestId);
}

@Controller('organizations')
@UseGuards(AccountSessionGuard)
export class OrganizationsController {
  constructor(private readonly organizations: OrganizationsService) {}

  @Get()
  list(@Req() request: AccountRequest, @Query(new ZodValidationPipe(organizationsQuerySchema)) query: OrganizationsQuery) {
    return this.organizations.list(request.accountSession, query);
  }

  @Post()
  create(@Req() request: AccountRequest, @Headers('idempotency-key') key: string | undefined,
    @Body(new ZodValidationPipe(createOrganizationSchema)) body: CreateOrganization) {
    return this.organizations.create(request.accountSession,
      new ZodValidationPipe(creationIdempotencyKeySchema).transform(key), body, requestId(request));
  }

  @Get(':id')
  get(@Req() request: AccountRequest, @Param('id', organizationId) id: string) {
    return this.organizations.get(request.accountSession, id);
  }

  @Patch(':id')
  update(@Req() request: AccountRequest, @Param('id', organizationId) id: string,
    @Body(new ZodValidationPipe(updateOrganizationProfileSchema)) body: Pick<OrganizationSettingsInput, 'name'>) {
    return this.organizations.update(request.accountSession, id, body, requestId(request));
  }

  @Get(':id/settings')
  settings(@Req() request: AccountRequest, @Param('id', organizationId) id: string) {
    return this.organizations.settings(request.accountSession, id);
  }

  @Patch(':id/settings')
  updateSettings(@Req() request: AccountRequest, @Param('id', organizationId) id: string,
    @Body(new ZodValidationPipe(organizationSettingsInputSchema)) body: OrganizationSettingsInput) {
    return this.organizations.update(request.accountSession, id, body, requestId(request));
  }

  @Post(':id/transfer-ownership')
  @HttpCode(200)
  transfer(@Req() request: AccountRequest, @Param('id', organizationId) id: string,
    @Body(new ZodValidationPipe(transferOwnershipSchema)) body: TransferOwnership) {
    return this.organizations.transfer(request.accountSession, id, body, requestId(request));
  }

  @Post(':id/archive')
  @HttpCode(200)
  archive(@Req() request: AccountRequest, @Param('id', organizationId) id: string,
    @Body(new ZodValidationPipe(archiveOrganizationSchema)) body: ArchiveOrganization) {
    return this.organizations.archive(request.accountSession, id, body, requestId(request));
  }
}
