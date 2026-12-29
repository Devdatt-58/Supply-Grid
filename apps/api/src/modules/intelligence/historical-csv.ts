
import { fileLimits, historicalRowSchema } from '@supplygrid/contracts';
import { parseCatalogCsv } from '../catalog/catalog-csv';

export function historicalRows(csv: Buffer) {
  const { headers, data } = parseCatalogCsv(csv, { bytes: fileLimits.importBytes, records: 3000, columns: 3, fieldBytes: 120 });
  const keys = ['sku', 'date', 'quantity'];
  if (headers.length !== keys.length || keys.some(key => !headers.includes(key))) {
    return { issues: [{ row: 1, message: 'Use the CSV columns sku, date and quantity.' }], rows: [] };
  }
  const positions = keys.map(key => headers.indexOf(key));
  const rows = [];
  const issues = [];
  for (const [index, row] of data.entries()) {
    const parsed = historicalRowSchema.safeParse(positions.map(position => row[position]));
    if (parsed.success) {
      const [sku, day, quantity] = parsed.data;
      rows.push({ row: index + 2, sku, day, quantity: BigInt(quantity).toString() });
    } else if (issues.length < 40) {
      issues.push({ row: index + 2, message: 'Check SKU, ISO date and nonnegative integer base quantity.' });
    }
  }
  return { rows, issues };
}
