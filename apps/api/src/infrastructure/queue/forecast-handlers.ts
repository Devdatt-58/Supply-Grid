
import { HttpException } from '@nestjs/common';
import { forecastTrainingSchema, intelligenceJobResultSchema, storedAssetSchema } from '@supplygrid/contracts';
import { finishJob, intelligenceJob, publishForecast, recordJobProgress, type Database, type Execution } from '@supplygrid/database';
import { forecast } from '../../modules/intelligence/forecast-evaluation';
import { historicalRows } from '../../modules/intelligence/historical-csv';
import { InvalidStoredCsv, type PrivateStorage } from '../storage/private-storage';
import { JobError } from './worker-runtime';

export function forecastHandlers(db: Database, storage?: PrivateStorage) {
  async function complete(tx: Pick<Database, 'execute'>, job: Execution, result: object) {
    if (!await finishJob(tx, job, result, null, false)) throw new JobError('resource_unavailable', true);
  }
  return {
    async 'demand.preview'(job: Execution) {
      if (!storage) throw new JobError('resource_unavailable', true);
      const file = storedAssetSchema.parse(await intelligenceJob(db, job, 'asset'));
      let parsed: ReturnType<typeof historicalRows>;
      try {
        parsed = historicalRows(await storage.get(file));
      } catch (error) {
        if (error instanceof HttpException || error instanceof InvalidStoredCsv) {
          await db.transaction(async tx => {
            await intelligenceJob(tx, job, 'asset');
            await complete(tx, job, { ready: false, issues: [{ row: 1, message: 'Check file integrity and CSV formatting.' }] });
          });
          return;
        }
        throw error;
      }
      await recordJobProgress(db, job, 55);
      await db.transaction(async tx => {
        if (parsed.issues.length) {
          await intelligenceJob(tx, job, 'asset');
          await complete(tx, job, { ready: false, issues: parsed.issues });
          return;
        }
        const result = intelligenceJobResultSchema.parse(await intelligenceJob(tx, job, 'stage', parsed.rows));
        await complete(tx, job, result.ready === true ? { ...result, demandSample: parsed.rows.slice(0, 10) } : result);
      });
    },
    async 'demand.import'(job: Execution) {
      await db.transaction(async tx => {
        const result = intelligenceJobResultSchema.parse(await intelligenceJob(tx, job, 'confirm'));
        await complete(tx, job, result);
      });
    },
    async 'forecast.run'(job: Execution) {
      await recordJobProgress(db, job, 15);
      await db.transaction(async tx => {
        const input = forecastTrainingSchema.parse(await intelligenceJob(tx, job, 'training'));
        const result = forecast(input.history, input.horizon);
        if (!await publishForecast(tx, job, input, result)) throw new JobError('resource_unavailable', true);
      });
    },
  };
}
