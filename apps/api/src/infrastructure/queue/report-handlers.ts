import { fileLimits, reportExportSource, stagedReportFile, type analyticsResult } from '@supplygrid/contracts';
import { finishReportFile, recordJobProgress, reportExportInput, stageReportFile, type Database, type Execution } from '@supplygrid/database';
import { csvText } from '../../modules/catalog/catalog-csv';
import type { PrivateStorage } from '../storage/private-storage';
import { JobError } from './worker-runtime';

export function reportCsv(report: ReturnType<typeof analyticsResult.parse>) {
  if (report.hasMore) throw new JobError('invalid_input');
  const { snapshot } = report;
  const columns = [...new Set([...Object.keys(report.totals), ...report.rows.flatMap(row => Object.keys(row.values))])].sort();
  const cells = (values: string[]) => values.map(csvText);
  const metrics = (values: Record<string,string|null>) => columns.map(column => {
    const value = values[column] ?? '';
    return /^-\d+(?:\.\d+)?$/.test(value) ? `"${value}"` : csvText(value);
  });
  const shared = [report.report, snapshot.from, snapshot.to, snapshot.warehouseId ?? '', snapshot.timezone, snapshot.currency, snapshot.asOf];
  const lines = [cells(['Report','From','To','Warehouse filter','Time zone','Currency','Snapshot','Row','Label','Warehouse ID','Resource ID',...columns]).join(','),
    [...cells([...shared,'Total','Selected report totals','','']),...metrics(report.totals)].join(',')];
  for (const row of report.rows) lines.push([...cells([...shared,'Detail',row.label,row.warehouseId ?? '',row.resourceId ?? '']),...metrics(row.values)].join(','));
  const content = `\uFEFF${lines.join('\r\n')}\r\n`;
  if (Buffer.byteLength(content)>fileLimits.exportBytes) throw new JobError('invalid_input');
  return content;
}

export function reportHandlers(db: Database, storage: PrivateStorage) {
  return {
    async 'report.export'(job: Execution) {
      const source = reportExportSource.parse(await reportExportInput(db,job));
      const file = 'report' in source ? stagedReportFile.parse(await stageReportFile(db,job,reportCsv(source.report),
        { records: source.report.rows.length, asOf: source.report.snapshot.asOf })) : source;
      await recordJobProgress(db,job,70);
      await storage.put(file.asset,Buffer.from(file.content,'utf8'));
      if (!await finishReportFile(db,job,file.asset.id)) throw new JobError('resource_unavailable',true);
    },
  };
}
