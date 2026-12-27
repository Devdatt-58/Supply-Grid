import { ForbiddenException, Injectable } from '@nestjs/common';
import { permissionSchema, type Permission } from '@supplygrid/contracts';
import { readPermissionGrants, type TenantTransaction } from '@supplygrid/database';

@Injectable()
export class AuthorizationService {
  async effectivePermissions(scope: TenantTransaction): Promise<Permission[]> {
    const grants = await readPermissionGrants(scope);
    return [...new Set(grants.flatMap((grant) => {
      const permission = permissionSchema.safeParse(grant.permission_key);
      return permission.success ? [permission.data] : [];
    }))].sort();
  }

  async require(scope: TenantTransaction | undefined, permission: Permission) {
    if (!scope || !permissionSchema.safeParse(permission).success ||
      !(await this.effectivePermissions(scope)).includes(permission)) {
      throw new ForbiddenException();
    }
  }
}
