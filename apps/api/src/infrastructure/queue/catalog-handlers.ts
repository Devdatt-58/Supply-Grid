import { csvImportResultSchema, csvLimits, csvPreviewSchema, exportJobSchema, fileLimits, importPreviewJobSchema,
  normalizeBarcode, productListSchema, storedAssetSchema, type CsvIssue } from '@supplygrid/contracts';
import { acknowledgeFileDeletion, confirmJobRows, finishJob, listExpiredFiles, lockJob, prepareFileResult,
  previewJobRows, queryJobExport, readJobFile, readyFileResult, recordJobProgress, type Database, type Execution } from '@supplygrid/database';
import { HttpException } from '@nestjs/common';
import { csvText, exportCatalogCsv, mapCatalogCsv, parseCatalogCsv } from '../../modules/catalog/catalog-csv';
import { csvDigest, InvalidStoredCsv, type PrivateStorage } from '../storage/private-storage';
import { JobError } from './worker-runtime';

class PreviewIssues extends Error {
  constructor(readonly issues: CsvIssue[]) { super('CSV validation failed'); }
}

export function catalogHandlers(db: Database, storage: PrivateStorage) {
  async function resultFile(job: Execution, payload: object, bytes: Buffer, purpose: 'catalog-export'|'import-report', canCost = false, canSell = false) {
    const result=storedAssetSchema.parse(await prepareFileResult(db,job,{purpose,bytes:bytes.length,sha256:csvDigest(bytes),canCost,canSell}));
    await storage.put(result,bytes);
    await db.transaction(async (tx)=> {
      if (!await readyFileResult(tx,job,result.id) || !await finishJob(tx,job,{...payload,fileId:result.id},null,false)) {
        throw new JobError('resource_unavailable',true);
      }
    });
  }

  async function report(job: Execution, records: number, issues: CsvIssue[]) {
    const output = Buffer.from(`\uFEFFRecord,Field,Issue\r\n${issues.map(({record,field,issue})=>
      [String(record),field,issue].map(csvText).join(',')).join('\r\n')}\r\n`);
    await resultFile(job,{ready:false,records,errorCount:issues.length,errors:issues.slice(0,15)},output,'import-report');
  }

  return {
    async 'catalog.preview'(job: Execution) {
      const input=importPreviewJobSchema.safeParse(job.payload);
      if (!input.success) throw new JobError('invalid_input');
      const file=storedAssetSchema.parse(await readJobFile(db,job));
      let bytes: Buffer;
      try { bytes=await storage.get(file); }
      catch (error) {
        if (error instanceof InvalidStoredCsv) throw new JobError('invalid_input');
        throw error;
      }
      await recordJobProgress(db,job,20);
      let content: ReturnType<typeof parseCatalogCsv>;
      let mapped: ReturnType<typeof mapCatalogCsv>;
      try {
        content=parseCatalogCsv(bytes,{...csvLimits,bytes:fileLimits.importBytes,records:fileLimits.importRows});
        mapped=mapCatalogCsv(content.data,content.headers.length,JSON.stringify(input.data.mapping));
      } catch (error) {
        if (!(error instanceof HttpException)) throw error;
        return report(job,0,[{record:1,field:'file',issue:error.message.slice(0,180)}]);
      }
      const skus=new Set<string>();
      const barcodes=new Set<string>();
      for (const row of mapped.rows) {
        const sku = row.input.variant.sku;
        const barcode = row.input.variant.barcode ? normalizeBarcode(row.input.variant.barcode) : null;
        if (skus.has(sku)) mapped.errors.push({record:row.record,field:'sku',issue:'SKU appears more than once in this file.'});
        if (barcode && barcodes.has(barcode)) mapped.errors.push({record:row.record,field:'barcode',issue:'Barcode appears more than once in this file.'});
        skus.add(sku);
        if (barcode) barcodes.add(barcode);
      }
      if (mapped.errors.length) return report(job,content.data.length,mapped.errors);
      await recordJobProgress(db,job,50);
      try {
        await db.transaction(async (tx)=>{
          const parts: string[]=[];
          const sample: unknown[]=[];
          const issues: CsvIssue[]=[];
          for (let begin=0;begin<mapped.rows.length;begin+=fileLimits.chunkRows) {
            const rows=mapped.rows.slice(begin,begin+fileLimits.chunkRows);
            const result=csvPreviewSchema.parse(await previewJobRows(tx,job,rows));
            if (result.id) parts.push(result.id);
            issues.push(...result.errors);
            sample.push(...result.sample.slice(0,Math.max(0,10-sample.length)));
          }
          if (issues.length) throw new PreviewIssues(issues);
          if (!await lockJob(tx,job) || !await finishJob(tx,job,{ready:true,records:content.data.length,parts,sample},null,false)) {
            throw new JobError('resource_unavailable',true);
          }
        });
      } catch (error) {
        if (!(error instanceof PreviewIssues)) throw error;
        await report(job,content.data.length,error.issues);
      }
    },
    async 'catalog.import'(job: Execution) {
      await db.transaction(async (tx)=>{
        const result=csvImportResultSchema.pick({imported:true}).parse(await confirmJobRows(tx,job));
        if (!await lockJob(tx,job) || !await finishJob(tx,job,result,null,false)) throw new JobError('resource_unavailable',true);
      });
    },
    async 'catalog.export'(job: Execution) {
      const input=exportJobSchema.safeParse(job.payload);
      if (!input.success) throw new JobError('invalid_input');
      const { search }=input.data.filters;
      const data=await queryJobExport(db,job,{...input.data.filters,barcodeSearch:search?normalizeBarcode(search):null},input.data.includePurchasePrice);
      if (!data || typeof data!=='object' || !('rows' in data) || !Array.isArray(data.rows) ||
        !('canCost' in data) || !('canSell' in data)) throw new JobError('invalid_input');
      const visible=productListSchema.shape.items.parse(data.rows.map((row:Record<string,unknown>)=>{
        const projected={...row}; delete projected.sortKey; return projected;
      }));
      await recordJobProgress(db,job,65);
      let csv: Buffer;
      try { csv=exportCatalogCsv(visible,data.canSell===true,data.canCost===true); }
      catch (error) { if (error instanceof HttpException) throw new JobError('invalid_input'); throw error; }
      await resultFile(job,{records:visible.length},csv,'catalog-export',data.canCost===true,data.canSell===true);
    },
  };
}

export async function cleanupFiles(db: Database,storage: PrivateStorage) {
  const expired=await listExpiredFiles(db,8);
  await Promise.all(expired.map(async (file)=>{
    await storage.delete(file.key);
    await acknowledgeFileDeletion(db,file.id);
  }));
}
