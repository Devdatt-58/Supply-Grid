import { Body, Controller, Get, Param, Patch, Post, Query, Req, UseGuards } from '@nestjs/common';
import {
  catalogListQuerySchema, createBrandSchema, createCategorySchema, createUnitSchema,
  editBrandSchema, editCategorySchema, editUnitSchema, organizationIdSchema, requestIdSchema,
  type CatalogListQuery, type CatalogCreate, type CatalogEdit,
} from '@supplygrid/contracts';
import { ZodValidationPipe } from '../../http/boundary';
import { AccountSessionGuard, type AccountRequest } from '../auth/account-session.guard';
import { PermissionGuard, RequirePermission } from '../authorization/permission.guard';
import { CatalogService } from './catalog.service';

const uuid = new ZodValidationPipe(organizationIdSchema);
const listQuery = new ZodValidationPipe(catalogListQuerySchema);
const requestId = (req: AccountRequest) => requestIdSchema.parse(req.res?.locals.requestId);

@Controller('organizations/:orgId')
@UseGuards(AccountSessionGuard, PermissionGuard)
export class CatalogController {
  constructor(private readonly catalog: CatalogService) {}

  @Get('units')
  @RequirePermission('product:read')
  units(@Req() req: AccountRequest, @Param('orgId', uuid) org: string, @Query(listQuery) query: CatalogListQuery) {
    return this.catalog.list(req.accountSession, org, 'units', query);
  }

  @Get('categories')
  @RequirePermission('product:read')
  categories(@Req() req: AccountRequest, @Param('orgId', uuid) org: string, @Query(listQuery) query: CatalogListQuery) {
    return this.catalog.list(req.accountSession, org, 'categories', query);
  }

  @Get('brands')
  @RequirePermission('product:read')
  brands(@Req() req: AccountRequest, @Param('orgId', uuid) org: string, @Query(listQuery) query: CatalogListQuery) {
    return this.catalog.list(req.accountSession, org, 'brands', query);
  }

  @Post('units')
  @RequirePermission('product:write')
  createUnit(@Req() req: AccountRequest, @Param('orgId', uuid) org: string,
    @Body(new ZodValidationPipe(createUnitSchema)) body: CatalogCreate) {
    return this.catalog.write(req.accountSession, org, 'units', body, requestId(req));
  }

  @Post('categories')
  @RequirePermission('product:write')
  createCategory(@Req() req: AccountRequest, @Param('orgId', uuid) org: string,
    @Body(new ZodValidationPipe(createCategorySchema)) body: CatalogCreate) {
    return this.catalog.write(req.accountSession, org, 'categories', body, requestId(req));
  }

  @Post('brands')
  @RequirePermission('product:write')
  createBrand(@Req() req: AccountRequest, @Param('orgId', uuid) org: string,
    @Body(new ZodValidationPipe(createBrandSchema)) body: CatalogCreate) {
    return this.catalog.write(req.accountSession, org, 'brands', body, requestId(req));
  }

  @Patch('units/:id')
  @RequirePermission('product:write')
  editUnit(@Req() req: AccountRequest, @Param('orgId', uuid) org: string, @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(editUnitSchema)) body: CatalogEdit) {
    return this.catalog.write(req.accountSession, org, 'units', body, requestId(req), id);
  }

  @Patch('categories/:id')
  @RequirePermission('product:write')
  editCategory(@Req() req: AccountRequest, @Param('orgId', uuid) org: string, @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(editCategorySchema)) body: CatalogEdit) {
    return this.catalog.write(req.accountSession, org, 'categories', body, requestId(req), id);
  }

  @Patch('brands/:id')
  @RequirePermission('product:write')
  editBrand(@Req() req: AccountRequest, @Param('orgId', uuid) org: string, @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(editBrandSchema)) body: CatalogEdit) {
    return this.catalog.write(req.accountSession, org, 'brands', body, requestId(req), id);
  }
}
