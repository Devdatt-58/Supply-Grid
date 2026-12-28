import {
  BadRequestException, Body, Controller, Get, Header, Headers, HttpCode, Param, Post, Put, Query, Req,
  UploadedFile, UseGuards, UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  creationIdempotencyKeySchema, inventoryAdjustmentRequestSchema, inventoryApprovalGrantSchema, inventoryDecisionSchema,
  inventoryPolicySchema, inventoryQuerySchema, openingStockConfirmSchema, openingStockCsvFields, openingStockCsvLimits,
  openingStockCsvLineSchema, openingStockCsvMappingSchema, openingStockCsvSourceSchema, openingStockSchema,
  organizationIdSchema, requestIdSchema, type InventoryAdjustmentRequest, type InventoryApprovalGrant,
  type InventoryDecision, type InventoryPolicy, type InventoryQuery, type OpeningStock,
} from '@supplygrid/contracts';
import { PublicApiException, ZodValidationPipe } from '../../http/boundary';
import { AccountSessionGuard, type AccountRequest } from '../auth/account-session.guard';
import { PermissionGuard, RequirePermission } from '../authorization/permission.guard';
import { parseCatalogCsv } from '../catalog/catalog-csv';
import { InventoryService } from './inventory.service';

const uuid = new ZodValidationPipe(organizationIdSchema);
const key = new ZodValidationPipe(creationIdempotencyKeySchema);
const query = new ZodValidationPipe(inventoryQuerySchema);
const csvSource = new ZodValidationPipe(openingStockCsvSourceSchema);
const requestId = (req: AccountRequest) => requestIdSchema.parse(req.res?.locals.requestId);
const readViews = ['balances', 'low-stock', 'batches', 'expiring', 'movements', 'reservations', 'adjustments', 'reconciliation'] as const;
type View = typeof readViews[number];

@Controller('organizations/:orgId')
@UseGuards(AccountSessionGuard)
export class InventoryController {
  constructor(private readonly inventory: InventoryService) {}

  @Get('inventory/variants/:id')
  @Header('Cache-Control', 'private, no-store')
  detail(@Req() req: AccountRequest, @Param('orgId', uuid) org: string, @Param('id', uuid) variantId: string,
    @Query(query) filters: InventoryQuery) {
    return this.inventory.read(req.accountSession, org, 'balances', { ...filters, variantId });
  }

  @Get('warehouses/:id/inventory')
  @Header('Cache-Control', 'private, no-store')
  warehouse(@Req() req: AccountRequest, @Param('orgId', uuid) org: string, @Param('id', uuid) warehouseId: string,
    @Query(query) filters: InventoryQuery) {
    return this.inventory.read(req.accountSession, org, 'balances', { ...filters, warehouseId });
  }

  @Get(readViews.map((view) => `inventory/${view}`))
  @Header('Cache-Control', 'private, no-store')
  list(@Req() req: AccountRequest, @Param('orgId', uuid) org: string, @Query(query) filters: InventoryQuery) {
    const view = req.path.split('/').filter(Boolean).at(-1) as View;
    if (!readViews.includes(view)) throw new BadRequestException();
    return this.inventory.read(req.accountSession, org, view, filters);
  }

  @Post('inventory/opening-stock')
  @UseGuards(PermissionGuard)
  @RequirePermission('inventory:adjust')
  opening(@Req() req: AccountRequest, @Param('orgId', uuid) org: string, @Headers('idempotency-key') requestKey: unknown,
    @Body(new ZodValidationPipe(openingStockSchema)) body: OpeningStock) {
    const { line, ...receipt } = body;
    return this.inventory.write(req.accountSession, org, 'opening', { ...receipt, lines: [line] }, key.transform(requestKey), requestId(req));
  }

