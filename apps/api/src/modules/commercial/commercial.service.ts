import { Injectable } from '@nestjs/common';
import { readPurchasing, readSuppliers, writePurchasing, writeSupplier, type TenantTransaction } from '@supplygrid/database';
import {
  commercialReferenceSchema, purchaseDetailSchema, purchaseGrantPageSchema, purchasePageSchema, purchaseReturnPageSchema,
  purchaseTimelineSchema, receiptDetailSchema, receiptPageSchema, supplierMappingPageSchema, supplierPageSchema,
  supplierPricePageSchema, supplierSchema,
} from '@supplygrid/contracts';
import { PublicApiException } from '../../http/boundary';
import type { AccountRequest } from '../auth/account-session.guard';
import { TenantGuard } from '../organizations/tenant.guard';

@Injectable()
export class CommercialService {
  constructor(private readonly tenant: TenantGuard) {}

  async run<T>(request: AccountRequest, org: string, access: 'read' | 'write', work: (scope: TenantTransaction) => Promise<T>) {
    if (!request.accountSession) throw new PublicApiException('UNAUTHENTICATED', 'Sign in to continue.');
    try {
      return await this.tenant.run(org, request.accountSession.current.session.id, access, work);
    } catch (error) {
      const cause: unknown = error instanceof Error && error.cause ? error.cause : error;
      const code = cause && typeof cause === 'object' && 'code' in cause ? cause.code : undefined;
      switch (code) {
        case 'SG403': throw new PublicApiException('FORBIDDEN', 'This purchasing action is unavailable.');
        case 'SG404': throw new PublicApiException('NOT_FOUND', 'This purchasing record or reference is unavailable.');
        case 'SG412': throw new PublicApiException('VERSION_CONFLICT', 'This record changed. Load the latest version.');
        case 'SG004': throw new PublicApiException('IDEMPOTENCY_KEY_CONFLICT', 'This key was used for a different request.');
        case 'SG409':
        case '23505': throw new PublicApiException('CONFLICT', 'A duplicate or the current record state prevents this change.');
        case 'SG410': throw new PublicApiException('EXPIRED_BATCH', 'Check the expiry date for the accepted stock.');
        case 'SG411': throw new PublicApiException('INSUFFICIENT_STOCK', 'The receipt lot does not have enough stock in the requested condition.');
        case 'SG431': throw new PublicApiException('DUPLICATE_RECEIPT', 'A receipt already exists for this supplier document.');
        case 'SG432': throw new PublicApiException('PURCHASE_ORDER_OVER_RECEIPT', 'Received quantities exceed the order remainder.');
        case 'SG422':
        case '23503':
        case '23514':
        case '23502':
        case '22003':
        case '22007':
        case '22008':
        case '22P02': throw new PublicApiException('DOMAIN_INPUT_ERROR', 'Check the purchasing details and selected references.');
        default: throw error;
      }
    }
  }

  supplierReads(request: AccountRequest, org: string, action: 'list' | 'detail' | 'products' | 'prices', id: string | null, input: object) {
    const schema = { list: supplierPageSchema, detail: supplierSchema, products: supplierMappingPageSchema, prices: supplierPricePageSchema }[action];
    return this.run(request, org, 'read', async (scope) => schema.parse(await readSuppliers(scope, action, id, input)));
  }

  supplierWrites(request: AccountRequest, org: string, action: 'create' | 'edit' | 'archive' | 'map' | 'terms', id: string | null, input: object, requestId: string) {
    return this.run(request, org, 'write', async (scope) =>
      commercialReferenceSchema.parse(await writeSupplier(scope, action, id, input, requestId)));
  }

  purchaseReads(request: AccountRequest, org: string, view: keyof typeof purchaseReadSchemas, id: string | null, input: object) {
    return this.run(request, org, 'read', async (scope) => purchaseReadSchemas[view].parse(await readPurchasing(scope, view, id, input)));
  }

  purchaseWrites(request: AccountRequest, org: string, command: string, id: string | null, input: object, key: string, requestId: string) {
    return this.run(request, org, 'write', async (scope) =>
      commercialReferenceSchema.parse(await writePurchasing(scope, command, id, input, key, requestId)));
  }
}

const purchaseReadSchemas = {
  orders: purchasePageSchema, approvals: purchasePageSchema, detail: purchaseDetailSchema, receipts: receiptPageSchema,
  receipt: receiptDetailSchema, returns: purchaseReturnPageSchema, timeline: purchaseTimelineSchema, grants: purchaseGrantPageSchema,
};
