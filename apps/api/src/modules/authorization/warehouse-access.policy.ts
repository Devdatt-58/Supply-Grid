import { Injectable } from '@nestjs/common';
import { organizationIdSchema } from '@supplygrid/contracts';
import { readWarehouseGrantScopes, type TenantTransaction } from '@supplygrid/database';
import { allowsResource, type ScopedGrant } from './resource-policy';

@Injectable()
export class WarehouseAccessPolicy {
  /** The domain caller supplies warehouse IDs resolved from stored resources in this transaction. */
  async allows(scope: TenantTransaction, userId: string, permission: string,
    activePermissions: ReadonlySet<string>, locations: readonly string[]) {
    if (!userId || !activePermissions.has(permission) || !locations.length || locations.length > 50 ||
        locations.some((id) => !organizationIdSchema.safeParse(id).success)) return false;
    const { organizationId, membershipId } = scope.context;
    const ids = [...new Set(locations.map((id) => id.toLowerCase()))];
    const rows = await readWarehouseGrantScopes(scope, permission, ids);
    const grants: ScopedGrant[] = rows.map((row) => ({
      organizationId, membershipId, assignmentId: row.role_id, permission,
      scope: row.all_locations ? { kind: 'all-warehouses' } : { kind: 'warehouses', warehouseIds: row.warehouse_ids },
    }));
    return allowsResource({ organizationId, membershipId, userId, active: true, grants },
      permission, { organizationId, scope: { kind: 'warehouses', warehouseIds: ids } }, activePermissions);
  }
}
