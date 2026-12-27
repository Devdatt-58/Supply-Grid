import { allowsApproval, allowsApprovalDelegation, allowsResource, type ApprovalGrant, type PolicyActor,
  type ScopedGrant } from './resource-policy';

const permission = 'purchase:approve';
const active = new Set([permission, 'inventory:read']);
const warehouse = (warehouseIds: string[]) => ({ kind: 'warehouses' as const, warehouseIds });
const grant: ScopedGrant = {
  organizationId: 'acme', membershipId: 'member', assignmentId: 'procurement-role-1',
  permission, scope: warehouse(['north']),
};
const actor: PolicyActor = {
  organizationId: 'acme', membershipId: 'member', userId: 'approver', active: true, grants: [grant],
};
const north = { organizationId: 'acme', scope: warehouse(['north']) };
const request = { ...north, requesterUserId: 'requester', currency: 'INR', amount: '500.00' };
const authority: ApprovalGrant = { ...grant, currency: 'INR', maximum: '500', active: true };

describe('Resource and approval policies', () => {
  it('requires an active catalog entry, verified tenant context and a complete scope', () => {
    expect(allowsResource(actor, permission, north, active)).toBe(true);
    expect(allowsResource(undefined, permission, north, active)).toBe(false);
    expect(allowsResource({ ...actor, active: false }, permission, north, active)).toBe(false);
    expect(allowsResource(actor, permission, { ...north, organizationId: 'other' }, active)).toBe(false);
    expect(allowsResource(actor, permission, undefined, active)).toBe(false);
    expect(allowsResource(actor, permission, { ...north, scope: warehouse([]) }, active)).toBe(false);
    expect(allowsResource(actor, permission, north, new Set())).toBe(false);
    expect(allowsResource(actor, 'unknown:approve', north, active)).toBe(false);
  });

  it('never joins unrelated roles or separate warehouse assignments for one action', () => {
    const south = { ...grant, scope: warehouse(['south']), assignmentId: 'other-role' };
    const unrelated = { ...south, permission: 'inventory:read' };
    const both = { ...north, scope: warehouse(['north', 'south']) };
    expect(allowsResource({ ...actor, grants: [grant, unrelated] }, permission, { ...north, scope: south.scope }, active)).toBe(false);
    expect(allowsResource({ ...actor, grants: [grant, south] }, permission, both, active)).toBe(false);
    expect(allowsResource({ ...actor, grants: [{ ...grant, scope: { kind: 'all-warehouses' } }] },
      permission, both, active)).toBe(true);
  });

  it('defaults to no approval and enforces exact currency and inclusive amount limits', () => {
    expect(allowsApproval(actor, permission, request, 'INR', active, [])).toBe(false);
    for (const amount of ['0', '499.99', '500', '500.00']) {
      expect(allowsApproval(actor, permission, { ...request, amount }, 'INR', active, [authority])).toBe(true);
    }
    for (const amount of ['500.01', '499.999', '5e2', '-1', 'NaN', '001', '']) {
      expect(allowsApproval(actor, permission, { ...request, amount }, 'INR', active, [authority])).toBe(false);
    }
    expect(allowsApproval(actor, permission, request, 'USD', active, [authority])).toBe(false);
    expect(allowsApproval(actor, permission, request, 'INR', active, [{ ...authority, currency: 'USD' }])).toBe(false);
    expect(allowsApproval(actor, permission, { ...request, requesterUserId: actor.userId }, 'INR', active, [authority])).toBe(false);
  });

  it('binds authority to a single live assignment and never adds limits', () => {
    const second = { ...grant, assignmentId: 'procurement-role-2' };
    expect(allowsApproval(actor, permission, request, 'INR', active, [{ ...authority, assignmentId: second.assignmentId }])).toBe(false);
    expect(allowsApproval({ ...actor, grants: [grant, second] }, permission, request, 'INR', active,
      [{ ...authority, maximum: '400' }, { ...authority, assignmentId: second.assignmentId, maximum: '200' }])).toBe(false);
    expect(allowsApproval(actor, permission, request, 'INR', active, [{ ...authority, active: false }])).toBe(false);
    expect(allowsApproval(actor, permission, request, 'INR', active, [{ ...authority, scope: warehouse(['south']) }])).toBe(false);
  });

  it('delegates only to another eligible member under the current owner', () => {
    const owner = { ...actor, userId: 'owner', membershipId: 'owner-member', grants: [] };
    expect(allowsApprovalDelegation(owner, true, actor, authority, 'INR', active)).toBe(true);
    expect(allowsApprovalDelegation(owner, false, actor, authority, 'INR', active)).toBe(false);
    expect(allowsApprovalDelegation(actor, true, actor, authority, 'INR', active)).toBe(false);
    expect(allowsApprovalDelegation(owner, true, actor, { ...authority, scope: { kind: 'all-warehouses' } }, 'INR', active)).toBe(false);
    expect(allowsApprovalDelegation(owner, true, actor, { ...authority, maximum: '500.001' }, 'INR', active)).toBe(false);
  });
});
