import { createWorkerDatabaseClient, loadWorkerDatabaseConfig, scheduleForecasts, scheduleDecisions } from '@supplygrid/database';
import { loadRedisConfiguration } from './infrastructure/redis/redis-config';
import { startWorkerRuntime } from './infrastructure/queue/worker-runtime';
import { eventHandlers } from './infrastructure/queue/event-handlers';
import { maintenance } from './infrastructure/queue/maintenance-handlers';
import { catalogHandlers,cleanupFiles } from './infrastructure/queue/catalog-handlers';
import { PrivateStorage } from './infrastructure/storage/private-storage';
import { loadStorageConfiguration } from './infrastructure/storage/storage-config';
import { notificationHandlers } from './infrastructure/queue/notification-handlers';
import { decisionHandlers } from './infrastructure/queue/decision-handlers';
import { forecastHandlers } from './infrastructure/queue/forecast-handlers';
import { reportHandlers } from './infrastructure/queue/report-handlers';
import { logger } from './http/logger';

export async function startWorker(env: NodeJS.ProcessEnv = process.env) {
  const config = loadRedisConfiguration(env, env.NODE_ENV ?? 'development');
  if (!config.queue) throw new Error('Queue Redis is required by the worker.');
  const storageConfig = loadStorageConfiguration(env,env.NODE_ENV??'development');
  const database = createWorkerDatabaseClient(loadWorkerDatabaseConfig(env));
  const storage = storageConfig ? new PrivateStorage(storageConfig) : undefined;
  try {
    if (!await database.ready()) throw new Error('Worker database is unavailable.');
    const scheduler = maintenance(database.db);
    let lastCleanup = 0;
    let forecastShard = 0;
    let cleanup: Promise<void>|undefined;
    const runtime = startWorkerRuntime(database.db, config.queue, {
      ...eventHandlers(database.db),
      ...forecastHandlers(database.db, storage),
      ...decisionHandlers(database.db),
      ...(storage ? { ...catalogHandlers(database.db,storage), ...reportHandlers(database.db,storage) } : {}),
      ...await notificationHandlers(database.db,env),
      'maintenance.run': scheduler.execute,
    }, async () => {
      await scheduler.schedule();
      const shard = forecastShard++ % 256;
      await Promise.all([
        scheduleForecasts(database.db, shard).catch(() => logger.warn({ event: 'worker.forecast_schedule.unavailable' })),
        scheduleDecisions(database.db, shard).catch(() => logger.warn({ event: 'worker.recommendation_schedule.unavailable' })),
      ]);
      if (storage && !cleanup && Date.now()-lastCleanup>=30_000) {
        lastCleanup=Date.now();
        // Object storage downtime must not interrupt queue or outbox publication.
        cleanup=cleanupFiles(database.db,storage).catch(()=>logger.warn({event:'worker.file_cleanup.unavailable'}))
          .finally(()=>{cleanup=undefined;});
      }
    });
    return { async close() { try { await runtime.close(); } finally { await cleanup; storage?.close(); await database.close(); } } };
  } catch (error) {
    storage?.close();
    await database.close();
    throw error;
  }
}

if (require.main === module) {
  void startWorker().then((worker) => {
    const stop = () => { void worker.close().catch(() => { process.exitCode = 1; }); };
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
    logger.info({ event: 'worker.started' });
  }).catch(() => {
    logger.error({ event: 'worker.startup.failed' });
    process.exitCode = 1;
  });
}
