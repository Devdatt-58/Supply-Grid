import { Injectable } from '@nestjs/common';
import {
  inventoryAdjustmentSchema, inventoryBatchSchema, inventoryMovementSchema, inventoryOperationSchema, inventoryPageSchema,
  inventoryReconciliationSchema, inventoryReservationSchema, inventoryStockSchema, openingStockPreviewSchema,
  type InventoryQuery,
} from '@supplygrid/contracts';
import { inventoryErrorCode, readInventory, retryInventoryTransaction, writeInventory, type InventoryCommand, type InventoryView } from '@supplygrid/database';
import { PublicApiException } from '../../http/boundary';
import type { AccountRequest } from '../auth/account-session.guard';
import { TenantGuard } from '../organizations/tenant.guard';

const views = {
  balances: inventoryPageSchema(inventoryStockSchema), 'low-stock': inventoryPageSchema(inventoryStockSchema),
  batches: inventoryPageSchema(inventoryBatchSchema), expiring: inventoryPageSchema(inventoryBatchSchema),
  movements: inventoryPageSchema(inventoryMovementSchema), reservations: inventoryPageSchema(inventoryReservationSchema),
  adjustments: inventoryPageSchema(inventoryAdjustmentSchema), reconciliation: inventoryPageSchema(inventoryReconciliationSchema),
};

function mapError(error: unknown): never {
  switch (inventoryErrorCode(error)) {
    case 'SG403': throw new PublicApiException('FORBIDDEN', 'This inventory action requires current scoped approval authority.');
    case 'SG404': throw new PublicApiException('NOT_FOUND', 'This inventory resource is unavailable.');
    case 'SG004': throw new PublicApiException('IDEMPOTENCY_KEY_CONFLICT', 'This key was used with different inventory details.');
    case 'SG409': throw new PublicApiException('CONFLICT', 'The current stock or history prevents this change.');
    case 'SG410': throw new PublicApiException('EXPIRED_BATCH', 'Expired stock must remain quarantined.');
    case 'SG411': throw new PublicApiException('INSUFFICIENT_STOCK', 'There is insufficient eligible stock.');
    case 'SG412': throw new PublicApiException('VERSION_CONFLICT', 'This stock record changed. Refresh it before continuing.');
    case 'SG413': throw new PublicApiException('CATALOG_PREVIEW_STALE', 'This preview expired or was confirmed. Create a fresh preview.');
    case 'SG429': throw new PublicApiException('RATE_LIMITED', 'Finish or wait for an existing opening stock preview to expire.');
    case 'SG422':
    case '22003':
    case '22007':
    case '22008':
    case '22P02':
    case '23502':
    case '23514': throw new PublicApiException('DOMAIN_INPUT_ERROR', 'Check the stock quantity, unit, dates and batch metadata.');
    default: throw error;
  }
}

@Injectable()
export class InventoryService {
  constructor(private readonly tenant: TenantGuard) {}

  async read(session: AccountRequest['accountSession'], org: string, view: InventoryView, query: InventoryQuery) {
    if (!session) throw new PublicApiException('UNAUTHENTICATED', 'Sign in to continue.');
    try {
      return await this.tenant.run(org, session.current.session.id, 'read', async (scope) =>
        views[view].parse(await readInventory(scope, view, query)));
    } catch (error) { return mapError(error); }
  }

  async write(session: AccountRequest['accountSession'], org: string, command: InventoryCommand, input: object, key: string | null, request: string) {
    if (!session) throw new PublicApiException('UNAUTHENTICATED', 'Sign in to continue.');
    try {
      return await retryInventoryTransaction(() => this.tenant.run(org, session.current.session.id, 'write', async (scope) => {
        const value = await writeInventory(scope, command, input, key, request);
        return (command === 'preview' ? openingStockPreviewSchema : inventoryOperationSchema).parse(value);
      }));
    } catch (error) { return mapError(error); }
  }
}
