import { Body, Controller, Get, Header, Headers, HttpCode, Param, Patch, Post, Put, Query, Req, UseGuards } from '@nestjs/common';
import {
  creationIdempotencyKeySchema, organizationIdSchema, purchaseCommandSchema, purchaseCommandSchemas, purchaseDraftSchema,
  purchaseEditSchema, purchaseGrantInputSchema, purchaseQuerySchema, requestIdSchema, type PurchaseCommand,
} from '@supplygrid/contracts';
import { PublicApiException, ZodValidationPipe } from '../../http/boundary';
import { AccountSessionGuard, type AccountRequest } from '../auth/account-session.guard';
import { CommercialService } from './commercial.service';

const uuid = new ZodValidationPipe(organizationIdSchema);
const queryPipe = new ZodValidationPipe(purchaseQuerySchema);
const keyPipe = new ZodValidationPipe(creationIdempotencyKeySchema);
const requestId = (request: AccountRequest) => requestIdSchema.parse(request.res?.locals.requestId);

@Controller('organizations/:orgId')
@UseGuards(AccountSessionGuard)
export class ProcurementController {
  constructor(private readonly service: CommercialService) {}

  @Get('purchase-orders')
  @Header('Cache-Control', 'private, no-store')
  orders(@Req() request: AccountRequest, @Param('orgId', uuid) org: string, @Query(queryPipe) query: object) {
    return this.service.purchaseReads(request, org, 'orders', null, query);
  }

  @Get('purchase-orders/approvals')
  @Header('Cache-Control', 'private, no-store')
  approvals(@Req() request: AccountRequest, @Param('orgId', uuid) org: string, @Query(queryPipe) query: object) {
    return this.service.purchaseReads(request, org, 'approvals', null, query);
  }

  @Get('goods-receipts')
  @Header('Cache-Control', 'private, no-store')
  receipts(@Req() request: AccountRequest, @Param('orgId', uuid) org: string, @Query(queryPipe) query: object) {
    return this.service.purchaseReads(request, org, 'receipts', null, query);
  }

  @Get('goods-receipts/:id')
  @Header('Cache-Control', 'private, no-store')
  receipt(@Req() request: AccountRequest, @Param('orgId', uuid) org: string, @Param('id', uuid) id: string) {
    return this.service.purchaseReads(request, org, 'receipt', id, {});
  }

  @Get('purchase-returns')
  @Header('Cache-Control', 'private, no-store')
  returns(@Req() request: AccountRequest, @Param('orgId', uuid) org: string, @Query(queryPipe) query: object) {
    return this.service.purchaseReads(request, org, 'returns', null, query);
  }

  @Get('suppliers/:id/purchase-history')
  @Header('Cache-Control', 'private, no-store')
  supplierHistory(@Req() request: AccountRequest, @Param('orgId', uuid) org: string, @Param('id', uuid) id: string,
    @Query(queryPipe) query: object) {
    return this.service.purchaseReads(request, org, 'orders', null, { ...query, supplierId: id });
  }

  @Get('purchase-approval-grants')
  @Header('Cache-Control', 'private, no-store')
  grants(@Req() request: AccountRequest, @Param('orgId', uuid) org: string, @Query(queryPipe) query: object) {
    return this.service.purchaseReads(request, org, 'grants', null, query);
  }

  @Put('purchase-approval-grants')
  @Header('Cache-Control', 'private, no-store')
  delegate(@Req() request: AccountRequest, @Param('orgId', uuid) org: string,
    @Headers('idempotency-key') key: unknown, @Body(new ZodValidationPipe(purchaseGrantInputSchema)) input: object) {
    return this.service.purchaseWrites(request, org, 'delegate', null, input, keyPipe.transform(key), requestId(request));
  }

  @Get('purchase-orders/:id')
  @Header('Cache-Control', 'private, no-store')
  detail(@Req() request: AccountRequest, @Param('orgId', uuid) org: string, @Param('id', uuid) id: string) {
    return this.service.purchaseReads(request, org, 'detail', id, {});
  }

  @Get('purchase-orders/:id/:view')
  @Header('Cache-Control', 'private, no-store')
  orderHistory(@Req() request: AccountRequest, @Param('orgId', uuid) org: string, @Param('id', uuid) id: string,
    @Param('view') view: string, @Query(queryPipe) query: object) {
    if (view !== 'receipts' && view !== 'returns' && view !== 'timeline') {
      throw new PublicApiException('NOT_FOUND', 'This purchase order view is unavailable.');
    }
    return this.service.purchaseReads(request, org, view, id, query);
  }

  @Post('purchase-orders')
  @Header('Cache-Control', 'private, no-store')
  create(@Req() request: AccountRequest, @Param('orgId', uuid) org: string,
    @Headers('idempotency-key') key: unknown, @Body(new ZodValidationPipe(purchaseDraftSchema)) input: object) {
    return this.service.purchaseWrites(request, org, 'create', null, input, keyPipe.transform(key), requestId(request));
  }

  @Patch('purchase-orders/:id')
  @Header('Cache-Control', 'private, no-store')
  edit(@Req() request: AccountRequest, @Param('orgId', uuid) org: string, @Param('id', uuid) id: string,
    @Headers('idempotency-key') key: unknown, @Body(new ZodValidationPipe(purchaseEditSchema)) input: object) {
    return this.service.purchaseWrites(request, org, 'edit', id, input, keyPipe.transform(key), requestId(request));
  }

  @Post('purchase-orders/:id/:action')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  act(@Req() request: AccountRequest, @Param('orgId', uuid) org: string, @Param('id', uuid) id: string,
    @Param('action', new ZodValidationPipe(purchaseCommandSchema)) action: PurchaseCommand,
    @Headers('idempotency-key') key: unknown, @Body() body: unknown) {
    const input = new ZodValidationPipe(purchaseCommandSchemas[action]).transform(body);
    const command = action === 'receipts' ? 'receive' : action === 'inspection' ? 'inspect' : action === 'returns' ? 'return-request' : action;
    return this.service.purchaseWrites(request, org, command, id, input, keyPipe.transform(key), requestId(request));
  }
}
