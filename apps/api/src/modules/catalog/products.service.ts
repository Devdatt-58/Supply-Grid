import { Injectable } from '@nestjs/common';
import {
  barcodeLookupSchema, csvImportResultSchema, csvImportStatusSchema, csvPreviewSchema, normalizeBarcode,
  organizationIdSchema, productDetailSchema, productListSchema, productReferenceSchema, variantViewSchema, type ProductListQuery,
} from '@supplygrid/contracts';
import { getCatalogProduct, getOrganization, queryCatalogProducts, runCatalogImport, runProductCommand, type TenantTransaction } from '@supplygrid/database';
import { PublicApiException } from '../../http/boundary';
import type { AccountRequest } from '../auth/account-session.guard';
import { AuthorizationService } from '../authorization/authorization.service';
import { TenantGuard } from '../organizations/tenant.guard';
import { exportCatalogCsv, mapCatalogCsv, parseCatalogCsv } from './catalog-csv';

type Session = AccountRequest['accountSession'];

function databaseError(error: unknown): never {
  const cause: unknown = error instanceof Error && error.cause ? error.cause : error;
  const code = cause && typeof cause === 'object' && 'code' in cause ? cause.code : undefined;
  switch (code) {
    case 'SG403': throw new PublicApiException('FORBIDDEN', 'Catalog access is unavailable.');
    case 'SG404': throw new PublicApiException('NOT_FOUND', 'This catalog record or import is unavailable.');
    case 'SG412': throw new PublicApiException('VERSION_CONFLICT', 'The catalog changed. Load the latest version.');
    case 'SG409': throw new PublicApiException('CONFLICT', 'The current catalog state prevents this change.');
    case 'SGC01': throw new PublicApiException('CATALOG_CURRENCY_LOCKED', 'Refresh the workspace currency before recording prices.');
    case 'SGC02': throw new PublicApiException('DUPLICATE_BARCODE', 'That barcode is reserved for another SKU.');
    case 'SGC03': throw new PublicApiException('IDEMPOTENCY_KEY_CONFLICT', 'This key was used with different product details.');
    case 'SGC04': throw new PublicApiException('CATALOG_PREVIEW_STALE', 'Catalog references, currency or identifiers changed. Run the preview again.');
    case 'SGC05': throw new PublicApiException('RATE_LIMITED', 'The workspace import limit was reached. Try again after a preview expires.');
    case '23505':
      if (cause && typeof cause === 'object' && 'constraint' in cause && cause.constraint === 'product_variants_sku') {
        throw new PublicApiException('DUPLICATE_SKU', 'That SKU is reserved.');
      }
      throw new PublicApiException('CONFLICT', 'A catalog record with that identifier already exists.');
    case 'SG422':
    case '23503':
    case '23514':
    case '22003': throw new PublicApiException('DOMAIN_INPUT_ERROR', 'Check the catalog values, references or unit conversion.');
    default: throw error;
  }
}

function decodeCursor(query: ProductListQuery) {
  if (!query.cursor) return null;
  try {
    const token: unknown = JSON.parse(Buffer.from(query.cursor, 'base64url').toString('utf8'));
    if (Array.isArray(token) && token.length === 4 && token[0] === query.sort && token[1] === query.direction
      && typeof token[2] === 'string' && token[2].length <= 400 && organizationIdSchema.safeParse(token[3]).success) {
      return { key: token[2], id: token[3] as string };
    }
  } catch { /* reject malformed cursors */ }
  throw new PublicApiException('VALIDATION_ERROR', 'Choose a valid catalog page cursor.');
}

type QueryResult = { rows: ({ sortKey: string } & Record<string, unknown>)[]; skuCount: number; productCount: number; canSell: boolean; canCost: boolean };

function projectedRows(rows: QueryResult['rows']) {
  return rows.map((row) => {
    const item: Record<string, unknown> = { ...row };
    delete item.sortKey;
    return item;
  });
}

@Injectable()
export class ProductsService {
  constructor(private readonly tenant: TenantGuard, private readonly authorization: AuthorizationService) {}

  private async run<T>(session: Session, org: string, write: boolean, work: (scope: TenantTransaction) => Promise<T>) {
    if (!session) throw new PublicApiException('UNAUTHENTICATED', 'Sign in to continue.');
    try { return await this.tenant.run(org, session.current.session.id, write ? 'write' : 'read', work); }
    catch (error) { return databaseError(error); }
  }

  private async rows(scope: TenantTransaction, query: ProductListQuery, exporting = false, includeCost = false) {
    const result = await queryCatalogProducts(scope, { ...query, barcodeSearch: query.search ? normalizeBarcode(query.search) : null },
      exporting ? null : decodeCursor(query), exporting, includeCost);
    return result as QueryResult;
  }

  async list(session: Session, org: string, query: ProductListQuery) {
    const { rows, skuCount, productCount } = await this.run(session, org, false, (scope) => this.rows(scope, query));
    const page = rows.slice(0, 50);
    const last = page.at(-1);
    const nextCursor = rows.length > page.length && last
      ? Buffer.from(JSON.stringify([query.sort, query.direction, last.sortKey, last.id])).toString('base64url') : null;
    return productListSchema.parse({ items: projectedRows(page), skuCount, productCount, nextCursor });
  }

  async export(session: Session, org: string, query: ProductListQuery, includeCost: boolean) {
    const { rows, canSell, canCost } = await this.run(session, org, false, (scope) => this.rows(scope, query, true, includeCost));
    const visible = productListSchema.shape.items.parse(projectedRows(rows));
    return exportCatalogCsv(visible, canSell, canCost);
  }

  async read(session: Session, org: string, kind: 'product' | 'variant' | 'barcode', id: string | null, after: string | null, code: string | null) {
    const result = await this.run(session, org, false, (scope) => getCatalogProduct(scope, kind, id, after, code));
    const schema = kind === 'product' ? productDetailSchema : kind === 'variant' ? variantViewSchema : barcodeLookupSchema;
    return schema.parse(result);
  }

  async write(session: Session, org: string, action: string, id: string | null, input: unknown, request: string, key: string | null = null) {
    return productReferenceSchema.parse(await this.run(session, org, true, (scope) => runProductCommand(scope, action, id, input, request, key)));
  }

  async preview(session: Session, org: string, file: Buffer, mapping: string | undefined, request: string, currency?: string) {
    await this.run(session, org, false, (scope) => this.authorization.require(scope, 'product:import'));
    const { headers, data } = parseCatalogCsv(file);
    if (mapping === undefined) return { headers, records: data.length };
    const { errors, rows } = mapCatalogCsv(data, headers.length, mapping);
    if (errors.length) return { id: null, records: data.length, errors, sample: [] };
    return csvPreviewSchema.parse(await this.run(session, org, true, async (scope) => {
      if (currency !== undefined && rows.some(({ input }) => input.variant.currency !== null)) {
        await this.authorization.require(scope, 'product:import');
        if ((await getOrganization(scope)).currency !== currency) {
          throw new PublicApiException('CATALOG_CURRENCY_LOCKED', 'Workspace currency changed. Map the file again before validating prices.');
        }
      }
      return runCatalogImport(scope, 'preview', null, rows, request);
    }));
  }

  async importState(session: Session, org: string, id: string, request: string, confirm: boolean) {
    const result = await this.run(session, org, confirm, (scope) => runCatalogImport(scope, confirm ? 'confirm' : 'status', id, null, request));
    return (confirm ? csvImportResultSchema : csvImportStatusSchema).parse(result);
  }
}
