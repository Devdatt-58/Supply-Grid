import { domainEventSchema } from '@supplygrid/contracts';
import { dispatchJobEvent, observeJobEvent, readJobEvent, type Database, type Execution } from '@supplygrid/database';
import { JobError } from './worker-runtime';

const aggregateTypes = new Map([
  ['inventory.stock.changed.v1', 'inventory_balance'],
  ['procurement.purchase.changed.v1', 'purchase_order'],
  ['sales.order.changed.v1', 'sales_order'],
  ['sales.return.changed.v1', 'sales_return'],
  ['transfer.changed.v1', 'stock_transfer'],
]);

export async function loadEvent(db: Database, execution: Execution) {
  const input = domainEventSchema.safeParse(await readJobEvent(db, execution));
  if (!input.success || input.data.organizationId !== execution.organizationId ||
    aggregateTypes.get(input.data.eventType) !== input.data.aggregateType) throw new JobError('invalid_input');
  return input.data;
}

export function eventHandlers(db: Database) {
  return {
    async 'event.dispatch'(job: Execution) {
      await loadEvent(db, job);
      await dispatchJobEvent(db, job);
    },
    async 'event.audit'(job: Execution) {
      await loadEvent(db, job);
      await observeJobEvent(db, job);
    },
  };
}
