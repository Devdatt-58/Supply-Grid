
import { decisionInputSchema } from '@supplygrid/contracts';
import { decisionInput, publishDecisions, recordJobProgress, type Database, type Execution } from '@supplygrid/database';
import { generateDecisions } from '../../modules/intelligence/decision-engine';
import { JobError } from './worker-runtime';

export function decisionHandlers(db: Database) {
  return {
    async 'recommendation.run'(job: Execution) {
      await recordJobProgress(db, job, 15);
      await db.transaction(async tx => {
        const raw = await decisionInput(tx, job);
        if (!raw) throw new JobError('invalid_input');
        const input = decisionInputSchema.parse(raw);
        const result = generateDecisions(input);
        if (!await publishDecisions(tx, job, input, result)) throw new JobError('resource_unavailable', true);
      });
    },
  };
}
