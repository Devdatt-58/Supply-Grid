import { BadRequestException, Body, Controller, Get, Header, Headers, HttpCode, Param, Patch, Post, Query, Req,
  StreamableFile, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  addVariantSchema, archiveProductSchema, barcodeSchema, changeVariantSchema, createProductSchema, creationIdempotencyKeySchema,
  csvLimits, editProductSchema, exportCatalogSchema, organizationIdSchema, organizationSettingsInputSchema, productDetailQuerySchema, productListQuerySchema, requestIdSchema,
  type AddVariant, type ArchiveProduct, type ChangeVariant, type CreateProduct, type EditProduct, type ProductListQuery,
} from '@supplygrid/contracts';
import { NativeResponse, ZodValidationPipe } from '../../http/boundary';
import { AccountSessionGuard, type AccountRequest } from '../auth/account-session.guard';
import { PermissionGuard, RequirePermission } from '../authorization/permission.guard';
import { ProductsService } from './products.service';

const uuid = new ZodValidationPipe(organizationIdSchema);
const requestId = (req: AccountRequest) => requestIdSchema.parse(req.res?.locals.requestId);
const requestKey = new ZodValidationPipe(creationIdempotencyKeySchema);
const previewCurrency = new ZodValidationPipe(organizationSettingsInputSchema.shape.currency.optional());

@Controller('organizations/:orgId')
@UseGuards(AccountSessionGuard, PermissionGuard)
export class ProductsController {
  constructor(private readonly products: ProductsService) {}

  @Get('products')
  @Header('Cache-Control', 'private, no-store')
  @RequirePermission('product:read')
  list(@Req() req: AccountRequest, @Param('orgId', uuid) org: string,
    @Query(new ZodValidationPipe(productListQuerySchema)) query: ProductListQuery) {
    return this.products.list(req.accountSession, org, query);
  }

  @Get('products/barcode/:code')
  @Header('Cache-Control', 'private, no-store')
  @RequirePermission('product:read')
  barcode(@Req() req: AccountRequest, @Param('orgId', uuid) org: string,
    @Param('code', new ZodValidationPipe(barcodeSchema)) code: string) {
    return this.products.read(req.accountSession, org, 'barcode', null, null, code);
  }

  @Get('products/:id')
  @Header('Cache-Control', 'private, no-store')
  @RequirePermission('product:read')
  detail(@Req() req: AccountRequest, @Param('orgId', uuid) org: string, @Param('id', uuid) id: string,
    @Query(new ZodValidationPipe(productDetailQuerySchema)) query: { after?: string }) {
    return this.products.read(req.accountSession, org, 'product', id, query.after ?? null, null);
  }

  @Get('variants/:id')
  @Header('Cache-Control', 'private, no-store')
  @RequirePermission('product:read')
  variant(@Req() req: AccountRequest, @Param('orgId', uuid) org: string, @Param('id', uuid) id: string) {
    return this.products.read(req.accountSession, org, 'variant', id, null, null);
  }

  @Post('products')
  @RequirePermission('product:write')
  create(@Req() req: AccountRequest, @Param('orgId', uuid) org: string, @Headers('idempotency-key') rawKey: unknown,
    @Body(new ZodValidationPipe(createProductSchema)) body: CreateProduct) {
    return this.products.write(req.accountSession, org, 'create', null, body, requestId(req), requestKey.transform(rawKey));
  }

  @Patch('products/:id')
  @RequirePermission('product:write')
  edit(@Req() req: AccountRequest, @Param('orgId', uuid) org: string, @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(editProductSchema)) body: EditProduct) {
    return this.products.write(req.accountSession, org, 'edit', id, body, requestId(req));
  }

  @Post('products/:id/archive')
  @HttpCode(200)
  @RequirePermission('product:write')
  archive(@Req() req: AccountRequest, @Param('orgId', uuid) org: string, @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(archiveProductSchema)) body: ArchiveProduct) {
    return this.products.write(req.accountSession, org, 'archive', id, body, requestId(req));
  }

  @Post('products/:id/variants')
  @RequirePermission('product:write')
  addVariant(@Req() req: AccountRequest, @Param('orgId', uuid) org: string, @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(addVariantSchema)) body: AddVariant) {
    return this.products.write(req.accountSession, org, 'variant-add', id, body, requestId(req));
  }

  @Patch('variants/:id')
  @RequirePermission('product:write')
  changeVariant(@Req() req: AccountRequest, @Param('orgId', uuid) org: string, @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(changeVariantSchema)) body: ChangeVariant) {
    return this.products.write(req.accountSession, org, 'variant-change', id, body, requestId(req));
  }

  @Post('imports')
  @HttpCode(200)
  @RequirePermission('product:import')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: csvLimits.bytes + 1, files: 1, fields: 2, fieldSize: 8192, parts: 4 } }))
  import(@Req() req: AccountRequest, @Param('orgId', uuid) org: string, @UploadedFile() file: { buffer: Buffer } | undefined,
    @Body() fields: Record<string, unknown>) {
    if (!file?.buffer || Object.keys(fields ?? {}).some((field) => field !== 'mapping' && field !== 'currency') ||
      (fields?.mapping !== undefined && typeof fields.mapping !== 'string')) throw new BadRequestException();
    const currency = previewCurrency.transform(fields?.currency);
    return this.products.preview(req.accountSession, org, file.buffer, fields?.mapping, requestId(req), currency);
  }

  @Get('imports/:id')
  @Header('Cache-Control', 'private, no-store')
  @RequirePermission('product:import')
  importPreview(@Req() req: AccountRequest, @Param('orgId', uuid) org: string, @Param('id', uuid) id: string) {
    return this.products.importState(req.accountSession, org, id, requestId(req), false);
  }

  @Post('imports/:id/confirm')
  @HttpCode(200)
  @RequirePermission('product:import')
  confirm(@Req() req: AccountRequest, @Param('orgId', uuid) org: string, @Param('id', uuid) id: string) {
    return this.products.importState(req.accountSession, org, id, requestId(req), true);
  }

  @Post('exports')
  @Header('Cache-Control', 'private, no-store')
  @HttpCode(200)
  @RequirePermission('product:export')
  @NativeResponse()
  async export(@Req() req: AccountRequest, @Param('orgId', uuid) org: string,
    @Body(new ZodValidationPipe(exportCatalogSchema)) body: { filters: ProductListQuery; includePurchasePrice: boolean }) {
    const bytes = await this.products.export(req.accountSession, org, body.filters, body.includePurchasePrice);
    return new StreamableFile(bytes, { type: 'text/csv; charset=utf-8', disposition: 'attachment; filename="supplygrid-catalog.csv"', length: bytes.length });
  }
}
