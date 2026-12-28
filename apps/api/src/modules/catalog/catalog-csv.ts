import { parse } from 'csv-parse/sync';
import { createProductSchema, csvFields, csvLimits, csvMappingSchema, skuSchema, type CsvIssue } from '@supplygrid/contracts';
import { PublicApiException } from '../../http/boundary';

const unsetMaster = '00000000-0000-4000-8000-000000000000';
type Field = typeof csvFields[number];

function invalidCsv(message: string): never {
  throw new PublicApiException('VALIDATION_ERROR', message);
}

export function parseCatalogCsv(buffer: Buffer, limits: { bytes: number; records: number; columns: number; fieldBytes: number } = csvLimits) {
  const format = new Intl.NumberFormat('en-US');
  const fileLimit = limits === csvLimits ? '2 MiB' : `${format.format(limits.bytes / 1024)} KiB`;
  if (!buffer.length || buffer.length > limits.bytes) invalidCsv(`Choose a UTF-8 CSV file of up to ${fileLimit}.`);
  let source: string;
  try { source = new TextDecoder('utf-8', { fatal: true }).decode(buffer); }
  catch { return invalidCsv('The CSV must be valid UTF-8.'); }
  let rows: string[][];
  try {
    rows = parse(source, { bom: true, to: limits.records + 2, max_record_size: limits.bytes,
      skip_empty_lines: true, relax_column_count: false }) as string[][];
  } catch (error) {
    const record = error && typeof error === 'object' && 'records' in error && typeof error.records === 'number' ? error.records + 1 : 1;
    return invalidCsv(`Check CSV quoting and column count near record ${record}.`);
  }
  const [headers, ...data] = rows;
  if (!headers?.length || headers.length > limits.columns || !data.length || data.length > limits.records) {
    return invalidCsv(`Include a header, up to ${limits.columns} columns and 1 to ${format.format(limits.records)} data records.`);
  }
  for (const [index, row] of rows.entries()) {
    if (row.some((cell) => cell.includes('\0') || Buffer.byteLength(cell) > limits.fieldBytes)) {
      const fieldLimit = limits === csvLimits ? '4 KiB' : `${format.format(limits.fieldBytes)} bytes`;
      return invalidCsv(`Record ${index + 1} contains a field larger than ${fieldLimit} or an invalid character.`);
    }
  }
  if (headers.some((label) => !label.trim())) return invalidCsv('Every CSV column must have a heading.');
  return { headers: headers.map((label) => label.trim()), data };
}

export function mapCatalogCsv(data: string[][], columnCount: number, encoded: string) {
  let candidate: unknown;
  try { candidate = JSON.parse(encoded); } catch { return invalidCsv('Choose a valid column mapping.'); }
  const result = csvMappingSchema.safeParse(candidate);
  if (!result.success) return invalidCsv('Choose a valid column mapping.');
  const map = result.data;
  const positions = Object.values(map);
  if (positions.some((index) => index >= columnCount) || new Set(positions).size !== positions.length ||
      map.name === undefined || map.sku === undefined || map.unitCode === undefined) {
    return invalidCsv('Map product name, SKU and unit code. Use each CSV column once.');
  }
  const errors: CsvIssue[] = [];
  const rows = data.flatMap((row, index) => {
    const record = index + 2;
    const start = errors.length;
    const get = (field: Field) => { const position = map[field]; return position === undefined ? '' : row[position]?.trim() ?? ''; };
    const flag = (field: 'batchTracking' | 'expiryTracking') => {
      const cell = get(field).toLowerCase();
      if (['', 'false', 'no', '0'].includes(cell)) return false;
      if (['true', 'yes', '1'].includes(cell)) return true;
      errors.push({ record, field, issue: 'Use yes or no.' });
      return false;
    };
    const master = (field: 'unitCode' | 'categoryCode' | 'brandCode') => {
      const cell = get(field);
      if (!cell && field !== 'unitCode') return null;
      const code = skuSchema.safeParse(cell);
      if (code.success) return code.data;
      errors.push({ record, field, issue: 'Enter a catalog code.' });
      return null;
    };
    const unitCode = master('unitCode');
    const categoryCode = master('categoryCode');
    const brandCode = master('brandCode');
    const purchasePrice = get('purchasePrice') || null;
    const sellingPrice = get('sellingPrice') || null;
    const input = createProductSchema.safeParse({ product: { name: get('name'), description: get('description'),
      categoryId: null, brandId: null, hsn: get('hsn') || null, batchTracking: flag('batchTracking'), expiryTracking: flag('expiryTracking') },
    variant: { sku: get('sku'), barcode: get('barcode') || null, unitId: unsetMaster, packMultiple: get('packMultiple') || '1',
      weightMg: get('weightMg') || null, attributes: {}, purchasePrice, sellingPrice, currency: purchasePrice || sellingPrice ? 'XXX' : null } });
    if (!input.success) for (const issue of input.error.issues) {
      errors.push({ record, field: String(issue.path.at(-1) ?? 'row'), issue: 'Check the format or value.' });
    }
    return input.success && errors.length === start ? [{ record, unitCode, categoryCode, brandCode, input: input.data }] : [];
  });
  return { errors, rows };
}

export function csvText(value: string) {
  const dangerous = /^[\t\r\n]|^[\p{White_Space}\p{Cc}\p{Cf}]*[=+\-@＝＋－＠]/u.test(value);
  return `"${(dangerous ? `'${value}` : value).replaceAll('"', '""')}"`;
}

type ExportRow = { name: string; sku: string; barcode: string | null; categoryName: string | null; brandName: string | null;
  unitName: string; archived: boolean; currency?: string | null; sellingPrice?: string | null; purchasePrice?: string | null };

export function exportCatalogCsv(rows: ExportRow[], canSell: boolean, canCost: boolean) {
  const tooLarge = () => new PublicApiException('CATALOG_EXPORT_LIMIT', 'Narrow the filters to export up to 10,000 SKUs and 8 MiB.');
  if (rows.length > csvLimits.exportRows) throw tooLarge();
  const header = ['Product', 'SKU', 'Barcode', 'Category', 'Brand', 'Unit', 'Status',
    ...(canSell || canCost ? ['Currency'] : []), ...(canSell ? ['Selling price'] : []), ...(canCost ? ['Purchase price'] : [])];
  const parts = [Buffer.from(`\uFEFF${header.map(csvText).join(',')}\r\n`)];
  let bytes = parts[0]!.length;
  for (const row of rows) {
    const cells = [row.name, row.sku, row.barcode, row.categoryName, row.brandName, row.unitName, row.archived ? 'Archived' : 'Active',
      ...(canSell || canCost ? [row.currency] : []), ...(canSell ? [row.sellingPrice] : []), ...(canCost ? [row.purchasePrice] : [])];
    const line = Buffer.from(`${cells.map((cell) => csvText(cell ?? '')).join(',')}\r\n`);
    bytes += line.length;
    if (bytes > csvLimits.exportBytes) throw tooLarge();
    parts.push(line);
  }
  return Buffer.concat(parts, bytes);
}
