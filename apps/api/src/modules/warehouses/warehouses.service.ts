import { Injectable } from '@nestjs/common';
import {
  memberWarehousesSchema, warehouseDetailSchema, warehouseListSchema, warehouseReferenceSchema, warehouseStaffSchema,
  type CreateWarehouse, type EditWarehouse, type MemberWarehouses, type WarehouseQuery, type WarehouseStaffQuery,
} from '@supplygrid/contracts';
import {
  readMemberWarehouses, readWarehouses, readWarehouseStaff, replaceMemberWarehouses, writeWarehouse, type TenantTransaction,
} from '@supplygrid/database';
import { PublicApiException } from '../../http/boundary';
import type { AccountRequest } from '../auth/account-session.guard';
import { TenantGuard } from '../organizations/tenant.guard';

type Session = AccountRequest['accountSession'];

function mapWarehouseError(error: unknown): never {
  const cause: unknown = error instanceof Error && error.cause ? error.cause : error;
  const code = cause && typeof cause === 'object' && 'code' in cause ? cause.code : undefined;
  switch (code) {
    case 'SG403': throw new PublicApiException('FORBIDDEN', 'This warehouse action is unavailable.');
    case 'SG404': throw new PublicApiException('NOT_FOUND', 'This warehouse or employee is unavailable.');
    case 'SG412': throw new PublicApiException('VERSION_CONFLICT', 'This record changed. Load the latest version.');
    case 'SG409': throw new PublicApiException('CONFLICT', 'The current warehouse state prevents this change.');
    case 'SG004': throw new PublicApiException('IDEMPOTENCY_KEY_CONFLICT', 'This key was used with different warehouse details.');
    case '23505': throw new PublicApiException('CONFLICT', 'That warehouse code is reserved.');
    case 'SG422':
    case '23503':
    case '23514':
    case '23502':
    case '22003':
    case '22P02': throw new PublicApiException('DOMAIN_INPUT_ERROR', 'Check the warehouse details and selected locations.');
    default: throw error;
  }
}

function warehousePayload(input: CreateWarehouse | EditWarehouse) {
  const { name, address, timezone, phone, capacity, coordinates } = input;
  return {
    ...('code' in input && { code: input.code, onboarding: input.onboarding }), name, timezone: timezone ?? null, phone,
    line1: address.line1, line2: address.line2, locality: address.locality, region: address.region,
    country: address.country, postal_code: address.postalCode, latitude: coordinates?.latitude ?? null,
    longitude: coordinates?.longitude ?? null, capacity_dimension: capacity?.dimension ?? null,
    capacity_unit: capacity?.unit ?? null, capacity_value: capacity?.value ?? null,
  };
}

@Injectable()
export class WarehousesService {
  constructor(private readonly tenant: TenantGuard) {}

  private async run<T>(session: Session, org: string, access: 'read' | 'write', work: (scope: TenantTransaction) => Promise<T>) {
    if (!session) throw new PublicApiException('UNAUTHENTICATED', 'Sign in to continue.');
    try { return await this.tenant.run(org, session.current.session.id, access, work); }
    catch (error) { return mapWarehouseError(error); }
  }

  list(session: Session, org: string, query: WarehouseQuery) {
    return this.run(session, org, 'read', async (scope) => {
      const limit = query.limit ?? 25;
      const page = warehouseListSchema.omit({ nextCursor: true }).parse(await readWarehouses(scope, { ...query, limit }));
      const items = page.items.slice(0, limit);
      return warehouseListSchema.parse({ items, total: page.total, nextCursor: page.items.length > limit ? items.at(-1)?.code : null });
    });
  }

  detail(session: Session, org: string, id: string) {
    return this.run(session, org, 'read', async (scope) => warehouseDetailSchema.parse(
      await readWarehouses(scope, { status: 'all', order: 'asc', limit: 1 }, id)));
  }

  create(session: Session, org: string, key: string, requestId: string, input: CreateWarehouse) {
    return this.run(session, org, 'write', async (scope) => warehouseReferenceSchema.parse(await writeWarehouse(scope,
      { command: 'create', payload: warehousePayload(input), key, requestId })));
  }

  edit(session: Session, org: string, id: string, requestId: string, input: EditWarehouse) {
    return this.run(session, org, 'write', async (scope) => warehouseDetailSchema.parse(await writeWarehouse(scope,
      { command: 'edit', id, version: input.version, payload: warehousePayload(input), requestId })));
  }

  archive(session: Session, org: string, id: string, requestId: string, version: number) {
    return this.run(session, org, 'write', async (scope) => warehouseDetailSchema.parse(await writeWarehouse(scope,
      { command: 'archive', id, version, requestId })));
  }

  staff(session: Session, org: string, id: string, query: WarehouseStaffQuery) {
    return this.run(session, org, 'read', async (scope) => {
      const limit = query.limit ?? 25;
      const rows = await readWarehouseStaff(scope, id, { ...query, assigned: query.assigned === 'yes', limit });
      const { items } = warehouseStaffSchema.parse({ items: rows.slice(0, limit), nextCursor: null });
      return { items, nextCursor: rows.length > limit ? items.at(-1)?.id ?? null : null };
    });
  }

  memberLocations(session: Session, org: string, member: string) {
    return this.run(session, org, 'read', async (scope) => memberWarehousesSchema.parse(await readMemberWarehouses(scope, member)));
  }

  replaceLocations(session: Session, org: string, member: string, body: MemberWarehouses, requestId: string) {
    return this.run(session, org, 'write', async (scope) => memberWarehousesSchema.parse(
      await replaceMemberWarehouses(scope, member, body.warehouseIds, body.revision, requestId)));
  }
}
