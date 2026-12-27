import { Injectable } from '@nestjs/common';
import { catalogRecordSchema, type CatalogCreate, type CatalogEdit, type CatalogKind, type CatalogListQuery } from '@supplygrid/contracts';
import { listCatalogMasters, writeCatalogMaster } from '@supplygrid/database';
import { PublicApiException } from '../../http/boundary';
import type { AccountRequest } from '../auth/account-session.guard';
import { TenantGuard } from '../organizations/tenant.guard';

function catalogError(error: unknown): never {
  const cause: unknown = error instanceof Error && error.cause ? error.cause : error;
  const code = cause && typeof cause === 'object' && 'code' in cause ? cause.code : undefined;
  switch (code) {
    case 'SG403': throw new PublicApiException('FORBIDDEN', 'Catalog access is unavailable.');
    case 'SG404': throw new PublicApiException('NOT_FOUND', 'The catalog entry is unavailable.');
    case 'SG412': throw new PublicApiException('VERSION_CONFLICT', 'This entry has changed. Load the latest version to edit it.');
    case 'SG409': throw new PublicApiException('CONFLICT', 'The current catalog state prevents this change.');
    case '23505': throw new PublicApiException('CONFLICT', 'A catalog entry with that name or code already exists.');
    case 'SG422':
    case '23503':
    case '23514': throw new PublicApiException('DOMAIN_INPUT_ERROR', 'Check the entry, conversion or selected parent.');
    default: throw error;
  }
}

@Injectable()
export class CatalogService {
  constructor(private readonly tenant: TenantGuard) {}

  async list(session: AccountRequest['accountSession'], org: string, kind: CatalogKind, query: CatalogListQuery) {
    if (!session) throw new PublicApiException('UNAUTHENTICATED', 'Sign in to continue.');
    try {
      const rows = await this.tenant.run(org, session.current.session.id, 'read', (scope) => listCatalogMasters(scope, kind, query));
      const items = catalogRecordSchema.array().parse(rows.slice(0, 50));
      return { items, nextCursor: rows.length > items.length ? items.at(-1)?.id ?? null : null };
    } catch (error) {
      return catalogError(error);
    }
  }

  async write(session: AccountRequest['accountSession'], org: string, kind: CatalogKind,
    body: CatalogCreate | CatalogEdit, requestId: string, id?: string) {
    if (!session) throw new PublicApiException('UNAUTHENTICATED', 'Sign in to continue.');
    const edit = id && 'version' in body ? { id, version: body.version } : undefined;
    try {
      return await this.tenant.run(org, session.current.session.id, 'write', (scope) =>
        writeCatalogMaster(scope, kind, body, requestId, edit));
    } catch (error) {
      return catalogError(error);
    }
  }
}
