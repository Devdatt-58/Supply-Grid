import { executeMaintenance, finishJob, scanNotices,scheduleMaintenance, type Database, type Execution } from '@supplygrid/database';
import { JobError } from './worker-runtime';

export function maintenance(db: Database) {
  let shard = 0;
  return {
    async schedule() {
      const next = shard;
      shard = (shard + 1) % 32;
      await scheduleMaintenance(db, next);
    },
    async execute(job: Execution) {
      if (job.actorId || job.sessionId) throw new JobError('invalid_input');
      await db.transaction(async (tx) => {
        const result = await executeMaintenance(tx, job);
        if (!result) throw new JobError('resource_unavailable', true);
        const notifications = result.skipped ? 0 : await scanNotices(tx,job);
        if (!await finishJob(tx, job, {...result,notifications}, null, false)) throw new JobError('resource_unavailable', true);
      });
    },
  };
}
