import { Body, Controller, Get, Header, HttpCode, Param, Patch, Post, Query, Req, UseGuards } from '@nestjs/common';
import {
  commercialVersionInputSchema, customerAddressEditSchema, customerAddressInputSchema, customerEditSchema,
  customerInputSchema, customerQuerySchema, organizationIdSchema, requestIdSchema,
} from '@supplygrid/contracts';
import { ZodValidationPipe } from '../../http/boundary';
import { AccountSessionGuard, type AccountRequest } from '../auth/account-session.guard';
import { PermissionGuard, RequirePermission } from '../authorization/permission.guard';
import { CommercialService } from './commercial.service';

const uuid = new ZodValidationPipe(organizationIdSchema);
const requestId = (request: AccountRequest) => requestIdSchema.parse(request.res?.locals.requestId);

@Controller('organizations/:orgId/customers')
@UseGuards(AccountSessionGuard, PermissionGuard)
export class CustomersController {
  constructor(private readonly service: CommercialService) {}

  @Get()
  @Header('Cache-Control', 'private, no-store')
  @RequirePermission('customer:read')
  list(@Req() request: AccountRequest, @Param('orgId', uuid) org: string,
    @Query(new ZodValidationPipe(customerQuerySchema)) query: object) {
    return this.service.customerList(request, org, query);
  }

  @Get(':id')
  @Header('Cache-Control', 'private, no-store')
  @RequirePermission('customer:read')
  detail(@Req() request: AccountRequest, @Param('orgId', uuid) org: string, @Param('id', uuid) id: string) {
    return this.service.customerDetail(request, org, id);
  }

  @Post()
  @Header('Cache-Control', 'private, no-store')
  @RequirePermission('sales:create')
  create(@Req() request: AccountRequest, @Param('orgId', uuid) org: string,
    @Body(new ZodValidationPipe(customerInputSchema)) input: object) {
    return this.service.customerWrite(request, org, 'create', null, null, input, requestId(request));
  }

  @Patch(':id')
  @Header('Cache-Control', 'private, no-store')
  @RequirePermission('sales:create')
  edit(@Req() request: AccountRequest, @Param('orgId', uuid) org: string, @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(customerEditSchema)) input: object) {
    return this.service.customerWrite(request, org, 'edit', id, null, input, requestId(request));
  }

  @Post(':id/archive')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  @RequirePermission('sales:create')
  archive(@Req() request: AccountRequest, @Param('orgId', uuid) org: string, @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(commercialVersionInputSchema)) input: object) {
    return this.service.customerWrite(request, org, 'archive', id, null, input, requestId(request));
  }

  @Post(':id/addresses')
  @Header('Cache-Control', 'private, no-store')
  @RequirePermission('sales:create')
  addAddress(@Req() request: AccountRequest, @Param('orgId', uuid) org: string, @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(customerAddressInputSchema)) input: object) {
    return this.service.customerWrite(request, org, 'add-address', id, null, input, requestId(request));
  }

  @Patch(':id/addresses/:address')
  @Header('Cache-Control', 'private, no-store')
  @RequirePermission('sales:create')
  editAddress(@Req() request: AccountRequest, @Param('orgId', uuid) org: string, @Param('id', uuid) id: string,
    @Param('address', uuid) address: string, @Body(new ZodValidationPipe(customerAddressEditSchema)) input: object) {
    return this.service.customerWrite(request, org, 'edit-address', id, address, input, requestId(request));
  }

  @Post(':id/addresses/:address/archive')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  @RequirePermission('sales:create')
  archiveAddress(@Req() request: AccountRequest, @Param('orgId', uuid) org: string, @Param('id', uuid) id: string,
    @Param('address', uuid) address: string, @Body(new ZodValidationPipe(commercialVersionInputSchema)) input: object) {
    return this.service.customerWrite(request, org, 'archive-address', id, address, input, requestId(request));
  }
}
