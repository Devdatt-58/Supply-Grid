import { Body, Controller, Get, Header, Headers, HttpCode, Param, Patch, Post, Put, Query, Req, UseGuards } from '@nestjs/common';
import {
  commercialCursorSchema, creationIdempotencyKeySchema, organizationIdSchema, requestIdSchema, salesCommandSchema, salesCommandSchemas,
  salesDraftSchema, salesEditSchema, salesQuerySchema, salesReturnCommandSchema, salesReturnCommandSchemas,
  salesReturnGrantInputSchema, salesReturnQuerySchema, salesReturnRequestSchema, type SalesCommand, type SalesReturnCommand,
} from '@supplygrid/contracts';
import { ZodValidationPipe } from '../../http/boundary';
import { AccountSessionGuard, type AccountRequest } from '../auth/account-session.guard';
import { CommercialService } from './commercial.service';

const uuid = new ZodValidationPipe(organizationIdSchema);
const keyPipe = new ZodValidationPipe(creationIdempotencyKeySchema);
const queryPipe = new ZodValidationPipe(salesQuerySchema);
const requestId = (request: AccountRequest) => requestIdSchema.parse(request.res?.locals.requestId);

@Controller('organizations/:orgId')
@UseGuards(AccountSessionGuard)
export class SalesController {
  constructor(private readonly service: CommercialService) {}

  @Get('sales-orders')
  @Header('Cache-Control', 'private, no-store')
  list(@Req() request: AccountRequest, @Param('orgId', uuid) org: string, @Query(queryPipe) filter: object) {
    return this.service.salesReads(request, org, 'list', null, filter);
  }

  @Get('sales-orders/:id')
  @Header('Cache-Control', 'private, no-store')
  detail(@Req() request: AccountRequest, @Param('orgId', uuid) org: string, @Param('id', uuid) id: string) {
    return this.service.salesReads(request, org, 'detail', id, {});
  }

  @Get('sales-orders/:id/timeline')
  @Header('Cache-Control', 'private, no-store')
  timeline(@Req() request: AccountRequest, @Param('orgId', uuid) org: string, @Param('id', uuid) id: string) {
    return this.service.salesReads(request, org, 'timeline', id, {});
  }

  @Get('customers/:id/orders')
  @Header('Cache-Control', 'private, no-store')
  customerOrders(@Req() request: AccountRequest, @Param('orgId', uuid) org: string, @Param('id', uuid) id: string,
    @Query(queryPipe) filter: object) {
    return this.service.salesReads(request, org, 'customer', id, filter);
  }

  @Post('sales-orders')
  @Header('Cache-Control', 'private, no-store')
  create(@Req() request: AccountRequest, @Param('orgId', uuid) org: string,
    @Headers('idempotency-key') key: unknown, @Body(new ZodValidationPipe(salesDraftSchema)) input: object) {
    return this.service.salesDraft(request, org, null, input, keyPipe.transform(key), requestId(request));
  }

  @Patch('sales-orders/:id')
  @Header('Cache-Control', 'private, no-store')
  edit(@Req() request: AccountRequest, @Param('orgId', uuid) org: string, @Param('id', uuid) id: string,
    @Headers('idempotency-key') key: unknown, @Body(new ZodValidationPipe(salesEditSchema)) input: object) {
    return this.service.salesDraft(request, org, id, input, keyPipe.transform(key), requestId(request));
  }

  @Get('sales-returns')
  @Header('Cache-Control', 'private, no-store')
  returnList(@Req() request: AccountRequest, @Param('orgId', uuid) org: string,
    @Query(new ZodValidationPipe(salesReturnQuerySchema)) filter: object) {
    return this.service.salesReturns(request, org, 'list', null, filter);
  }

  @Get('sales-returns/:id')
  @Header('Cache-Control', 'private, no-store')
  returnDetail(@Req() request: AccountRequest, @Param('orgId', uuid) org: string, @Param('id', uuid) id: string) {
    return this.service.salesReturns(request, org, 'detail', id, {});
  }

  @Get('sales-return-approval-grants')
  @Header('Cache-Control', 'private, no-store')
  returnGrants(@Req() request: AccountRequest, @Param('orgId', uuid) org: string,
    @Query(new ZodValidationPipe(commercialCursorSchema)) filter: object) {
    return this.service.salesReturns(request, org, 'grants', null, filter);
  }

  @Put('sales-return-approval-grants')
  @Header('Cache-Control', 'private, no-store')
  returnDelegate(@Req() request: AccountRequest, @Param('orgId', uuid) org: string,
    @Headers('idempotency-key') key: unknown, @Body(new ZodValidationPipe(salesReturnGrantInputSchema)) input: object) {
    return this.service.salesReturnGrant(request, org, input, keyPipe.transform(key), requestId(request));
  }

  @Get('sales-orders/:id/returns')
  @Header('Cache-Control', 'private, no-store')
  orderReturns(@Req() request: AccountRequest, @Param('orgId', uuid) org: string, @Param('id', uuid) id: string,
    @Query(new ZodValidationPipe(salesReturnQuerySchema)) filter: object) {
    return this.service.salesReturns(request, org, 'orders', id, filter);
  }

  @Post('sales-orders/:id/returns')
  @Header('Cache-Control', 'private, no-store')
  returnRequest(@Req() request: AccountRequest, @Param('orgId', uuid) org: string, @Param('id', uuid) id: string,
    @Headers('idempotency-key') key: unknown, @Body(new ZodValidationPipe(salesReturnRequestSchema)) input: object) {
    return this.service.salesReturnWrite(request, org, 'request', id, null, input, keyPipe.transform(key), requestId(request));
  }

  @Post('sales-orders/:id/returns/:returnId/:command')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  returnCommand(@Req() request: AccountRequest, @Param('orgId', uuid) org: string, @Param('id', uuid) id: string,
    @Param('returnId', uuid) returnId: string,
    @Param('command', new ZodValidationPipe(salesReturnCommandSchema)) command: SalesReturnCommand,
    @Headers('idempotency-key') key: unknown, @Body() body: unknown) {
    const input = new ZodValidationPipe(salesReturnCommandSchemas[command]).transform(body);
    return this.service.salesReturnWrite(request, org, command, id, returnId, input, keyPipe.transform(key), requestId(request));
  }

  @Post('sales-orders/:id/:command')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  work(@Req() request: AccountRequest, @Param('orgId', uuid) org: string, @Param('id', uuid) id: string,
    @Param('command', new ZodValidationPipe(salesCommandSchema)) command: SalesCommand,
    @Headers('idempotency-key') key: unknown, @Body() body: unknown) {
    const input = new ZodValidationPipe(salesCommandSchemas[command]).transform(body);
    return this.service.salesWork(request, org, command, id, input, keyPipe.transform(key), requestId(request));
  }
}
