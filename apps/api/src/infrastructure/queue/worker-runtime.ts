import { Queue, Worker } from 'bullmq';
import { jobReferenceSchema, jobTypeSchema, type JobReference, type JobType } from '@supplygrid/contracts';
import { acknowledgeJob, acknowledgeOutbox, beginJob, claimJobs, claimOutbox, finishJob, recoverJobs,
  type Database, type Execution, type JobFailure } from '@supplygrid/database';
import { logger } from '../../http/logger';
import { createRedisConnection } from '../redis/redis-connection';

type Handler = (job: Execution) => Promise<void>;
type BeforePublish = () => Promise<void>;

export class JobError extends Error {
  constructor(readonly code: JobFailure, readonly retry = false) {
    super(code);
  }
}

const queueNames = ['imports', 'exports', 'domain-events', 'maintenance', 'notifications', 'email', 'forecasts', 'recommendations'] as const;
type QueueName = typeof queueNames[number];
const queuesByType: Record<JobType, QueueName> = {
  'catalog.preview': 'imports',
  'demand.preview': 'imports',
  'demand.import': 'imports',
  'forecast.run': 'forecasts',
  'recommendation.run': 'recommendations',
  'catalog.import': 'imports',
  'catalog.export': 'exports',
  'report.export': 'exports',
  'event.dispatch': 'domain-events',
  'event.audit': 'domain-events',
  'event.notice': 'notifications',
  'notification.email': 'email',
  'maintenance.run': 'maintenance',
};
const queueTypes = queueNames.map(name=>Object.entries(queuesByType).filter(([,queue])=>queue===name).map(([type])=>type));

export function classifyJobError(error: unknown): JobError {
  if (error instanceof JobError) return error;
  const cause = error instanceof Error && error.cause ? error.cause : error;
  const code = cause && typeof cause === 'object' && 'code' in cause ? cause.code : undefined;
  if (code === 'SG403' || code === 'SG404') return new JobError('authority_lost');
  if (typeof code === 'string' && (/^SG/.test(code) || /^22|^23/.test(code))) return new JobError('invalid_input');
  return new JobError('resource_unavailable', true);
}

export function startWorkerRuntime(db: Database, url: string, handlers: Partial<Record<JobType, Handler>>,
  beforePublish?: BeforePublish) {
  const producer = createRedisConnection(url, 'queue-producer');
  const consumer = createRedisConnection(url, 'queue-worker');
  const queues = new Map(queueNames.map((name) => {
    const queue = new Queue<JobReference>(name, { connection: producer, prefix: 'supplygrid-v1' });
    queue.on('error', () => undefined);
    return [name, queue] as const;
  }));

  const workers = queueNames.map((name) => {
    const worker = new Worker<JobReference>(name, async (message) => {
      const envelope = jobReferenceSchema.safeParse(message.data);
      if (!envelope.success) return;
      const execution = await beginJob(db, envelope.data);
      if (!execution) return;
      const type = jobTypeSchema.safeParse(execution.type);
      try {
        if (!type.success || execution.payloadVersion !== 1 || queuesByType[type.data] !== name) throw new JobError('invalid_input');
        const handler = handlers[type.data];
        if (!handler) throw new JobError('resource_unavailable', true);
        await handler(execution);
      } catch (error) {
        const failure = classifyJobError(error);
        await finishJob(db, execution, null, failure.code, failure.retry);
        logger.warn({ event: 'worker.job.failed', type: type.success ? type.data : 'unknown',
          attempt: execution.attempt, code: failure.code });
      }
    }, { connection: consumer, concurrency: 1, prefix: 'supplygrid-v1' });
    worker.on('error', () => logger.warn({ event: 'worker.consumer.unavailable', queue: name }));
    worker.once('ready', () => logger.info({ event: 'worker.consumer.ready', queue: name }));
    return worker;
  });

  let stopping = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let inFlight: Promise<void> | undefined;
  let close: Promise<void> | undefined;
  let publicationCounts = { acknowledged: 0, failed: 0 };
  let lastReport = Date.now();

  async function enqueue(type: JobType, id: string, generation: number, attempt: number): Promise<boolean> {
    const queue = queues.get(queuesByType[type]);
    if (!queue) throw new Error('Queue configuration missing.');
    try {
      await queue.add(type, { version: 1, jobId: id, generation, attempt }, {
        jobId: `${id}-${generation}-${attempt}`, removeOnComplete: true, removeOnFail: { age: 86_400, count: 2_000 },
      });
      return true;
    } catch {
      return false;
    }
  }

  async function publish() {
    const recovered = await recoverJobs(db);
    if (recovered) logger.info({ event: 'worker.jobs.recovered', count: recovered });
    await beforePublish?.().catch(()=>logger.warn({event:'worker.schedule.unavailable'}));
    if (producer.status !== 'ready') return;
    const outbox = await claimOutbox(db, 8);
    await Promise.all(outbox.map(async (lease) => {
      const ack = await enqueue('event.dispatch', lease.job_id, lease.generation, lease.attempt);
      await acknowledgeOutbox(db, lease.event_id, lease.lease_token, ack);
      publicationCounts[ack ? 'acknowledged' : 'failed']++;
    }));
    const partitions = await Promise.all(queueTypes.map(types=>claimJobs(db, 4,types)));
    await Promise.all(partitions.flat().map(async ({ id, type, generation, attempt, token }) => {
      const parsed = jobTypeSchema.safeParse(type);
      if (!parsed.success) return;
      const ack = await enqueue(parsed.data, id, generation, attempt);
      await acknowledgeJob(db, id, token, ack);
      publicationCounts[ack ? 'acknowledged' : 'failed']++;
    }));
  }

  function tick() {
    inFlight = publish().catch(() => logger.warn({ event: 'worker.publication.unavailable' })).finally(() => {
      if (Date.now() - lastReport >= 30_000) {
        if (publicationCounts.acknowledged || publicationCounts.failed) logger.info({ event: 'worker.publication.counts', ...publicationCounts });
        publicationCounts = { acknowledged: 0, failed: 0 };
        lastReport = Date.now();
      }
      if (!stopping) timer = setTimeout(tick, 1_000);
    });
  }
  tick();

  return {
    close(): Promise<void> {
      return (close ??= (async () => {
        stopping = true;
        clearTimeout(timer);
        await inFlight;
        try {
          await Promise.all(workers.map((worker) => worker.close()));
          await Promise.all([...queues.values()].map((queue) => queue.close()));
        } finally {
          producer.disconnect();
          consumer.disconnect();
        }
      })());
    },
  };
}
