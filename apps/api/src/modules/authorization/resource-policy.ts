/** Future repositories resolve assignment and resource scopes from tenant-owned data inside the operation transaction. */
export type ResourceScope =
  | Readonly<{ kind: 'tenant' }>
  | Readonly<{ kind: 'warehouses'; warehouseIds: readonly string[] }>;
export type GrantScope =
  | ResourceScope
  | Readonly<{ kind: 'all-warehouses' }>;

export type ScopedGrant = Readonly<{
  organizationId: string;
  membershipId: string;
  assignmentId: string;
  permission: string;
  scope: GrantScope;
}>;

export type PolicyActor = Readonly<{
  organizationId: string;
  membershipId: string;
  userId: string;
  active: boolean;
  grants: readonly ScopedGrant[];
}>;

type Resource = Readonly<{ organizationId: string; scope: ResourceScope }>;

export function coversResource(scope: GrantScope | undefined, resource: ResourceScope | undefined) {
  if (!scope || !resource) return false;
  if (resource.kind === 'tenant') return scope.kind === 'tenant';
  if (resource.kind !== 'warehouses' || !Array.isArray(resource.warehouseIds) ||
    !resource.warehouseIds.length || resource.warehouseIds.some((id) => typeof id !== 'string' || !id)) return false;
  if (scope.kind === 'all-warehouses') return true;
  return scope.kind === 'warehouses' && Array.isArray(scope.warehouseIds) &&
    resource.warehouseIds.every((id) => scope.warehouseIds.includes(id));
}

function matchingGrants(actor: PolicyActor | undefined, permission: string, resource: Resource | undefined,
  activePermissions: ReadonlySet<string>) {
  if (!actor?.active || !actor.membershipId || !actor.userId || !actor.organizationId || !resource ||
    actor.organizationId !== resource.organizationId || !activePermissions.has(permission)) return [];
  return actor.grants.filter((grant) => grant.permission === permission && grant.assignmentId &&
    grant.organizationId === actor.organizationId && grant.membershipId === actor.membershipId &&
    coversResource(grant.scope, resource.scope));
}

export function allowsResource(actor: PolicyActor | undefined, permission: string, resource: Resource | undefined,
  activePermissions: ReadonlySet<string>) {
  return matchingGrants(actor, permission, resource, activePermissions).length > 0;
}

export type ApprovalGrant = Readonly<{
  organizationId: string;
  membershipId: string;
  assignmentId: string;
  permission: string;
  scope: GrantScope;
  currency: string;
  maximum: string;
  active: boolean;
}>;

type ApprovalRequest = Resource & Readonly<{
  requesterUserId: string;
  currency: string;
  amount: string;
}>;

function minorUnits(value: string, digits: number) {
  if (!/^(0|[1-9]\d{0,13})(?:\.\d{1,4})?$/.test(value)) return null;
  const [whole = '', fraction = ''] = value.split('.');
  if (fraction.length > digits) return null;
  return BigInt(whole + fraction.padEnd(digits, '0'));
}

function currencyDigits(currency: string) {
  if (!Intl.supportedValuesOf('currency').includes(currency)) return undefined;
  return new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits;
}

export function allowsApproval(actor: PolicyActor | undefined, permission: string, request: ApprovalRequest | undefined,
  organizationCurrency: string, activePermissions: ReadonlySet<string>, approvals: readonly ApprovalGrant[]) {
  if (!actor || !request?.requesterUserId || actor.userId === request.requesterUserId ||
      request.currency !== organizationCurrency) return false;
  const digits = currencyDigits(organizationCurrency);
  if (digits === undefined) return false;
  const amount = minorUnits(request.amount, digits);
  if (amount === null) return false;
  return matchingGrants(actor, permission, request, activePermissions).some((grant) => approvals.some((approval) => {
    if (!approval.active || approval.organizationId !== grant.organizationId || approval.membershipId !== grant.membershipId ||
      approval.assignmentId !== grant.assignmentId || approval.permission !== grant.permission ||
      approval.currency !== organizationCurrency || !coversResource(approval.scope, request.scope)) return false;
    const maximum = minorUnits(approval.maximum, digits);
    return maximum !== null && amount <= maximum;
  }));
}

/** The caller obtains current owner status from the locked tenant transaction. */
export function allowsApprovalDelegation(actor: PolicyActor | undefined, isCurrentOwner: boolean, target: PolicyActor | undefined,
  approval: ApprovalGrant, organizationCurrency: string, activePermissions: ReadonlySet<string>) {
  const digits = currencyDigits(organizationCurrency);
  if (!isCurrentOwner || !actor?.active || !target?.active || !actor.userId || !target.userId ||
    !actor.organizationId || !actor.membershipId || !target.membershipId ||
    actor.userId === target.userId || actor.membershipId === target.membershipId ||
    actor.organizationId !== target.organizationId || approval.organizationId !== target.organizationId ||
    !approval.assignmentId || approval.membershipId !== target.membershipId || !activePermissions.has(approval.permission) ||
    approval.currency !== organizationCurrency || digits === undefined || minorUnits(approval.maximum, digits) === null) return false;
  return target.grants.some((grant) => grant.organizationId === target.organizationId && grant.membershipId === target.membershipId &&
    grant.assignmentId === approval.assignmentId && grant.permission === approval.permission &&
    (approval.scope.kind === 'all-warehouses' ? grant.scope.kind === 'all-warehouses' : coversResource(grant.scope, approval.scope)));
}