  @Post('inventory/opening-stock/imports')
  @HttpCode(200)
  @UseGuards(PermissionGuard)
  @RequirePermission('inventory:adjust')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: openingStockCsvLimits.bytes + 1, files: 1, fields: 5, fieldSize: 2048, parts: 7 } }))
  preview(@Req() req: AccountRequest, @Param('orgId', uuid) org: string, @UploadedFile() file: { buffer: Buffer } | undefined,
    @Body() fields: Record<string, unknown>) {
    const { mapping, ...sourceFields } = fields;
    if (!file?.buffer || (mapping !== undefined && typeof mapping !== 'string')) throw new BadRequestException();
    const { headers, data } = parseCatalogCsv(file.buffer, openingStockCsvLimits);
    if (mapping === undefined && Object.keys(sourceFields).length === 0) return { headers, records: data.length };
    if (typeof mapping !== 'string') throw new BadRequestException();
    const source = csvSource.transform(sourceFields);
    let decoded: unknown;
    try { decoded = JSON.parse(mapping); } catch { throw new BadRequestException(); }
    const selection = openingStockCsvMappingSchema.safeParse(decoded);
    if (!selection.success) throw new BadRequestException();
    const map = selection.data;
    const columns = Object.values(map);
    if (columns.some((column) => column >= headers.length) || new Set(columns).size !== columns.length ||
        map.sku === undefined || map.basis === undefined || map.accepted === undefined) {
      throw new PublicApiException('VALIDATION_ERROR', 'Map SKU, quantity basis and accepted quantity using distinct columns.');
    }
    const lines = data.map((row, index) => {
      const value = Object.fromEntries(openingStockCsvFields.flatMap((field) => {
        const column = map[field];
        const fieldValue = column === undefined ? '' : row[column]?.trim();
        return fieldValue ? [[field, fieldValue]] : [];
      }));
      const rowInput = openingStockCsvLineSchema.safeParse({ quarantined: '0', ...value, warehouseId: source.warehouseId,
        ...(value.unitCost && { currency: source.currency }) });
      if (!rowInput.success) {
        throw new PublicApiException('DOMAIN_INPUT_ERROR', `Check mapped values on CSV record ${index + 2}.`);
      }
      return rowInput.data;
    });
    return this.inventory.write(req.accountSession, org, 'preview', { ...source, lines }, null, requestId(req));
  }

  @Post('inventory/opening-stock/imports/:id/confirm')
  @HttpCode(200)
  @UseGuards(PermissionGuard)
  @RequirePermission('inventory:adjust')
  confirm(@Req() req: AccountRequest, @Param('orgId', uuid) org: string, @Param('id', uuid) previewId: string,
    @Headers('idempotency-key') requestKey: unknown, @Body(new ZodValidationPipe(openingStockConfirmSchema)) body: { confirmed: true }) {
    return this.inventory.write(req.accountSession, org, 'confirm', { ...body, previewId }, key.transform(requestKey), requestId(req));
  }

  @Post(['inventory/adjustments', 'inventory/reconciliations'])
  @UseGuards(PermissionGuard)
  @RequirePermission('inventory:adjust:request')
  request(@Req() req: AccountRequest, @Param('orgId', uuid) org: string, @Headers('idempotency-key') requestKey: unknown,
    @Body(new ZodValidationPipe(inventoryAdjustmentRequestSchema)) body: InventoryAdjustmentRequest) {
    if (req.path.endsWith('/reconciliations') && body.kind !== 'count') throw new BadRequestException();
    return this.inventory.write(req.accountSession, org, 'request', body, key.transform(requestKey), requestId(req));
  }

  @Post(['inventory/adjustments/:id/approve', 'inventory/adjustments/:id/reject'])
  @HttpCode(200)
  @UseGuards(PermissionGuard)
  @RequirePermission('inventory:adjust:approve')
  decide(@Req() req: AccountRequest, @Param('orgId', uuid) org: string, @Param('id', uuid) adjustmentId: string,
    @Headers('idempotency-key') requestKey: unknown, @Body(new ZodValidationPipe(inventoryDecisionSchema)) body: InventoryDecision) {
    return this.inventory.write(req.accountSession, org, req.path.endsWith('/approve') ? 'approve' : 'reject',
      { ...body, adjustmentId }, key.transform(requestKey), requestId(req));
  }

  @Put('inventory/policies')
  @UseGuards(PermissionGuard)
  @RequirePermission('inventory:adjust')
  policy(@Req() req: AccountRequest, @Param('orgId', uuid) org: string, @Headers('idempotency-key') requestKey: unknown,
    @Body(new ZodValidationPipe(inventoryPolicySchema)) body: InventoryPolicy) {
    return this.inventory.write(req.accountSession, org, 'policy', body, key.transform(requestKey), requestId(req));
  }

  @Put('inventory/approval-grants')
  @UseGuards(PermissionGuard)
  @RequirePermission('inventory:adjust')
  delegate(@Req() req: AccountRequest, @Param('orgId', uuid) org: string, @Headers('idempotency-key') requestKey: unknown,
    @Body(new ZodValidationPipe(inventoryApprovalGrantSchema)) body: InventoryApprovalGrant) {
    return this.inventory.write(req.accountSession, org, 'delegate', body, key.transform(requestKey), requestId(req));
  }
}
