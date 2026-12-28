import { Body, Controller, Get, Header, Headers, HttpCode, Param, Patch, Post, Put, Query, Req, UseGuards } from '@nestjs/common';
import {
  archiveWarehouseSchema, createWarehouseSchema, creationIdempotencyKeySchema, editWarehouseSchema, memberWarehousesSchema,
  organizationIdSchema, requestIdSchema, warehouseQuerySchema, warehouseStaffQuerySchema,
  type CreateWarehouse, type EditWarehouse, type MemberWarehouses, type WarehouseQuery, type WarehouseStaffQuery,
} from '@supplygrid/contracts';
import { ZodValidationPipe } from '../../http/boundary';
import { AccountSessionGuard, type AccountRequest } from '../auth/account-session.guard';
import { PermissionGuard, RequirePermission } from '../authorization/permission.guard';
import { WarehousesService } from './warehouses.service';

const uuid = new ZodValidationPipe(organizationIdSchema);
const requestId = (req: AccountRequest) => requestIdSchema.parse(req.res?.locals.requestId);
const requestKey = new ZodValidationPipe(creationIdempotencyKeySchema);

@Controller('organizations/:orgId')
@UseGuards(AccountSessionGuard, PermissionGuard)
export class WarehousesController {
  constructor(private readonly warehouses: WarehousesService) {}

  @Get('warehouses')
  @Header('Cache-Control', 'private, no-store')
  @RequirePermission('warehouse:read')
  list(@Req() req: AccountRequest, @Param('orgId', uuid) org: string,
    @Query(new ZodValidationPipe(warehouseQuerySchema)) query: WarehouseQuery) {
    return this.warehouses.list(req.accountSession, org, query);
  }

  @Post('warehouses')
  @RequirePermission('warehouse:write')
  create(@Req() req: AccountRequest, @Param('orgId', uuid) org: string, @Headers('idempotency-key') key: unknown,
    @Body(new ZodValidationPipe(createWarehouseSchema)) body: CreateWarehouse) {
    return this.warehouses.create(req.accountSession, org, requestKey.transform(key), requestId(req), body);
  }

  @Get('warehouses/:id')
  @Header('Cache-Control', 'private, no-store')
  @RequirePermission('warehouse:read')
  detail(@Req() req: AccountRequest, @Param('orgId', uuid) org: string, @Param('id', uuid) id: string) {
    return this.warehouses.detail(req.accountSession, org, id);
  }

  @Patch('warehouses/:id')
  @RequirePermission('warehouse:write')
  edit(@Req() req: AccountRequest, @Param('orgId', uuid) org: string, @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(editWarehouseSchema)) body: EditWarehouse) {
    return this.warehouses.edit(req.accountSession, org, id, requestId(req), body);
  }

  @Post('warehouses/:id/archive')
  @HttpCode(200)
  @RequirePermission('warehouse:archive')
  archive(@Req() req: AccountRequest, @Param('orgId', uuid) org: string, @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(archiveWarehouseSchema)) body: { version: number }) {
    return this.warehouses.archive(req.accountSession, org, id, requestId(req), body.version);
  }

  @Get('warehouses/:id/staff')
  @Header('Cache-Control', 'private, no-store')
  @RequirePermission('warehouse:staff:manage')
  staff(@Req() req: AccountRequest, @Param('orgId', uuid) org: string, @Param('id', uuid) id: string,
    @Query(new ZodValidationPipe(warehouseStaffQuerySchema)) query: WarehouseStaffQuery) {
    return this.warehouses.staff(req.accountSession, org, id, query);
  }

  @Get('members/:id/warehouses')
  @Header('Cache-Control', 'private, no-store')
  @RequirePermission('warehouse:staff:manage')
  memberLocations(@Req() req: AccountRequest, @Param('orgId', uuid) org: string, @Param('id', uuid) member: string) {
    return this.warehouses.memberLocations(req.accountSession, org, member);
  }

  @Put('members/:id/warehouses')
  @RequirePermission('warehouse:staff:manage')
  replaceLocations(@Req() req: AccountRequest, @Param('orgId', uuid) org: string, @Param('id', uuid) member: string,
    @Body(new ZodValidationPipe(memberWarehousesSchema)) body: MemberWarehouses) {
    return this.warehouses.replaceLocations(req.accountSession, org, member, body, requestId(req));
  }
}
