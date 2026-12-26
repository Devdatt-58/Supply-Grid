import { Injectable, NotFoundException } from '@nestjs/common';
import { withTenantTransaction, type TenantTransaction } from '@supplygrid/database';
import { DatabaseService } from '../database/database.service';

@Injectable()
export class TenantGuard {
  constructor(private readonly database: DatabaseService) {}

  // Authorize the work inside its own transaction. A request-time check alone
  // cannot protect a mutation after concurrent membership or ownership changes.
  async run<T>(id: string, sessionId: string, access: 'read' | 'write', work: (scope: TenantTransaction) => Promise<T>) {
    const result = await withTenantTransaction(this.database.db, id, sessionId, access, work);
    if (result === null) throw new NotFoundException();
    return result;
  }
}
