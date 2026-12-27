import { ForbiddenException, Injectable } from '@nestjs/common';
import { f04PermissionSchema, type F04Permission } from '@supplygrid/contracts';
import { readPermissionGrants, type TenantTransaction } from '@supplygrid/database';

@Injectable()
export class AuthorizationService {
  async effectivePermissions(scope: TenantTransaction): Promise<F04Permission[]> {
    const grants = await readPermissionGrants(scope);
    return [...new Set(grants.flatMap((grant) => {
      const permission = f04PermissionSchema.safeParse(grant.permission_key);
      return permission.success ? [permission.data] : [];
    }))].sort();
  }

  async require(scope: TenantTransaction | undefined, permission: F04Permission) {
    if (!scope || !f04PermissionSchema.safeParse(permission).success ||
      !(await this.effectivePermissions(scope)).includes(permission)) {
      throw new ForbiddenException();
    }
  }
}
