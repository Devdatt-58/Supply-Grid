import { Body, Controller, Get, Header, Headers, HttpCode, Param, Post, Put, Query, Req, UseGuards } from '@nestjs/common';
import {
  commercialCursorSchema, creationIdempotencyKeySchema, organizationIdSchema, requestIdSchema, transferCommandSchema,
  transferCommandSchemas, transferGrantInputSchema, transferQuerySchema, transferReceiptInputSchema, transferRequestSchema, type TransferCommand,
} from '@supplygrid/contracts';
import { ZodValidationPipe } from '../../http/boundary';
import { AccountSessionGuard, type AccountRequest } from '../auth/account-session.guard';
import { CommercialService } from './commercial.service';

const uuid = new ZodValidationPipe(organizationIdSchema);
const keyPipe = new ZodValidationPipe(creationIdempotencyKeySchema);
const cursor = new ZodValidationPipe(commercialCursorSchema);
const requestId = (request: AccountRequest) => requestIdSchema.parse(request.res?.locals.requestId);

@Controller('organizations/:orgId')
@UseGuards(AccountSessionGuard)
export class TransfersController {
  constructor(private readonly service: CommercialService) {}

  @Get('transfers')
  @Header('Cache-Control', 'private, no-store')
  list(@Req() request: AccountRequest, @Param('orgId', uuid) org: string,
    @Query(new ZodValidationPipe(transferQuerySchema)) filter: object) {
    return this.service.transfers(request, org, 'list', null, filter);
  }

  @Get('transfers/:id')
  @Header('Cache-Control', 'private, no-store')
  detail(@Req() request: AccountRequest, @Param('orgId', uuid) org: string, @Param('id', uuid) id: string) {
    return this.service.transfers(request, org, 'detail', id, {});
  }

  @Get('transfers/:id/timeline')
  @Header('Cache-Control', 'private, no-store')
  timeline(@Req() request: AccountRequest, @Param('orgId', uuid) org: string, @Param('id', uuid) id: string) {
    return this.service.transfers(request, org, 'timeline', id, {});
  }

  @Get('transfers/:id/receipts')
  @Header('Cache-Control', 'private, no-store')
  receipts(@Req() request: AccountRequest, @Param('orgId', uuid) org: string, @Param('id', uuid) id: string,
    @Query(cursor) filter: object) {
    return this.service.transfers(request, org, 'receipts', id, filter);
  }

  @Get('transfer-approval-grants')
  @Header('Cache-Control', 'private, no-store')
  grants(@Req() request: AccountRequest, @Param('orgId', uuid) org: string, @Query(cursor) filter: object) {
    return this.service.transfers(request, org, 'grants', null, filter);
  }

  @Put('transfer-approval-grants')
  @Header('Cache-Control', 'private, no-store')
  grant(@Req() request: AccountRequest, @Param('orgId', uuid) org: string,
    @Headers('idempotency-key') key: unknown, @Body(new ZodValidationPipe(transferGrantInputSchema)) input: object) {
    return this.service.transferGrant(request, org, input, keyPipe.transform(key), requestId(request));
  }

  @Post('transfers')
  @Header('Cache-Control', 'private, no-store')
  create(@Req() request: AccountRequest, @Param('orgId', uuid) org: string,
    @Headers('idempotency-key') key: unknown, @Body(new ZodValidationPipe(transferRequestSchema)) input: object) {
    return this.service.transferCreate(request, org, input, keyPipe.transform(key), requestId(request));
  }

  @Post('transfers/:id/receipts')
  @Header('Cache-Control', 'private, no-store')
  receive(@Req() request: AccountRequest, @Param('orgId', uuid) org: string, @Param('id', uuid) id: string,
    @Headers('idempotency-key') key: unknown, @Body(new ZodValidationPipe(transferReceiptInputSchema)) input: object) {
    return this.service.transferWork(request, org, 'receipts', id, input, keyPipe.transform(key), requestId(request));
  }

  @Post('transfers/:id/:command')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  work(@Req() request: AccountRequest, @Param('orgId', uuid) org: string, @Param('id', uuid) id: string,
    @Param('command', new ZodValidationPipe(transferCommandSchema)) command: TransferCommand,
    @Headers('idempotency-key') key: unknown, @Body() body: unknown) {
    const input = new ZodValidationPipe(transferCommandSchemas[command]).transform(body);
    return this.service.transferWork(request, org, command, id, input, keyPipe.transform(key), requestId(request));
  }
}
