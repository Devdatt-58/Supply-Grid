import { csvLimits } from '@supplygrid/contracts';
import { csvText, exportCatalogCsv, mapCatalogCsv, parseCatalogCsv } from './catalog-csv';

describe('catalog CSV limits and formatting', () => {
  it('parses UTF-8 BOM, quotes, embedded newlines and record counts', () => {
    const file = Buffer.from('\uFEFFName,SKU,Unit,Details\r\n"Mixed, spices",SKU-1,EA,"first\nsecond"');
    const parsed = parseCatalogCsv(file);
    expect(parsed.data).toEqual([['Mixed, spices', 'SKU-1', 'EA', 'first\nsecond']]);
    expect(mapCatalogCsv(parsed.data, parsed.headers.length, JSON.stringify({ name: 0, sku: 1, unitCode: 2, description: 3 })).rows[0]?.record).toBe(2);
    expect(() => parseCatalogCsv(Buffer.from([0xc0, 0x80]))).toThrow(/UTF-8/);
    expect(() => parseCatalogCsv(Buffer.from('a\n' + 'b\n'.repeat(csvLimits.records + 1)))).toThrow(/1,000/);
    expect(() => mapCatalogCsv(parsed.data, parsed.headers.length, '{"name":0,"sku":0,"unitCode":2}')).toThrow(/once/);
  });

  it('escapes spreadsheet triggers after whitespace and control characters and preserves CSV quoting', () => {
    for (const value of ['=SUM(1,2)', '  +42', '\u0001-42', '\u200b@name', '\ttext', '\rline', '\nline', '  ＝1']) {
      expect(csvText(value)).toBe(`"'${value}"`);
    }
    expect(csvText('ordinary "quote",\nline')).toBe('"ordinary ""quote"",\nline"');
  });

  it('rejects the row and output-byte caps before creating an attachment', () => {
    const value = { name: 'Product', sku: 'SKU', barcode: null, categoryName: null, brandName: null, unitName: 'Each', archived: false };
    expect(() => exportCatalogCsv(Array.from({ length: csvLimits.exportRows + 1 }, () => value), false, false)).toThrow(/8 MiB/);
    const large = { ...value, name: '界'.repeat(120), categoryName: '界'.repeat(120), brandName: '界'.repeat(120) };
    expect(() => exportCatalogCsv(Array.from({ length: csvLimits.exportRows }, () => large), false, false)).toThrow(/8 MiB/);
  });
});
