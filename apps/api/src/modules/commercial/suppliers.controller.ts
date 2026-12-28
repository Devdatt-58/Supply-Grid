import { Body, Controller, Get, Header, HttpCode, Param, Patch, Post, Query, Req, UseGuards } from '@nestjs/common';
import {
  commercialCursorSchema, commercialVersionInputSchema, organizationIdSchema, requestIdSchema, supplierEditSchema,
  supplierInputSchema, supplierMappingEditSchema, supplierMappingInputSchema, supplierQuerySchema,
} from '@supplygrid/contracts';
import { ZodValidationPipe } from '../../http/boundary';
import { AccountSessionGuard, type AccountRequest } from '../auth/account-session.guard';
import { PermissionGuard, RequirePermission } from '../authorization/permission.guard';
import { CommercialService } from './commercial.service';

const uuid = new ZodValidationPipe(organizationIdSchema);
const requestId = (request: AccountRequest) => requestIdSchema.parse(request.res?.locals.requestId);

@Controller('organizations/:orgId')
@UseGuards(AccountSessionGuard, PermissionGuard)
export class SuppliersController {
  constructor(private readonly service: CommercialService) {}

  @Get('suppliers')
  @Header('Cache-Control', 'private, no-store')
  @RequirePermission('supplier:read')
  list(@Req() request: AccountRequest, @Param('orgId', uuid) org: string,
    @Query(new ZodValidationPipe(supplierQuerySchema)) query: object) {
    return this.service.supplierReads(request, org, 'list', null, query);
  }

  @Get('suppliers/:id')
  @Header('Cache-Control', 'private, no-store')
  @RequirePermission('supplier:read')
  detail(@Req() request: AccountRequest, @Param('orgId', uuid) org: string, @Param('id', uuid) id: string) {
    return this.service.supplierReads(request, org, 'detail', id, {});
  }

  @Post('suppliers')
  @Header('Cache-Control', 'private, no-store')
  @RequirePermission('supplier:write')
  create(@Req() request: AccountRequest, @Param('orgId', uuid) org: string,
    @Body(new ZodValidationPipe(supplierInputSchema)) input: object) {
    return this.service.supplierWrites(request, org, 'create', null, input, requestId(request));
  }

  @Patch('suppliers/:id')
  @Header('Cache-Control', 'private, no-store')
  @RequirePermission('supplier:write')
  edit(@Req() request: AccountRequest, @Param('orgId', uuid) org: string, @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(supplierEditSchema)) input: object) {
    return this.service.supplierWrites(request, org, 'edit', id, input, requestId(request));
  }

  @Post('suppliers/:id/archive')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  @RequirePermission('supplier:write')
  archive(@Req() request: AccountRequest, @Param('orgId', uuid) org: string, @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(commercialVersionInputSchema)) input: object) {
    return this.service.supplierWrites(request, org, 'archive', id, input, requestId(request));
  }

  @Get('suppliers/:id/products')
  @Header('Cache-Control', 'private, no-store')
  @RequirePermission('supplier:read')
  products(@Req() request: AccountRequest, @Param('orgId', uuid) org: string, @Param('id', uuid) id: string,
    @Query(new ZodValidationPipe(commercialCursorSchema)) query: object) {
    return this.service.supplierReads(request, org, 'products', id, query);
  }

  @Post('suppliers/:id/products')
  @Header('Cache-Control', 'private, no-store')
  @RequirePermission('supplier:write')
  map(@Req() request: AccountRequest, @Param('orgId', uuid) org: string, @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(supplierMappingInputSchema)) input: object) {
    return this.service.supplierWrites(request, org, 'map', id, input, requestId(request));
  }

  @Patch('supplier-products/:id')
  @Header('Cache-Control', 'private, no-store')
  @RequirePermission('supplier:write')
  terms(@Req() request: AccountRequest, @Param('orgId', uuid) org: string, @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(supplierMappingEditSchema)) input: object) {
    return this.service.supplierWrites(request, org, 'terms', id, input, requestId(request));
  }

  @Get('suppliers/:id/prices')
  @Header('Cache-Control', 'private, no-store')
  @RequirePermission('purchase:cost:read')
  prices(@Req() request: AccountRequest, @Param('orgId', uuid) org: string, @Param('id', uuid) id: string,
    @Query(new ZodValidationPipe(commercialCursorSchema)) query: object) {
    return this.service.supplierReads(request, org, 'prices', id, query);
  }
}
